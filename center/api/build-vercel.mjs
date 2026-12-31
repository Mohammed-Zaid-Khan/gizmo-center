// Bundles the API into one Vercel function, in Vercel's prebuilt format (.vercel/output).
// Everything is bundled in, so Vercel installs nothing. Deploy with: vercel deploy --prebuilt
import { build } from "esbuild";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";

const out = ".vercel/output";
rmSync(out, { recursive: true, force: true });
const fn = `${out}/functions/index.func`;
mkdirSync(fn, { recursive: true });

await build({
  entryPoints: ["src/vercel.ts"],
  outfile: `${fn}/index.mjs`,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  minify: false,
  // pg's optional native driver and pino's pretty printer (development only) aren't used
  external: ["pg-native", "pino-pretty"],
  // some bundled packages still call require() for Node's own modules
  banner: { js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);' },
  logLevel: "warning",
});

writeFileSync(`${fn}/.vc-config.json`, JSON.stringify({ runtime: "nodejs22.x", handler: "index.mjs", launcherType: "Nodejs", shouldAddHelpers: false, maxDuration: 60 }, null, 2));
writeFileSync(`${out}/config.json`, JSON.stringify({ version: 3, routes: [{ src: "/(.*)", dest: "/index" }] }, null, 2));
console.log("API built for Vercel in .vercel/output");
