import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { URL } from "node:url";
import test from "node:test";

// Exercise the actual host and ordinary entry; replace only external resources.
const state = globalThis.__turnOwnership = { streams: new Map(), receipts: [], finishes: [] };
const modules = {
  "electron": `export const app={getPath:()=>'/unused'}; export const BrowserWindow={getAllWindows:()=>[]};`,
  "/runtime/turn-service.js": `export function streamMessage(thread,content,model,edit,attachments,event,execution,context) {
    let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});
    globalThis.__turnOwnership.streams.set(thread,{event,resolve,reject,context});return promise;
  }`,
  "/runtime/sqlite-event-store.js": `export class SqliteEventStore { load(){return []} loadExecutions(){return []} create(){} append(){} prune(){} close(){} }`,
  "/runtime/desktop-execution-adapter.js": `export const createDesktopTurnExecution=()=>({complete(){},async interrupt(){}});`,
  "/runtime/cancellation-recovery.js": `export const startCancellationRecovery=()=>()=>{};`,
  "/files/snapshot-host.js": `export const setSnapshotRequestReader=()=>{};`,
  "/runtime/operation-approval.js": `export const cancelOperationApprovals=()=>{};export const setApprovalPreferences=()=>{};`,
  "/projects/projects-service.js": `export const listProjects=async()=>[{id:'project',path:'/workspace',conversations:[{id:'normal'}]}];`,
  "/conversations/followup-host.js": `export const initializeFollowups=()=>{};
    export const followupReceived=async(thread,id)=>{globalThis.__turnOwnership.receipts.push([thread,id])};
    export const finishFollowups=async(thread,completed)=>{globalThis.__turnOwnership.finishes.push([thread,completed])};`,
};
registerHooks({ resolve(specifier, context, next) {
  const resolved = specifier === "electron" ? specifier : new URL(specifier, context.parentURL).pathname;
  const entry = Object.entries(modules).find(([key]) => resolved.endsWith(key));
  if (entry) return { url: `data:text/javascript,${encodeURIComponent(entry[1])}`, shortCircuit: true };
  return next(specifier, context);
} });
const runtime = await import("../../dist-electron/runtime/desktop-runtime-host.js");
const { startConversationTurn } = await import("../../dist-electron/conversations/conversation-turns.js");
runtime.initializeAgentRuntime();
const context = { projectId: "swarm-thread", workspacePath: "/sandbox", approvalPolicy: "allow" };

test("ordinary and Swarm Turn receipts and completion stay isolated, including replayed receipts", async () => {
  const ordinary = startConversationTurn({ threadId: "normal", content: "work", followupId: "initial" });
  const swarm = runtime.startTurn({ threadId: "swarm-thread", content: "worker", executionContext: context });
  assert.equal(runtime.activeThreadTurn("normal"), ordinary.turnId, "reservation is synchronous, before workspace lookup");
  const normalStream = state.streams.get("normal");
  const swarmStream = state.streams.get("swarm-thread");
  assert.deepEqual(await normalStream.context, { projectId: "project", workspacePath: "/workspace", approvalPolicy: "conversation" });
  normalStream.event({ type: "run.started", runId: ordinary.turnId });
  normalStream.event({ type: "run.started", runId: ordinary.turnId });
  const receipt = (id) => ({ type: "input.received", inputId: id, messageId: id, content: "guidance", attachments: [] });
  normalStream.event(receipt("normal-guidance"));
  normalStream.event(receipt("normal-guidance"));
  swarmStream.event(receipt("worker-guidance"));
  assert.deepEqual(state.receipts, [["normal", "initial"], ["normal", "normal-guidance"]]);
  const waits = [runtime.waitForTurn(ordinary.turnId), runtime.waitForTurn(swarm.turnId)];
  swarmStream.resolve({ messages: [] }); normalStream.resolve({ messages: [] });
  await Promise.all(waits);
  assert.deepEqual(state.finishes, [["normal", true]]);
  assert.equal(runtime.activeThreadTurn("normal"), undefined);
  const events = runtime.getThreadSnapshot("swarm-thread").events;
  assert.equal(events.at(-1).type, "turn.completed");
  assert.deepEqual(events.map((event) => event.sequence), events.map((_event, index) => index + 1));
});

test("failure and interruption settle only the owning ordinary queue after cleanup", async () => {
  for (const kind of ["failed", "interrupted"]) {
    const { turnId } = startConversationTurn({ threadId: `normal-${kind}`, content: "work" });
    const stream = state.streams.get(`normal-${kind}`);
    const wait = runtime.waitForTurn(turnId);
    if (kind === "failed") { stream.reject(new Error("provider_error")); await assert.rejects(wait, /provider_error/); }
    else { await runtime.interruptTurn(turnId); stream.resolve({ messages: [] }); await wait; }
    assert.deepEqual(state.finishes.at(-1), [`normal-${kind}`, false]);
    assert.equal(runtime.activeThreadTurn(`normal-${kind}`), undefined);
    assert.equal(runtime.getThreadSnapshot(`normal-${kind}`).status, kind);
  }
  const before = state.finishes.length;
  const { turnId } = runtime.startTurn({ threadId: "failed-worker", content: "work", executionContext: context });
  const wait = runtime.waitForTurn(turnId);
  state.streams.get("failed-worker").reject(new Error("worker_failed"));
  await assert.rejects(wait, /worker_failed/);
  assert.equal(state.finishes.length, before, "Swarm failure does not open or pause an ordinary queue");
});
