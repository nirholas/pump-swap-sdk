import { spawnSync } from "child_process";
import { expect } from "chai";
import * as fs from "fs";
import { createRequire } from "module";
import * as os from "os";
import * as path from "path";

// package.json forces every glob in the tree to 14.x (the only line patched for the ignore-bypass
// advisory). glob 14 is no longer callable as `glob(pattern, opts, cb)`, so any tool that still
// calls it that way breaks the moment the code path runs, not at install time. These specs run the
// glob-calling code of the tools the scripts use, resolved the way their parents resolve them.

const ROOT = path.resolve(__dirname, "../..");
const rootRequire = createRequire(path.join(ROOT, "package.json"));

/** Loads `request` the way the installed package `parent` would. */
function requireFrom(parent: string, request: string) {
  const parentManifest = rootRequire.resolve(`${parent}/package.json`);
  return createRequire(parentManifest)(request);
}

describe("glob consumers of the jest and eslint toolchain", () => {
  it("test-exclude (jest --coverage, via babel-plugin-istanbul) globs files", () => {
    const TestExclude = requireFrom("babel-plugin-istanbul", "test-exclude");
    const files: string[] = new TestExclude({
      cwd: ROOT,
      include: ["src/sdk/*.ts"],
      extension: [".ts"],
    }).globSync();
    expect(files).to.include("src/sdk/buy.ts");
  });

  it("jest-runtime lists sibling files when a require has no extension", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jest-runtime-glob-"));
    try {
      fs.writeFileSync(path.join(dir, "data.txt"), "x");
      fs.writeFileSync(
        path.join(dir, "probe.spec.js"),
        'it("requires an extensionless sibling", () => { require("./data"); });\n',
      );
      const jestBin = path.join(ROOT, "node_modules/jest/bin/jest.js");
      const run = spawnSync(
        process.execPath,
        [
          jestBin,
          "--config",
          JSON.stringify({ rootDir: dir }),
          "--no-cache",
          "--no-watchman",
        ],
        { encoding: "utf8", cwd: dir },
      );
      // The probe is meant to fail; the hint is the output of jest-runtime's glob call.
      expect(run.status).to.equal(1);
      expect(run.stderr).to.include("Jest was able to find");
      expect(run.stderr).to.include("./data.txt");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("jest-config expands a glob in the `projects` option", () => {
    const glob = requireFrom("jest-config", "glob");
    expect(glob.sync("src/sdk/buy.ts", { cwd: ROOT })).to.deep.equal([
      "src/sdk/buy.ts",
    ]);
  });

  it("flat-cache (eslint --cache) deletes its cache file", () => {
    const flatCache = requireFrom("eslint", "flat-cache");
    const dir = path.join(ROOT, "node_modules", ".cache", "glob-consumer-spec");
    const cache = flatCache.load("probe", dir);
    cache.setKey("a", 1);
    cache.save();
    expect(() => cache.destroy()).to.not.throw();
  });
});
