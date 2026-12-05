// Bundles the Electron main + preload processes (workspace packages get bundled in; electron and the AWS SDK stay external).
import { context, build } from "esbuild";

const watch = process.argv.includes("--watch");
const options = {
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  sourcemap: true,
  external: ["electron", "@aws-sdk/*"],
  entryPoints: { main: "electron/main/index.ts", preload: "electron/preload/index.ts" },
  outdir: "dist-electron",
  outExtension: { ".js": ".cjs" },
  logLevel: "info",
};

if (watch) await (await context(options)).watch();
else await build(options);
