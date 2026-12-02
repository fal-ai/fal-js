// Fails unless the given TypeScript file contains only exported type
// declarations. The endpoint types file is generated from app specs that
// partners author, and it ships in the published SDK, so nothing in it may
// compile to runtime code or pull in another module.
//
// Usage: node .github/scripts/check-type-only.mjs <file.ts>
import { readFileSync } from "node:fs";
import ts from "typescript";

const file = process.argv[2];
if (!file) {
  console.error("usage: check-type-only.mjs <file.ts>");
  process.exit(2);
}

const source = ts.createSourceFile(
  file,
  readFileSync(file, "utf8"),
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TS,
);

const problems = [];
const report = (node, message) => {
  const { line, character } = source.getLineAndCharacterOfPosition(
    node.getStart(source),
  );
  problems.push(`${file}:${line + 1}:${character + 1} ${message}`);
};

// Type-only TypeScript compiles to no statements; the transpile also reports
// syntax errors through the public API.
const { outputText, diagnostics = [] } = ts.transpileModule(source.text, {
  compilerOptions: { module: ts.ModuleKind.ESNext },
  reportDiagnostics: true,
});
for (const diagnostic of diagnostics) {
  const { line, character } = source.getLineAndCharacterOfPosition(
    diagnostic.start ?? 0,
  );
  problems.push(
    `${file}:${line + 1}:${character + 1} syntax error: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`,
  );
}

for (const statement of source.statements) {
  const isTypeDeclaration =
    ts.isTypeAliasDeclaration(statement) ||
    ts.isInterfaceDeclaration(statement);
  const isExported = statement.modifiers?.some(
    (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
  );
  if (!isTypeDeclaration || !isExported) {
    report(
      statement,
      `only exported type declarations are allowed, found ${ts.SyntaxKind[statement.kind]}`,
    );
  }
}

// `/// <reference … />` directives are comments, not statements, but they
// still pull other files and libs into every consumer's program.
for (const directive of [
  ...source.referencedFiles,
  ...source.typeReferenceDirectives,
  ...source.libReferenceDirectives,
]) {
  const { line } = source.getLineAndCharacterOfPosition(directive.pos);
  problems.push(
    `${file}:${line + 1} /// <reference> directives are not allowed: ${directive.fileName}`,
  );
}

// `import("…")` and `typeof x` in a type position reach outside this file.
const visit = (node) => {
  if (ts.isImportTypeNode(node)) {
    report(node, "import() types are not allowed");
  } else if (ts.isTypeQueryNode(node)) {
    report(node, "typeof type queries are not allowed");
  }
  ts.forEachChild(node, visit);
};
visit(source);

const runtime = outputText.replace(/^export \{\};\s*$/m, "").trim();
if (runtime) {
  problems.push(`${file}: compiles to runtime code:\n${runtime.slice(0, 500)}`);
}

if (problems.length > 0) {
  for (const problem of problems.slice(0, 20)) console.error(problem);
  console.error(`::error::${file} must contain type declarations only.`);
  process.exit(1);
}
console.log(`${file}: ${source.statements.length} type declarations, OK`);
