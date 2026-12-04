import assert from "node:assert/strict";
import test from "node:test";
import { swarmExecutionContext } from "../../dist-electron/swarm/execution-context.js";

const scope = { enabledSkillIds: ["skill"], enabledMcpIds: ["mcp"], skillInstructions: "scope instructions", preloadedTools: [] };
const base = { conversationId: "thread", workspacePath: "/sandbox", capabilityScope: scope, decisionMode: "user" };
test("Swarm keeps workspace, automatic approval, capabilities and role tool scopes", async () => {
  const worker = swarmExecutionContext({ ...base, role: "worker", needsBrowser: true, sendMessage: async (message) => ({ message }) });
  assert.equal(worker.approvalPolicy, "allow");
  assert.equal(worker.workspacePath, "/sandbox");
  assert.equal(worker.capabilityScope, scope);
  assert.equal(worker.needsBrowser, true);
  const plugin = worker.extensionTools[0];
  assert.deepEqual(plugin.definitions().map((tool) => tool.name), ["send_agent_message"]);
  assert.deepEqual((await plugin.execute({ callId: "reply", tool: "send_agent_message", arguments: { message: "progress" } })).result, { message: "progress" });
  const context = (phase, decisionMode) => swarmExecutionContext({ ...base, role: "coordinator", phase, decisionMode, handlers: {} });
  assert.deepEqual(context("clarifying", "user").extensionTools[0].definitions().map((tool) => tool.name), ["ask_clarifying_questions", "propose_plan"]);
  const running = context("running", "user");
  assert.equal(running.needsBrowser, false);
  assert.equal(running.capabilityScope, scope);
  assert.ok(running.extensionTools[0].handles("spawn_agent"));
  assert.ok(running.extensionTools[0].handles("ask_user_decision"));
  assert.equal(context("running", "coordinator").extensionTools[0].handles("ask_user_decision"), false);
});
