// Bundles the API into dist/ for production.
// Our own workspace packages (@gizmocare/*) are bundled in; npm packages stay as normal imports.
import { build } from "esbuild";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
const external = Object.keys(pkg.dependencies ?? {}).filter((d) => !d.startsWith("@gizmocare/"));

for (const entry of ["server", "db/migrate", "db/seed"]) {
  await build({
    entryPoints: [`src/${entry}.ts`],
    outfile: `dist/${entry}.js`,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    sourcemap: true,
    external,
  });
}
console.log("API built to dist/");
