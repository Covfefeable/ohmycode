import assert from "node:assert/strict";
import test from "node:test";
import { TurnGuidance } from "../../dist-electron/swarm/turn-guidance.js";
import { CoordinatorMailbox } from "../../dist-electron/swarm/coordinator-mailbox.js";
import { setTimeout as delay } from "node:timers/promises";

function setup(overrides = {}) {
  const posts = [];
  const host = {
    active: () => "active-turn",
    ready: async () => {},
    post: async (...args) => { posts.push(args); },
    status: async () => "not_received",
    wait: async () => {},
    isFinishedError: (error) => error.message === "turn_finished",
    ...overrides,
  };
  return { host, posts, guidance: new TurnGuidance(host) };
}

test("a busy Turn accepts guidance without waiting for completion or changing execution", async () => {
  const { guidance, posts } = setup({ wait: () => assert.fail("must not wait for the active Turn") });
  assert.equal(await guidance.inject("thread", "input", "User correction"), true);
  assert.deepEqual(posts, [["active-turn", "input", "User correction"]]);
});

test("idle recipients are returned to the caller for wakeup", async () => {
  const { guidance, posts } = setup({ active: () => undefined });
  assert.equal(await guidance.inject("thread", "input", "Report"), false);
  assert.equal(posts.length, 0);
});

test("guidance waits for server Turn creation before posting", async () => {
  let ready = false;
  const { guidance } = setup({
    ready: async () => { ready = true; },
    post: async () => { assert.equal(ready, true); },
  });
  assert.equal(await guidance.inject("thread", "input", "Report"), true);
});

test("failure before server Turn creation returns the message for wakeup", async () => {
  const { guidance, host, posts } = setup({
    ready: async () => { host.active = () => undefined; },
  });
  assert.equal(await guidance.inject("thread", "input", "Report"), false);
  assert.equal(posts.length, 0);
});

test("a lost HTTP acknowledgement does not duplicate accepted guidance", async () => {
  const { guidance } = setup({
    post: async () => { throw new Error("network"); },
    status: async () => "waiting",
  });
  assert.equal(await guidance.inject("thread", "input", "Report"), true);
});

test("a Turn finishing during delivery is reconciled before wakeup", async () => {
  const waited = [];
  const { guidance } = setup({
    post: async () => { throw new Error("turn_finished"); },
    wait: async (id) => { waited.push(id); },
  });
  assert.equal(await guidance.inject("thread", "input", "Report"), false);
  assert.deepEqual(waited, ["active-turn"]);
});

test("uncertain delivery is reconciled against the original Turn before retrying", async () => {
  let reachable = false;
  let posts = 0;
  const { guidance, host } = setup({
    post: async () => { posts += 1; throw new Error("network"); },
    status: async () => { if (!reachable) throw new Error("network"); return "received"; },
  });
  await assert.rejects(guidance.inject("thread", "input", "Report"), /network/);
  reachable = true;
  host.active = () => "new-turn";
  assert.equal(await guidance.inject("thread", "input", "Report"), true);
  assert.equal(posts, 1);
});

test("user guidance and worker reports are delivered while the main Turn remains active", async () => {
  const { guidance, posts } = setup();
  const mailbox = new CoordinatorMailbox(async (content, _phase, id) => {
    assert.equal(await guidance.inject("thread", id, content), true);
  });
  mailbox.enqueue("User instruction", "running");
  mailbox.enqueue("Worker A completed", "running");
  mailbox.enqueue("Worker B failed", "running");
  await delay(20);
  assert.equal(mailbox.pendingCount, 0);
  assert.equal(posts.map((post) => post[2]).join("\n").includes("Worker B failed"), true);
  assert.equal(new Set(posts.map((post) => post[1])).size, posts.length);
});
