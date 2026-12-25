import os
import sys
import threading
from collections import OrderedDict
from pathlib import Path

import httpx

# supabase caches the scores and r2 holds the grids, with the env vars empty both fall back to local
SUPABASE_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
SUPABASE_KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
R2_ENDPOINT = os.environ.get("R2_ENDPOINT", "")
R2_BUCKET = os.environ.get("R2_BUCKET", "")
R2_PUBLIC_BASE = os.environ.get("R2_PUBLIC_BASE", "").rstrip("/")
LOCAL_GRIDS = Path(__file__).resolve().parents[1] / "cache" / "grids"

_MEM_MAX = 256
_GRID_MAX = 1024
_mem: OrderedDict[tuple, dict] = OrderedDict()
_known_grids: OrderedDict[str, None] = OrderedDict()
_lock = threading.Lock()
_http = httpx.Client(timeout=10, headers={"apikey": SUPABASE_KEY, "Authorization": f"Bearer {SUPABASE_KEY}"})
_s3 = None


def _mem_get(key: tuple) -> dict | None:
    with _lock:
        val = _mem.get(key)
        if val is not None:
            _mem.move_to_end(key)
        return val


def _mem_put(key: tuple, val: dict) -> None:
    with _lock:
        _mem[key] = val
        _mem.move_to_end(key)
        while len(_mem) > _MEM_MAX:
            _mem.popitem(last=False)


def _grid_remember(name: str) -> None:
    with _lock:
        _known_grids[name] = None
        _known_grids.move_to_end(name)
        while len(_known_grids) > _GRID_MAX:
            _known_grids.popitem(last=False)


def get_result(tile_id: str, version: str) -> dict | None:
    key = (tile_id, version)
    if (hit := _mem_get(key)) is not None:
        return hit
    if not SUPABASE_URL:
        return None
    # the cache is optional: a free supabase project pauses when idle, and that must not break scoring
    try:
        r = _http.get(f"{SUPABASE_URL}/rest/v1/scores", params={
            "tile_id": f"eq.{tile_id}", "model_version": f"eq.{version}",
            "select": "result"})
        r.raise_for_status()
    except httpx.HTTPError as e:
        print(f"score cache read failed: {e!r}", file=sys.stderr)
        return None
    rows = r.json()
    if not rows:
        return None
    res = rows[0]["result"]
    _mem_put(key, res)
    return res


def put_result(tile_id: str, version: str, result: dict) -> None:
    _mem_put((tile_id, version), result)
    if not SUPABASE_URL:
        return
    # merge-duplicates so a rescore overwrites the old row
    try:
        _http.post(f"{SUPABASE_URL}/rest/v1/scores", headers={"Prefer": "resolution=merge-duplicates"},
                   json=dict(tile_id=tile_id, model_version=version, result=result)
                   ).raise_for_status()
    except httpx.HTTPError as e:
        print(f"score cache write failed: {e!r}", file=sys.stderr)


def _r2():
    global _s3
    if _s3 is None:
        import boto3 # only needed when r2 is on
        _s3 = boto3.client("s3", endpoint_url=R2_ENDPOINT, region_name="auto",
                           aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
                           aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"])
    return _s3


def grid_url(name: str) -> str | None:
    # public url of a grid already stored, None if it isnt
    key = f"grids/{name}.bin"
    if not R2_ENDPOINT:
        return f"/{key}" if (LOCAL_GRIDS / f"{name}.bin").exists() else None
    with _lock:
        if name in _known_grids:
            _known_grids.move_to_end(name)
            return f"{R2_PUBLIC_BASE}/{key}"
    try:
        _r2().head_object(Bucket=R2_BUCKET, Key=key)
    except _r2().exceptions.ClientError:
        return None
    _grid_remember(name)
    return f"{R2_PUBLIC_BASE}/{key}"


def put_grid(name: str, data: bytes) -> str:
    # store a 128 px grid under grids/{name}.bin, name is a tile id or lib/{version}/{index}
    key = f"grids/{name}.bin"
    if not R2_ENDPOINT:
        path = LOCAL_GRIDS / f"{name}.bin"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        return f"/{key}"
    _r2().put_object(Bucket=R2_BUCKET, Key=key, Body=data, ContentType="application/octet-stream",
                   CacheControl="public, max-age=31536000, immutable")
    _grid_remember(name)
    return f"{R2_PUBLIC_BASE}/{key}"
