# scores every location the site suggests and saves the results as static files, so they open with the api down.
# runs on this machine (no render, supabase or keys needed). rerun after a model update, finished files are skipped:
#   uv run python -m scripts.bake_sites
# writes web/public/baked/{model_version}/{tile_id}.json and .bin (the height grid), ":" becomes "_" in file names.
# with the api's url it then has the api store the moon and mars blocks those results open with in r2, where the site
# reads them directly:
#   uv run python -m scripts.bake_sites https://<api-url>
import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx

from analog_core import grid, scorer
from analog_core.dem import NoTerrain
from analog_core.tiles import tile_center
from app.schemas import ScoreResult

WEB = Path(__file__).resolve().parents[2] / "web"
DATA = WEB / "public/data"


def point_tile(lat: float, lon: float) -> str:
    # same as pointTile in web/src/lib/tiles.ts
    return "earth:p:" + ":".join(f"{round(v, 4) or 0:.4f}" for v in (lat, lon))


def tiles() -> list[str]:
    best = json.loads((DATA / "best_sites.json").read_text())
    groups = [r for regs in best["worlds"].values() for r in regs] + best.get("landforms", [])
    ids = {s["tile_id"] for g in groups for s in g["sites"]}
    for f in ("check_sites.json", "analog_sites.json"):
        ids |= {point_tile(s["lat"], s["lon"]) for s in json.loads((DATA / f).read_text())}
    # the front page examples live in typescript. web/src/lib/baked.test.ts fails if this misses one
    src = (WEB / "src/lib/examples.ts").read_text()
    ids |= {point_tile(float(a), float(o)) for a, o in re.findall(r"lat: (-?[\d.]+), lon: (-?[\d.]+)", src)}
    return sorted(ids)


def shown_blocks(result: dict) -> set[int]:
    # the matched block each region opens with, same pick as pickMatch in web/src/lib/regions.ts
    out = set()
    for w in result["worlds"].values():
        top = w["best_match"]
        out |= {(top if r["region"] == top["region"] else r["best"][0])["index"] for r in w["regions"] if r["best"]}
    return out


def store_blocks(api: str, folder: Path, workers: int = 4) -> int:
    # /library/{index} reads a block once and keeps it in r2, asking again is cheap. returns how many failed
    need = sorted(set().union(*(shown_blocks(json.loads(p.read_text())) for p in folder.glob("*.json") if p.with_suffix(".bin").exists())))
    client, t0, bad = httpx.Client(timeout=120), time.time(), 0

    def one(index: int) -> str:
        try:
            r = client.get(f"{api.rstrip('/')}/library/{index}", params=dict(pad="true"))
            return "ok" if r.status_code == 200 else f"{r.status_code} {r.text[:120]}"
        except httpx.HTTPError as e:
            return repr(e)

    print(f"{len(need)} matched blocks -> {api}", flush=True)
    with ThreadPoolExecutor(workers) as ex:  # a few at a time, live clicks share this server
        for n, (index, status) in enumerate(zip(need, ex.map(one, need)), 1):
            if status != "ok":
                bad += 1
                print(f"  block {index}: {status}", flush=True)
            if n % 50 == 0 or n == len(need):
                print(f"  {n}/{len(need)} in {time.time() - t0:.0f}s", flush=True)
    return bad


def short(o):
    # 16 digit floats made the files 3 times bigger, 4 decimals is 11 m on a coordinate and past anything shown
    if isinstance(o, float):
        return round(o, 4)
    if isinstance(o, dict):
        return {k: short(v) for k, v in o.items()}
    return [short(v) for v in o] if isinstance(o, list) else o


def main(api: str | None = None, workers: int = 12) -> None:
    version = scorer.model().version
    out = WEB / "public/baked" / version
    out.mkdir(parents=True, exist_ok=True)

    def one(tile_id: str) -> str:
        stem = tile_id.replace(":", "_")
        path = out / f"{stem}.json"
        if path.exists():
            return "ok"
        try:
            result, block = scorer.score_tile(tile_id)
        except NoTerrain:  # a real answer (a lake), so it's saved like one
            path.write_text(json.dumps({"error": "no_terrain"}))
            return "no_terrain"
        except Exception as e:
            return f"failed: {e}"
        _, lat, lon = tile_center(tile_id)
        full = ScoreResult(**dict(result, tile_id=tile_id, center=dict(lat=lat, lon=lon), size_m=4000, cached=True,
                                  grid_url=f"/baked/{version}/{stem}.bin")).model_dump()
        (out / f"{stem}.bin").write_bytes(grid.encode(block))
        path.write_text(json.dumps(short(full), separators=(",", ":")))  # last, so a json always has its grid
        return "ok"

    ids, t0, bad = tiles(), time.time(), 0
    with ThreadPoolExecutor(workers) as ex:
        for n, (tile_id, status) in enumerate(zip(ids, ex.map(one, ids)), 1):
            if status != "ok":
                bad += status != "no_terrain"
                print(f"  {tile_id}: {status}", flush=True)
            if n % 50 == 0 or n == len(ids):
                print(f"  {n}/{len(ids)} in {time.time() - t0:.0f}s", flush=True)
    if api:
        bad += store_blocks(api, out)
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else None)
