import assert from "node:assert/strict";
import test from "node:test";
import { orphanedAgents } from "../../dist-electron/swarm/recovery-policy.js";

const worker = { id: "worker", status: "running", conversationId: "thread" };
const task = { status: "running", agents: [worker] };

test("locally owned workers without a Turn are protected during preparation and finalization", () => {
  assert.deepEqual(orphanedAgents(task, true, () => false), []);
});

test("restart recovery only selects unowned running agents without a live Turn", () => {
  assert.deepEqual(orphanedAgents(task, false, () => false), [worker]);
  assert.deepEqual(orphanedAgents(task, false, () => true), []);
  assert.deepEqual(orphanedAgents({ ...task, status: "cancelled" }, false, () => false), []);
  assert.deepEqual(orphanedAgents({ ...task, agents: [{ ...worker, status: "completed" }] }, false, () => false), []);
});
