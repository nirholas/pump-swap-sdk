import { expect } from "chai";
import * as fs from "fs";
import { isBuiltin } from "module";
import * as path from "path";
import ts from "typescript";

// A consumer installs only the production dependencies. Every module the shipped type
// declarations import must therefore resolve to typings through those alone: a dependency that
// bundles its own, or an @types package that is itself a production dependency. Otherwise the
// consumer's compiler types the import as `any` (silently, under skipLibCheck) and every SDK
// field of that type loses its checking. Node's own modules (`buffer`) are left out: their
// typings are the consumer's @types/node.

const ROOT = path.resolve(__dirname, "../..");
const manifest = JSON.parse(
  fs.readFileSync(path.join(ROOT, "package.json"), "utf8"),
);
const production: Record<string, string> = {
  ...manifest.dependencies,
  ...manifest.peerDependencies,
};

function packageNameOf(specifier: string): string {
  const [first, second] = specifier.split("/");
  return specifier.startsWith("@") ? `${first}/${second}` : first;
}

function typesPackageOf(packageName: string): string {
  return packageName.startsWith("@")
    ? `@types/${packageName.slice(1).replace("/", "__")}`
    : `@types/${packageName}`;
}

function bundlesTypings(packageName: string): boolean {
  const dir = path.join(ROOT, "node_modules", packageName);
  const dependency = JSON.parse(
    fs.readFileSync(path.join(dir, "package.json"), "utf8"),
  );
  return (
    typeof dependency.types === "string" ||
    typeof dependency.typings === "string" ||
    JSON.stringify(dependency.exports ?? {}).includes('"types"') ||
    fs.existsSync(path.join(dir, "index.d.ts"))
  );
}

/** The bare module specifiers the declaration file and its relative imports pull in. */
function externalImports(entry: string): Set<string> {
  const seen = new Set<string>();
  const external = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) {
      return;
    }
    seen.add(file);
    const { importedFiles } = ts.preProcessFile(fs.readFileSync(file, "utf8"));
    for (const { fileName } of importedFiles) {
      if (isBuiltin(fileName)) {
        continue;
      }
      if (!fileName.startsWith(".")) {
        external.add(fileName);
        continue;
      }
      const target = path.resolve(path.dirname(file), fileName);
      const declaration = [
        target.replace(/\.js$/, ".d.ts"),
        target.replace(/\.mjs$/, ".d.mts"),
        `${target}.d.ts`,
      ].find((candidate) => fs.existsSync(candidate));
      expect(declaration, `${fileName} imported by ${file}`).to.be.a("string");
      visit(declaration as string);
    }
  };
  visit(entry);
  return external;
}

describe("published type declarations", () => {
  const entry = path.join(ROOT, manifest.exports["."].types);

  it("import bare modules at all, so the check below is not vacuous", () => {
    expect([...externalImports(entry)]).to.include.members([
      "bn.js",
      "@solana/web3.js",
    ]);
  });

  it("resolve every imported module to typings through production dependencies", () => {
    const untyped: string[] = [];
    for (const specifier of externalImports(entry)) {
      const packageName = packageNameOf(specifier);
      if (!(packageName in production)) {
        untyped.push(`${packageName} is not a production dependency`);
      } else if (
        !bundlesTypings(packageName) &&
        !(typesPackageOf(packageName) in production)
      ) {
        untyped.push(
          `${packageName} bundles no typings and ${typesPackageOf(packageName)} is not a production dependency`,
        );
      }
    }
    expect(untyped).to.deep.equal([]);
  });
});
