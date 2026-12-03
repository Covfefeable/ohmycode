import test from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SwarmWorkspaceManager } from "../../dist-electron/files/swarm-workspace.js";

test("sandbox batch extraction preserves binary, duplicate and empty files and honours cancellation", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "swarm-batch-"));
  try {
    const workspace = path.join(root, "project");
    await mkdir(workspace);
    const bytes = Buffer.from([0, 10, 255, 13, 0, 42]);
    await writeFile(path.join(workspace, "binary"), bytes);
    await writeFile(path.join(workspace, "duplicate"), bytes);
    await writeFile(path.join(workspace, "empty"), "");
    const manager = new SwarmWorkspaceManager(path.join(root, "store"));
    const tree = await manager.captureTree(workspace);
    const sandbox = path.join(root, "sandbox");
    await manager.createSandbox(workspace, tree, sandbox);
    assert.deepEqual(await readFile(path.join(sandbox, "binary")), bytes);
    assert.deepEqual(await readFile(path.join(sandbox, "duplicate")), bytes);
    assert.equal((await readFile(path.join(sandbox, "empty"))).length, 0);
    const controller = new globalThis.AbortController();
    controller.abort();
    await assert.rejects(manager.createSandbox(workspace, tree, sandbox, controller.signal), { name: "AbortError" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("non-git parallel sandboxes merge cleanly, detect conflicts, preserve node_modules, and rollback", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ohmycode-swarm-ws-"));
  const workspace = path.join(root, "project");
  const storage = path.join(root, "storage");
  const sandboxA = path.join(root, "sandboxes", "agent-a");
  const sandboxB = path.join(root, "sandboxes", "agent-b");

  try {
    await mkdir(path.join(workspace, "src"), { recursive: true });
    await mkdir(path.join(workspace, "node_modules", "pkg"), { recursive: true });
    await writeFile(path.join(workspace, "src", "a.ts"), "export const a = 1;\n");
    await writeFile(path.join(workspace, "src", "b.ts"), "export const b = 1;\n");
    await writeFile(path.join(workspace, "src", "shared.ts"), "export const shared = 'base';\n");
    await writeFile(path.join(workspace, "node_modules", "pkg", "index.js"), "module.exports = 42;\n");

    const manager = new SwarmWorkspaceManager(storage);
    const baseTree = await manager.captureTree(workspace);

    // Create two isolated sandboxes in parallel
    await Promise.all([
      manager.createSandbox(workspace, baseTree, sandboxA),
      manager.createSandbox(workspace, baseTree, sandboxB),
    ]);

    // Verify dependency junction works in sandbox
    assert.equal(await readFile(path.join(sandboxA, "node_modules", "pkg", "index.js"), "utf8"), "module.exports = 42;\n");

    // Agent A edits a.ts and shared.ts; Agent B edits b.ts and shared.ts
    await writeFile(path.join(sandboxA, "src", "a.ts"), "export const a = 2;\n");
    await writeFile(path.join(sandboxA, "src", "shared.ts"), "export const shared = 'from-a';\n");
    await writeFile(path.join(sandboxB, "src", "b.ts"), "export const b = 2;\n");
    await writeFile(path.join(sandboxB, "src", "shared.ts"), "export const shared = 'from-b';\n");

    const treeA = await manager.captureTree(sandboxA, workspace);
    const treeB = await manager.captureTree(sandboxB, workspace);

    // Diff for A
    const diffA = await manager.diffTrees(workspace, baseTree, treeA);
    assert.deepEqual(diffA.map((c) => `${c.operation}:${c.path}`), ["modified:src/a.ts", "modified:src/shared.ts"]);

    // Merge A -> clean
    const mergeA = await manager.mergeToMain(workspace, baseTree, treeA);
    assert.equal(mergeA.merged, true);
    assert.equal(await readFile(path.join(workspace, "src", "a.ts"), "utf8"), "export const a = 2;\n");
    assert.equal(await readFile(path.join(workspace, "src", "shared.ts"), "utf8"), "export const shared = 'from-a';\n");

    // Merge B -> conflict on src/shared.ts, main workspace untouched
    const mergeB = await manager.mergeToMain(workspace, baseTree, treeB);
    assert.equal(mergeB.merged, false);
    assert.ok(mergeB.conflicts.includes("src/shared.ts"));
    assert.equal(await readFile(path.join(workspace, "src", "b.ts"), "utf8"), "export const b = 1;\n");

    // Rollback main workspace to baseTree
    await manager.rollbackToTree(workspace, baseTree);
    assert.equal(await readFile(path.join(workspace, "src", "a.ts"), "utf8"), "export const a = 1;\n");
    assert.equal(await readFile(path.join(workspace, "src", "shared.ts"), "utf8"), "export const shared = 'base';\n");

    // Remove sandboxes must NOT delete main workspace node_modules
    await manager.removeSandbox(sandboxA);
    await manager.removeSandbox(sandboxB);
    assert.equal(await readFile(path.join(workspace, "node_modules", "pkg", "index.js"), "utf8"), "module.exports = 42;\n");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
