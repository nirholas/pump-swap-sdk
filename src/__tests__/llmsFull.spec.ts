import { expect } from "chai";
import * as fs from "fs";
import * as path from "path";

// llms-full.txt is the README inlined for language models and is served from the docs site root
// too. It went stale once already (it described a README that no longer existed), so every copy
// must equal what scripts/build-llms-full.js builds from the current README.

const ROOT = path.resolve(__dirname, "../..");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { buildLlmsFull, TARGETS } = require(path.join(ROOT, "scripts/build-llms-full.js")) as {
  buildLlmsFull: (readme: string) => string;
  TARGETS: string[];
};

describe("llms-full.txt", () => {
  const expected = buildLlmsFull(fs.readFileSync(path.join(ROOT, "README.md"), "utf8"));

  for (const target of TARGETS) {
    it(`${target} matches the README (run npm run build:llms)`, () => {
      const actual = fs.readFileSync(path.join(ROOT, target), "utf8");
      expect(actual).to.equal(expected);
    });
  }

  it("carries the FAQ and no sharing widgets", () => {
    expect(expected).to.contain("## FAQ");
    expect(expected).to.not.contain("Star History");
    expect(expected).to.not.contain("three.ws:badges");
  });
});
