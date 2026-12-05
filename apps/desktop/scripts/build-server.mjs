// Bundles the web server into one file (everything included, so the Docker image needs no node_modules).
import { build } from "esbuild";

await build({
  entryPoints: ["server/index.ts"],
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  outfile: "dist-server/server.cjs",
  sourcemap: true,
  logLevel: "info",
});
