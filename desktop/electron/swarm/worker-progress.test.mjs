import assert from "node:assert/strict";
import test from "node:test";
import { workerProgress } from "../../dist-electron/swarm/worker-progress.js";
import { swarmInstructions } from "../../dist-electron/swarm/instructions.js";

const agent = { createdAt: "2026-12-03T00:00:00Z", completedAt: null };

test("progress counts unique Items, preserves parallel tools, and excludes delta chunks", () => {
  const events = [
    { type: "item.started", item: { id: "r", kind: "reasoning", status: "in_progress" } },
    { type: "item.delta", itemId: "r", delta: "thinking" },
    { type: "item.started", item: { id: "a", kind: "tool", tool: "read_file", status: "in_progress" } },
    { type: "item.completed", item: { id: "a", kind: "tool", tool: "read_file", status: "completed" } },
    { type: "item.started", item: { id: "b", kind: "tool", tool: "search_files", status: "in_progress" } },
    { type: "item.started", item: { id: "c", kind: "tool", tool: "read_file", status: "in_progress" } },
    { type: "item.completed", item: { id: "u", kind: "user_message", status: "completed" } },
  ];
  const progress = workerProgress(agent, { turnId: "turn", events }, undefined, Date.parse(agent.createdAt) + 3000);
  assert.equal(progress.itemCount, 5);
  assert.equal(progress.toolCallCount, 3);
  assert.deepEqual(progress.activeTools, ["search_files", "read_file"]);
  assert.equal(progress.elapsedMs, 3000);
});

test("finished elapsed time stops growing; missing Runtime data stays unknown", () => {
  const progress = workerProgress({ ...agent, completedAt: "2026-12-03T00:00:05Z" }, null);
  assert.equal(progress.elapsedMs, 5000);
  assert.equal(progress.itemCount, null);
  assert.equal(progress.toolCallCount, null);
});

test("coordinator and worker instructions are scoped to their role and decision mode", () => {
  assert.equal(swarmInstructions(), "");
  const context = { isHost: true, swarm: { decisionMode: "user" } };
  assert.match(swarmInstructions(context), /approximately every 20 seconds/);
  assert.match(swarmInstructions(context), /ask_user_decision/);
  assert.doesNotMatch(swarmInstructions({ ...context, swarm: { decisionMode: "coordinator" } }), /ask_user_decision/);
  assert.match(swarmInstructions({ ...context, isHost: false }), /continue working in the same Turn/);
});
