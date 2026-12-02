import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { CoordinatorMailbox } from "../../dist-electron/swarm/coordinator-mailbox.js";

test("concurrent worker completions coalesce into single-flight turns without overlap or caller rejection", async () => {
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
});
