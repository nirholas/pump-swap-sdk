import { mkdirSync, writeFileSync } from "fs";
import { defineConfig } from "tsup";

// Emits exactly what package.json advertises: CJS at dist/index.js, ESM at
// dist/esm/index.js, and the declarations at dist/index.d.ts.
export default defineConfig([
  {
    entry: { index: "src/index.ts" },
    format: ["cjs"],
    outDir: "dist",
    dts: true,
    sourcemap: true,
    clean: true,
  },
  {
    entry: { index: "src/index.ts" },
    format: ["esm"],
    outDir: "dist/esm",
    outExtension: () => ({ js: ".js" }),
    sourcemap: true,
    clean: false,
    // The package has no "type": "module", so Node needs this marker to load
    // dist/esm/index.js as an ES module.
    onSuccess: async () => {
      mkdirSync("dist/esm", { recursive: true });
      writeFileSync("dist/esm/package.json", '{"type":"module"}\n');
    },
  },
]);
