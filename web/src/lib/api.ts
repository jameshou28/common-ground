import { env } from "./env";
import type { components } from "./api-types";
import { decodeGrid, type Grid } from "./grid";

type Schemas = components["schemas"];
export type ScoreResult = Schemas["ScoreResult"];
// one tab of the result, the moon or mars side
export type WorldScore = Schemas["World"];
export type Region = Schemas["Region"];
// a matched moon or mars block from the model's library
export type MatchSite = Schemas["Site"];
export type World = "earth" | "moon" | "mars";

// from get /targets, the api returns it untyped
export type Target = {
  id: string;
  world: Exclude<World, "earth">;
  name: string;
  lat: number;
  lon: number;
  tile_id: string;
  sun_elevation_deg: number;
  dem_source: string;
  resolution_m: number;
  measured_share: number;
  features: Record<string, number>;
};

export type ApiErrorCode =
  | "no_terrain" // ocean or mostly water
  | "bad_tile"
  | "unknown_target"
  | "not_scorable" // only earth tiles are scored live
  | "dem_read_failed" // upstream elevation read failed
  | "rate_limited"
  | "busy"
  | "no_model" // the server has no scoring model loaded yet
  | "unknown_index" // no library block with that number
  | "paused" // live scoring switched off
  | "network" // the api could not be reached
  | "unknown";

export class ApiError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const KNOWN = new Set<ApiErrorCode>(["no_terrain", "bad_tile", "unknown_target", "not_scorable", "dem_read_failed", "no_model", "unknown_index"]);

async function toError(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
  const message = body?.message || res.statusText || `HTTP ${res.status}`;
  const code = body?.error as ApiErrorCode | undefined;
  // a named error wins over the status, no_model comes back as a 503
  if (code && KNOWN.has(code)) return new ApiError(code, message, res.status);
  if (res.status === 429) return new ApiError("rate_limited", message, 429);
  // the api names its own errors, so any other 5xx is the proxy saying the api is down, or the api crashing
  if (res.status >= 500) return new ApiError("network", message, res.status);
  // fastapi's own validation error has no error field, so the request was malformed
  if (res.status === 422) return new ApiError("bad_tile", message, 422);
  return new ApiError("unknown", message, res.status);
}

async function http(url: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new ApiError("network", "Could not reach the scoring service.");
  }
  if (!res.ok) throw await toError(res);
  return res;
}

export async function getTargets(): Promise<Target[]> {
  return (await http(`${env.apiUrl}/targets`)).json();
}

// is the api awake with its model loaded. the request itself is what wakes a sleeping render service
export async function ping(): Promise<boolean> {
  try {
    // long enough for a phone hotspot that is still downloading the globe
    const res = await fetch(`${env.apiUrl}/health`, { signal: AbortSignal.timeout(15_000) });
    return res.ok && (await res.json()).ok === true;
  } catch {
    return false;
  }
}

// every location the site suggests is scored ahead of time into public/baked (api/scripts/bake_sites.py), so those open
// with no server at all. null for any other block, or when the model changed and nobody baked again
export async function bakedScore(tileId: string, signal?: AbortSignal): Promise<ScoreResult | null> {
  const url = `/baked/${env.modelVersion}/${tileId.replaceAll(":", "_")}.json`;
  const body = await fetch(url, { signal }).then((r) => (r.ok ? r.json() : null), () => null);
  // a suggested place can be mostly water, that answer is baked too
  if (body?.error === "no_terrain") throw new ApiError("no_terrain", "Mostly open water.");
  return body;
}

// one block against every moon and mars region at once
export async function score(tileId: string, signal?: AbortSignal): Promise<ScoreResult> {
  if (!env.liveScoring) throw new ApiError("paused", "Live scoring is paused.");
  const res = await http(`${env.apiUrl}/score`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tile_id: tileId }),
    signal,
  });
  return res.json();
}

// cache-first read straight from supabase, null when it is off, empty or failing
export async function cachedScore(tileId: string, signal?: AbortSignal): Promise<ScoreResult | null> {
  if (!env.supabaseUrl || !env.supabaseAnonKey) return null;
  const q = new URLSearchParams({
    tile_id: `eq.${tileId}`,
    model_version: `eq.${env.modelVersion}`,
    select: "result",
    limit: "1",
  });
  try {
    const res = await fetch(`${env.supabaseUrl}/rest/v1/scores?${q}`, {
      headers: { apikey: env.supabaseAnonKey, authorization: `Bearer ${env.supabaseAnonKey}` },
      signal,
    });
    if (!res.ok) return null;
    const rows = (await res.json()) as { result: ScoreResult }[];
    return rows[0] ? { ...rows[0].result, cached: true } : null;
  } catch {
    return null;
  }
}

const PAD_PX = 64; // LIBRARY_PAD_PX in api/app/main.py

// where a matched block's height grid is, with 2 km of margin on every side so the block can be lined up. a block
// someone opened before is already in the bucket (same name as in api/app/main.py), the api only reads the new ones
export async function library(index: number, signal?: AbortSignal): Promise<{ grid_url: string; pad_px?: number }> {
  const stored = `${env.r2Base}/grids/lib/${env.modelVersion}/${index}-pad${PAD_PX}.bin`;
  const hit = await fetch(stored, { method: "HEAD", signal }).then((r) => r.ok, () => false);
  if (hit) return { grid_url: stored, pad_px: PAD_PX };
  return (await http(`${env.apiUrl}/library/${index}?pad=true`, { signal })).json();
}

// fetch a matched library grid in one R2 GET when cached (skipping the HEAD + GET round-trip), falling back to the api
export async function fetchLibraryGrid(index: number, signal?: AbortSignal): Promise<{ grid: Grid; pad_px: number }> {
  if (env.r2Base) {
    const stored = `${env.r2Base}/grids/lib/${env.modelVersion}/${index}-pad${PAD_PX}.bin`;
    const res = await fetch(stored, { signal }).catch(() => null);
    if (res?.ok) return { grid: decodeGrid(await res.arrayBuffer()), pad_px: PAD_PX };
  }
  const meta = (await (await http(`${env.apiUrl}/library/${index}?pad=true`, { signal })).json()) as { grid_url: string; pad_px?: number };
  return { grid: await fetchGrid(meta.grid_url, signal), pad_px: meta.pad_px ?? 0 };
}

// relative in local dev, absolute r2 url in production, baked grids come from the site itself
export const gridUrl = (url: string) => (/^(https?:|\/baked\/)/.test(url) ? url : `${env.gridBase}${url}`);

export async function fetchGrid(url: string, signal?: AbortSignal): Promise<Grid> {
  return decodeGrid(await (await http(gridUrl(url), { signal })).arrayBuffer());
}

export function describeError(e: unknown): { title: string; body: string } {
  const code = e instanceof ApiError ? e.code : "unknown";
  switch (code) {
    case "no_terrain":
      return { title: "No land in this block", body: "More than half of it is open water, so there is no terrain to score. Click somewhere on land." };
    case "paused":
    case "network":
      return { title: "Live scoring is down", body: "This place hasn't been scored before, so it needs the scoring server. The example sites, the pins on the globe and the best sites still open." };
    case "busy":
    case "rate_limited":
      return { title: "The service is busy", body: "Too many blocks are being scored at once. Wait a few seconds and click again." };
    case "dem_read_failed":
      return { title: "Elevation data didn't load", body: "The elevation server didn't answer. Try again in a moment." };
    case "no_model":
      return { title: "Scoring isn't available yet", body: "The scoring model isn't loaded on the server yet. The globe, the block view and the check sites still work." };
    case "not_scorable":
      return { title: "Only Earth is scored live", body: "Moon and Mars terrain is already in the model. Click a place on Earth to score it." };
    default:
      return { title: "Something went wrong", body: e instanceof Error ? e.message : "This block couldn't be scored." };
  }
}
