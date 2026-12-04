import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, URL } from "node:url";
import test from "node:test";
import ts from "typescript";

const root = fileURLToPath(new URL("../../", import.meta.url));

/** Follow imports, re-exports and literal dynamic imports, including barrels. */
async function dependencies(entry) {
  const seen = new Set();
  async function visit(file) {
    if (seen.has(file)) return;
    seen.add(file);
    const source = ts.createSourceFile(file, await readFile(file, "utf8"), ts.ScriptTarget.Latest, true);
    const imports = [];
    function inspect(node) {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) imports.push(node.moduleSpecifier.text);
      if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText(source) === "require") && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) imports.push(node.arguments[0].text);
      ts.forEachChild(node, inspect);
    }
    inspect(source);
    for (const specifier of imports) {
      if (!specifier.startsWith(".")) continue;
      const resolved = path.resolve(path.dirname(file), specifier).replace(/\.js$/, ".ts");
      if (/\.(css|png|svg)$/.test(resolved)) continue;
      let target;
      for (const candidate of [resolved, resolved.replace(/\.ts$/, ".d.ts"), `${resolved}.ts`, `${resolved}.tsx`, `${resolved}.d.ts`, path.join(resolved, "index.ts"), path.join(resolved, "index.tsx")]) {
        try { await readFile(candidate); target = candidate; break; } catch (error) { if (!["ENOENT", "EISDIR"].includes(error.code)) throw error; }
      }
      assert.ok(target, `unresolved local import ${specifier} in ${file}`);
      await visit(target);
    }
  }
  await visit(path.join(root, entry));
  return [...seen].map((file) => path.relative(root, file).replaceAll("\\", "/"));
}

test("ordinary entry and shared execution do not load Swarm, including barrel imports", async () => {
  for (const entry of ["electron/conversations/conversation-actions.ts", "electron/runtime/desktop-runtime-host.ts"]) {
    const graph = await dependencies(entry);
    assert.deepEqual(graph.filter((file) => file.startsWith("electron/swarm/")), [], entry);
    assert.equal(graph.includes("electron/runtime/desktop-runtime-host.ts"), true);
    if (entry.includes("runtime/")) assert.equal(graph.includes("electron/conversations/followup-host.ts"), false);
  }
});

test("Swarm views never reach ordinary chat internals and thread-view is neutral", async () => {
  for (const entry of [
    "src/pages/swarm/SwarmPage.tsx",
    "src/pages/swarm/useAgentThread.ts", "src/pages/swarm/SwarmCanvas.tsx", "src/pages/swarm/SwarmThreadMessages.tsx",
    "src/features/thread-view/conversation-subscription.ts", "src/features/thread-view/runtime-messages.ts", "src/features/thread-view/activity-timeline/ActivityTimeline.tsx",
  ]) {
    const graph = await dependencies(entry);
    assert.deepEqual(graph.filter((file) => file.startsWith("src/features/conversation-chat/")), [], entry);
    if (entry.includes("thread-view/")) assert.deepEqual(graph.filter((file) => file.startsWith("src/pages/swarm/")), [], entry);
  }
});
