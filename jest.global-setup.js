/**
 * Prepares what a few specs need from the environment, so `npm test` passes on a fresh clone.
 *
 * - dist/: packageTypings.spec.ts checks the published declaration files. dist/ is gitignored and
 *   built by tsup, so it is built here when it is missing.
 * - validator: buyQuoteSimulation.spec.ts simulates against a local validator on
 *   127.0.0.1:8899 that has the mainnet accounts cloned into it. It runs only when one answers;
 *   otherwise the spec is skipped by name and says why.
 */
const { execFileSync } = require("node:child_process");
const { existsSync } = require("node:fs");
const path = require("node:path");

const VALIDATOR_URL = "http://127.0.0.1:8899";

async function validatorIsUp() {
  try {
    const response = await fetch(VALIDATOR_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getHealth" }),
      signal: AbortSignal.timeout(1500),
    });
    const body = await response.json();
    return body.result === "ok";
  } catch {
    return false;
  }
}

module.exports = async function globalSetup() {
  const root = __dirname;
  if (!existsSync(path.join(root, "dist", "index.d.ts"))) {
    execFileSync("npm", ["run", "build"], { cwd: root, stdio: "inherit" });
  }
  process.env.PUMP_SWAP_LOCAL_VALIDATOR = (await validatorIsUp()) ? "1" : "";
};
