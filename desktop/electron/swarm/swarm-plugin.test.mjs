import assert from "node:assert/strict";
import test from "node:test";
import { createSwarmCoordinatorPlugin, createSwarmWorkerPlugin } from "../../dist-electron/swarm/swarm-plugin.js";

function makeHandlers(overrides = {}) {
  return {
    ask_clarifying_questions: async (input) => input,
    propose_plan: async (input) => input,
    spawn_agent: async (input) => input,
    list_agents: async (input) => ({ maxConcurrency: 4, runningCount: 1, filter: input.agentId ?? null }),
    send_agent_message: async (input) => input,
    stop_agent: async (input) => input,
    merge_agent_changes: async (input) => input,
    ask_user_decision: async (input) => input,
    complete_task: async (input) => input,
    ...overrides,
  };
}

test("running phase exposes list_agents and omits clarifying tools", async () => {
  const plugin = createSwarmCoordinatorPlugin("running", "coordinator", makeHandlers());
  const names = plugin.definitions().map((def) => def.name);

  assert.ok(names.includes("list_agents"));
  assert.ok(names.includes("spawn_agent"));
  assert.ok(!names.includes("ask_clarifying_questions"));
  assert.ok(!names.includes("ask_user_decision"));

  const res = await plugin.execute({
    callId: "call-1",
    tool: "list_agents",
    arguments: { agentId: "worker-1" },
  });
  assert.deepEqual(res.result, { maxConcurrency: 4, runningCount: 1, filter: "worker-1" });
});

test("user decision mode includes ask_user_decision and parses structured payload", async () => {
  const plugin = createSwarmCoordinatorPlugin("running", "user", makeHandlers());
  const names = plugin.definitions().map((def) => def.name);

  assert.ok(names.includes("ask_user_decision"));

  const res = await plugin.execute({
    callId: "call-2",
    tool: "ask_user_decision",
    arguments: { title: "Merge conflict", options: ["Keep A", "Keep B"] },
  });
  assert.deepEqual(res.result, { title: "Merge conflict", options: ["Keep A", "Keep B"] });
});

test("workers can send intermediate replies without coordinator lifecycle tools", async () => {
  const messages = [];
  const plugin = createSwarmWorkerPlugin(async (message) => {
    messages.push(message);
    return { sent: true, final: false };
  });
  assert.deepEqual(plugin.definitions().map((item) => item.name), ["send_agent_message"]);
  const result = await plugin.execute({ callId: "reply", tool: "send_agent_message", arguments: { message: "Still reviewing; found one issue." } });
  assert.deepEqual(result.result, { sent: true, final: false });
  assert.deepEqual(messages, ["Still reviewing; found one issue."]);
  await assert.rejects(plugin.execute({ callId: "finish", tool: "complete_task", arguments: {} }), /unknown_swarm_tool/);
});
