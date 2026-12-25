import { existsSync, readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import analog from "../../public/data/analog_sites.json";
import best from "../../public/data/best_sites.json";
import { bakedScore, gridUrl, library, score } from "./api";
import { env } from "./env";
import { EXAMPLES, exampleTile } from "./examples";
import { decodeGrid } from "./grid";
import { CHECK_SITES } from "./sites";
import { pointTile } from "./tiles";

afterEach(() => vi.unstubAllGlobals());

// the version the build uses, from the model export
const version = JSON.parse(readFileSync("../ml/export/example_response.json", "utf8")).model_version as string;
const file = (id: string, ext: string) => `public/baked/${version}/${id.replaceAll(":", "_")}.${ext}`;

// "these work without the server" has to be true for every place the site suggests.
// if this fails run: cd api && uv run python -m scripts.bake_sites
it("has a baked score and grid for every suggested location", () => {
  const groups = [...Object.values(best.worlds).flat(), ...best.landforms] as { sites: { tile_id: string }[] }[];
  const ids = new Set([
    ...EXAMPLES.map(exampleTile),
    ...CHECK_SITES.map((s) => s.tileId),
    ...analog.map((s) => pointTile("earth", s.lat, s.lon).id),
    ...groups.flatMap((g) => g.sites.map((s) => s.tile_id)),
  ]);
  expect(ids.size).toBeGreaterThan(300);
  const ok = (id: string) => existsSync(file(id, "json")) && (existsSync(file(id, "bin")) || readFileSync(file(id, "json"), "utf8").includes("no_terrain"));
  expect([...ids].filter((id) => !ok(id))).toEqual([]);
  const id = exampleTile(EXAMPLES[0]);
  const r = JSON.parse(readFileSync(file(id, "json"), "utf8"));
  expect(r).toMatchObject({ tile_id: id, model_version: version, grid_url: `/${file(id, "bin").slice("public/".length)}` });
  const bin = readFileSync(file(id, "bin"));
  expect(decodeGrid(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer).n).toBe(128);
});

it("reads baked files from the site, and falls through on a miss", async () => {
  const get = vi.fn(async (url: string) => (url.includes("35.0270") ? Response.json({ tile_id: "x" }) : new Response("", { status: 404 })));
  vi.stubGlobal("fetch", get);
  expect(await bakedScore("earth:p:35.0270:-111.0220")).toEqual({ tile_id: "x" });
  expect(get.mock.calls[0][0]).toBe(`/baked/${env.modelVersion}/earth_p_35.0270_-111.0220.json`);
  expect(await bakedScore("earth:p:1.0000:1.0000")).toBeNull();
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "no_terrain" })));
  await expect(bakedScore("earth:p:2.0000:2.0000")).rejects.toMatchObject({ code: "no_terrain" });
  expect(gridUrl("/baked/v/x.bin")).toBe("/baked/v/x.bin");
});

it("takes a stored matched block from the bucket and asks the api only for new ones", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response()));
  expect(await library(7)).toMatchObject({ pad_px: 64, grid_url: expect.stringContaining("/7-pad64.bin") });
  const get = vi.fn(async (_url: string, init?: RequestInit) => (init?.method === "HEAD" ? new Response("", { status: 404 }) : Response.json({ grid_url: "/g", pad_px: 64 })));
  vi.stubGlobal("fetch", get);
  expect((await library(8)).grid_url).toBe("/g");
  expect(get.mock.calls[1][0]).toBe(`${env.apiUrl}/library/8?pad=true`);
});

it("reads a proxy error as the api being down, and keeps errors the api names", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("An error occurred", { status: 502 })));
  await expect(score("earth:p:1.0000:1.0000")).rejects.toMatchObject({ code: "network" });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "dem_read_failed" }, { status: 502 })));
  await expect(score("earth:p:1.0000:1.0000")).rejects.toMatchObject({ code: "dem_read_failed" });
});
