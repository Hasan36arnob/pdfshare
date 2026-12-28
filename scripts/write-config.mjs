import { writeFile } from "node:fs/promises";

const config = {
  supabaseUrl: process.env.SUPABASE_URL ?? "",
  supabaseAnonKey: process.env.SUPABASE_ANON_KEY ?? "",
  turnstileSiteKey: process.env.TURNSTILE_SITE_KEY ?? "",
};

if (Boolean(config.supabaseUrl) !== Boolean(config.supabaseAnonKey)) {
  throw new Error("Set both SUPABASE_URL and SUPABASE_ANON_KEY, or leave both blank.");
}

await writeFile(
  new URL("../config.js", import.meta.url),
  `window.PDFSHARE_CONFIG = ${JSON.stringify(config, null, 2)};\n`,
  { encoding: "utf8", mode: 0o600 },
);
console.log("Wrote config.js using browser-safe settings only.");
