import { expect } from "chai";
import * as fs from "fs";
import * as path from "path";
import ts from "typescript";

// Every ```typescript block in the README, the docs and the plugin skill is compiled against
// src/index.ts with the repository's own strict compiler options, each block as its own module,
// so a renamed method, a wrong argument, a missing import or a snippet that cannot be pasted as
// written (a name declared twice, a value read before its declaration) fails here instead of in
// a reader's editor.

const ROOT = path.resolve(__dirname, "../..");
const PACKAGE_NAME = "@pump-fun/pump-swap-sdk";

const DOCUMENTS = [
  "README.md",
  "docs/getting-started.md",
  "docs/examples.md",
  "plugins/pumpswap-sdk/skills/pump-swap-sdk/SKILL.md",
];

// The names a snippet may use without declaring them, as global declarations. The first group
// is what each document's opening block sets up and its later blocks build on; the second is
// the reader's own inputs, typed the way the documents describe them (amounts are BN in raw
// base units, slippage is a percentage, addresses are PublicKey).
const AMBIENT_NAMES = `
type Sdk = typeof import("${PACKAGE_NAME}");
type Key = import("@solana/web3.js").PublicKey;
type Amount = import("bn.js");
type SwapState = import("${PACKAGE_NAME}").SwapSolanaState;

declare const PUMP_AMM_SDK: Sdk["PUMP_AMM_SDK"];
declare const connection: import("@solana/web3.js").Connection;
declare const onlineSdk: InstanceType<Sdk["OnlinePumpAmmSdk"]>;
declare const swapSolanaState: SwapState;

declare const rpcUrl: string;
declare const slippage: number;
declare const index: number;

declare const poolKey: Key;
declare const poolKeyAB: Key;
declare const poolKeyBC: Key;
declare const poolAB: Key;
declare const poolBC: Key;
declare const user: Key;
declare const payer: Key;
declare const creator: Key;
declare const coinCreator: Key;
declare const mint: Key;
declare const baseMint: Key;
declare const quoteMint: Key;
declare const inMint: Key;
declare const xStockMint: Key;
declare const baseTokenProgram: Key;
declare const quoteTokenProgram: Key;
declare const buybackFeeRecipient: Key;
declare const bondingCurve: { quoteMint: Key };

declare const base: Amount;
declare const quote: Amount;
declare const baseIn: Amount;
declare const quoteIn: Amount;
declare const baseOut: Amount;
declare const maxQuoteIn: Amount;
declare const minQuoteOut: Amount;
declare const minBaseOut: Amount;
declare const spendableQuoteIn: Amount;
declare const initialBase: Amount;
declare const initialQuote: Amount;
declare const lpToken: Amount;
declare const amountIn: Amount;
declare const quoteAmount: Amount;
declare const quoteToSpend: Amount;
declare const baseToSell: Amount;

declare const pool: SwapState["pool"];
declare const globalConfig: SwapState["globalConfig"];
declare const feeConfig: SwapState["feeConfig"];
declare const poolBaseAmount: Amount;
declare const poolQuoteAmount: Amount;
declare const baseMintAccount: SwapState["baseMintAccount"];
declare const poolAccountInfo: import("@solana/web3.js").AccountInfo<Buffer>;
declare function priceCurveHop(
  amountIn: Amount,
  isBuy: boolean,
  legs: import("${PACKAGE_NAME}").MultiHopLegFees,
): Amount;
`;

interface Snippet {
  document: string;
  /** 1-based line of the snippet's first line of code in its document. */
  firstLine: number;
  code: string;
}

function extractSnippets(document: string): Snippet[] {
  const lines = fs.readFileSync(path.join(ROOT, document), "utf8").split("\n");
  const snippets: Snippet[] = [];
  let firstLine: number | null = null;
  lines.forEach((line, i) => {
    if (firstLine === null) {
      if (/^```(typescript|ts)\s*$/.test(line)) {
        firstLine = i + 2;
      }
    } else if (/^```\s*$/.test(line)) {
      snippets.push({
        document,
        firstLine,
        code: lines.slice(firstLine - 1, i).join("\n"),
      });
      firstLine = null;
    }
  });
  return snippets;
}

function compileSnippets(snippets: Snippet[]): Map<string, string[]> {
  const configPath = path.join(ROOT, "tsconfig.json");
  const { options: projectOptions } = ts.parseJsonConfigFileContent(
    ts.readConfigFile(configPath, ts.sys.readFile).config,
    ts.sys,
    ROOT,
  );
  const options: ts.CompilerOptions = {
    ...projectOptions,
    // Top-level await, as the snippets are written, needs an ES module target.
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
    moduleDetection: ts.ModuleDetectionKind.Force,
    types: ["node"],
    baseUrl: ROOT,
    paths: { [PACKAGE_NAME]: ["src/index.ts"] },
    noEmit: true,
  };

  const virtualDir = path.join(ROOT, "src", "__docs_snippets__");
  const ambientPath = path.join(virtualDir, "ambient.d.ts");
  const virtualFiles = new Map<string, string>([[ambientPath, AMBIENT_NAMES]]);
  const snippetByPath = new Map<string, Snippet>();
  snippets.forEach((snippet, i) => {
    const file = path.join(virtualDir, `snippet${i}.ts`);
    virtualFiles.set(file, snippet.code);
    snippetByPath.set(file, snippet);
  });

  const host = ts.createCompilerHost(options);
  const readFile = host.readFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  const getSourceFile = host.getSourceFile.bind(host);
  host.fileExists = (file) => virtualFiles.has(file) || fileExists(file);
  host.readFile = (file) => virtualFiles.get(file) ?? readFile(file);
  host.getSourceFile = (file, languageVersion, ...rest) => {
    const text = virtualFiles.get(file);
    return text === undefined
      ? getSourceFile(file, languageVersion, ...rest)
      : ts.createSourceFile(file, text, languageVersion, true);
  };

  const program = ts.createProgram([...virtualFiles.keys()], options, host);
  const problems = new Map<string, string[]>();
  for (const diagnostic of ts.getPreEmitDiagnostics(program)) {
    const message = ts.flattenDiagnosticMessageText(
      diagnostic.messageText,
      "\n",
    );
    const fileName = diagnostic.file?.fileName ?? "";
    const snippet = snippetByPath.get(fileName);
    let document = path.relative(ROOT, fileName) || "compiler options";
    let location = "";
    if (snippet && diagnostic.file && diagnostic.start !== undefined) {
      const { line } = diagnostic.file.getLineAndCharacterOfPosition(
        diagnostic.start,
      );
      document = snippet.document;
      location = `:${snippet.firstLine + line}`;
    }
    const list = problems.get(document) ?? [];
    list.push(`${document}${location} TS${diagnostic.code}: ${message}`);
    problems.set(document, list);
  }
  return problems;
}

describe("documentation snippets", () => {
  const snippets = DOCUMENTS.flatMap(extractSnippets);
  let problems: Map<string, string[]>;

  beforeAll(() => {
    problems = compileSnippets(snippets);
  }, 600_000);

  it("finds the typescript blocks of every document", () => {
    for (const document of DOCUMENTS) {
      expect(
        snippets.filter((snippet) => snippet.document === document),
        document,
      ).to.not.be.empty;
    }
  });

  it.each(DOCUMENTS)("%s compiles against the SDK as written", (document) => {
    expect(problems.get(document) ?? []).to.deep.equal([]);
  });

  it("reports nothing outside the documents", () => {
    const elsewhere = [...problems.keys()].filter(
      (document) => !DOCUMENTS.includes(document),
    );
    expect(elsewhere.flatMap((document) => problems.get(document))).to.deep.equal(
      [],
    );
  });
});
