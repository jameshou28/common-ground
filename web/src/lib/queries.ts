import { notifyManager, queryOptions, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { type Alignment, alignBlock } from "./align";
import { ApiError, bakedScore, cachedScore, fetchGrid, fetchLibraryGrid, getTargets, ping, score } from "./api";
import { env } from "./env";
import { BLOCK_M, type Grid } from "./grid";

// only transient failures are worth a second try
const retryOnce = (count: number, e: Error) => count < 1 && e instanceof ApiError && (e.code === "network" || e.code === "busy");

export function useTargets() {
  return useQuery({ queryKey: ["targets"], queryFn: () => getTargets(), retry: retryOnce });
}

// a score is fixed by tile and model version, so cache it for the session
const scoreQuery = (tileId: string | null) =>
  queryOptions({
    queryKey: ["score", env.modelVersion, tileId],
    // check baked files and supabase in parallel so an unbaked click doesn't wait a full round-trip on the 404
    queryFn: async ({ signal }) => {
      const [baked, cached] = await Promise.all([bakedScore(tileId!, signal), cachedScore(tileId!, signal)]);
      return baked ?? cached ?? score(tileId!, signal);
    },
    enabled: !!tileId,
    retry: retryOnce,
  });

// can new places be scored right now, undefined until the first answer
export function useLiveScoring(): boolean | undefined {
  const client = useQueryClient();
  // the open block's score request didn't get through, even if /health answers
  const failed = useSyncExternalStore(
    useCallback((cb) => client.getQueryCache().subscribe(notifyManager.batchCalls(cb)), [client]),
    () => client.getQueryCache().findAll({ queryKey: ["score"], type: "active" }).some((q) => isNetworkError(q.state.error)),
    () => false,
  );
  const { data: awake, dataUpdatedAt } = useQuery({
    queryKey: ["health"],
    queryFn: ping,
    enabled: env.liveScoring,
    // every 10 s until it's up; then every 10 min, so render doesn't fall asleep under an open tab
    refetchInterval: (q) => (!q.state.data ? 10_000 : failed ? 30_000 : 600_000),
  });
  // each time the api answers, try the open block again if it failed
  useEffect(() => {
    if (awake) void client.refetchQueries({ queryKey: ["score"], type: "active", predicate: (q) => isNetworkError(q.state.error) });
  }, [awake, dataUpdatedAt, client]);
  if (!env.liveScoring) return false;
  return failed ? false : awake;
}

const isNetworkError = (e: unknown) => e instanceof ApiError && e.code === "network";

export function useScore(tileId: string | null) {
  return useQuery(scoreQuery(tileId));
}

// several blocks at once, for the check-site rank strip
export function useTileScores(tileIds: string[]) {
  return useQueries({ queries: tileIds.map((id) => scoreQuery(id)) });
}

const libraryGridQuery = (index: number | null | undefined) =>
  queryOptions({
    queryKey: ["library-grid", env.modelVersion, index],
    queryFn: ({ signal }) => fetchLibraryGrid(index!, signal),
    enabled: index != null,
    retry: retryOnce,
  });

// the height grid of a matched moon or mars block as the model cut it, undefined until it has loaded
export function useLibraryGrid(index: number | null | undefined): { data?: Grid; isError: boolean } {
  const lib = useQuery(libraryGridQuery(index));
  const padded = lib.data?.grid;
  const pad = lib.data?.pad_px ?? 0;
  const data = useMemo(() => (padded && pad > 0 ? centre(padded, pad) : padded), [padded, pad]);
  return { data, isError: lib.isError };
}

// share alignment work across components (ExploreShell and SiteResult both call this for the same block/match)
const alignCache = new WeakMap<Grid, WeakMap<Grid, Map<number, Alignment>>>();

function alignBlockCached(block: Grid, padded: Grid, pad: number): Alignment {
  let byPadded = alignCache.get(block);
  if (!byPadded) alignCache.set(block, (byPadded = new WeakMap()));
  let byPad = byPadded.get(padded);
  if (!byPad) byPadded.set(padded, (byPad = new Map()));
  let hit = byPad.get(pad);
  if (!hit) {
    hit = alignBlock(block, padded, pad);
    byPad.set(pad, hit);
  }
  return hit;
}

// the matched block lined up with the clicked one for display: read with 2 km of margin, then the best turn and shift
// of that margin. until the earth grid is in, or with an api that sends no margin, it's the block as the model cut it
export function useAlignedLibraryGrid(index: number | null | undefined, block: Grid | undefined): { grid?: Grid; alignment: Alignment | null; failed?: boolean } {
  const lib = useQuery(libraryGridQuery(index));
  const padded = lib.data?.grid;
  const pad = lib.data?.pad_px ?? 0;
  const alignment = useMemo(() => (padded && block && pad > 0 ? alignBlockCached(block, padded, pad) : null), [padded, block, pad]);
  if (!padded) return { grid: undefined, alignment: null, failed: lib.isError };
  if (pad === 0) return { grid: padded, alignment: null };
  return { grid: alignment?.grid ?? centre(padded, pad), alignment };
}

// the block as the model cut it, out of a padded grid
function centre(g: Grid, pad: number): Grid {
  const k = g.n - 2 * pad;
  const z = new Float32Array(k * k);
  let lo = Infinity;
  let hi = -Infinity;
  for (let r = 0; r < k; r++)
    for (let c = 0; c < k; c++) {
      const v = g.z[(r + pad) * g.n + c + pad];
      z[r * k + c] = v;
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
  return { n: k, cellM: BLOCK_M / k, lo, hi, z };
}

export function useGrid(url: string | null | undefined) {
  return useQuery({
    queryKey: ["grid", url],
    queryFn: ({ signal }) => fetchGrid(url!, signal),
    enabled: !!url,
  });
}
