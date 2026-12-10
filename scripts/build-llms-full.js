"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const SUMMARY =
  "TypeScript SDK for PumpSwap, the pump.fun AMM on Solana: quotes and instruction builders that return `TransactionInstruction[]`";

/**
 * llms-full.txt is the README inlined for language models: the llms.txt title and summary, then the
 * README without its badge block and without everything from "Star History" on (sharing links,
 * contributor widgets and the author watermark carry nothing a model needs).
 */
function buildLlmsFull(readme) {
  const withoutBadges = readme.replace(
    /<!-- three\.ws:badges -->[\s\S]*?<!-- \/three\.ws:badges -->\n*/,
    "",
  );
  const cut = withoutBadges.indexOf("\n## Star History");
  const body = (cut === -1 ? withoutBadges : withoutBadges.slice(0, cut)).trim();
  return `# pump-swap-sdk\n\n> ${SUMMARY}\n\n${body}\n`;
}

const TARGETS = ["llms-full.txt", path.join("docs", "llms-full.txt")];

if (require.main === module) {
  const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");
  const text = buildLlmsFull(readme);
  for (const target of TARGETS) {
    fs.writeFileSync(path.join(ROOT, target), text);
  }
}

module.exports = { buildLlmsFull, TARGETS };
