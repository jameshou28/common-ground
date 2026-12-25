// public config, everything here ships to the browser
export const env = {
  apiUrl: (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000").replace(/\/$/, ""),
  gridBase: (process.env.NEXT_PUBLIC_GRID_BASE ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000").replace(/\/$/, ""),
  // public bucket the api stores matched moon and mars blocks in
  r2Base: (process.env.NEXT_PUBLIC_R2_BASE || "https://pub-b411f0c38524407b9e931c5ee40d0e5d.r2.dev").replace(/\/$/, ""),
  cesiumToken: process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN ?? "",
  supabaseUrl: (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/$/, ""),
  supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
  modelVersion: process.env.NEXT_PUBLIC_MODEL_VERSION ?? "stub-0.1",
  commit: process.env.NEXT_PUBLIC_COMMIT ?? "",
  liveScoring: process.env.NEXT_PUBLIC_LIVE_SCORING !== "false",
} as const;
