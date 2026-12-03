import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { CoordinatorMailbox } from "../../dist-electron/swarm/coordinator-mailbox.js";

test("concurrent worker completions coalesce into single-flight turns without overlap", async () => {
  const calls = [];
  let inFlight = 0;
  let maxConcurrent = 0;

  const mailbox = new CoordinatorMailbox(async (prompt, phase) => {
    inFlight += 1;
    maxConcurrent = Math.max(maxConcurrent, inFlight);
    calls.push({ prompt, phase });
    await delay(25);
    inFlight -= 1;
  });

  mailbox.enqueue("worker-1 finished", "running");
  mailbox.enqueue("worker-2 finished", "running");
  mailbox.enqueue("worker-3 finished", "running");

  await delay(90);

  assert.equal(maxConcurrent, 1);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].prompt, "worker-1 finished");
  assert.equal(calls[1].prompt, "worker-2 finished\n\n---\n\nworker-3 finished");
  assert.equal(mailbox.pendingCount, 0);
});

test("turn_already_running retries with backoff without dropping queued messages", async () => {
  const delivered = [];
  let attempts = 0;

  const mailbox = new CoordinatorMailbox(
    async (prompt) => {
      attempts += 1;
      if (attempts < 3) throw new Error("turn_already_running");
      delivered.push(prompt);
    },
    undefined,
    [10, 15, 20],
  );

  mailbox.enqueue("user steering note", "running");
  await delay(80);

  assert.equal(attempts, 3);
  assert.deepEqual(delivered, ["user steering note"]);
  assert.equal(mailbox.pendingCount, 0);
});

test("failed batch is retained rather than shifted so next wakeup delivers it", async () => {
  const errors = [];
  const delivered = [];
  let shouldFail = true;

  const mailbox = new CoordinatorMailbox(
    async (prompt) => {
      if (shouldFail) throw new Error("provider_unavailable");
      delivered.push(prompt);
    },
    (error) => errors.push(String(error)),
    [5],
  );

  mailbox.enqueue("worker-a report", "running");
  await delay(25);

  assert.equal(errors.length, 1);
  assert.equal(mailbox.pendingCount, 1);

  shouldFail = false;
  mailbox.enqueue("worker-b report", "running");
  await delay(25);

  assert.deepEqual(delivered, ["worker-a report\n\n---\n\nworker-b report"]);
  assert.equal(mailbox.pendingCount, 0);
});
