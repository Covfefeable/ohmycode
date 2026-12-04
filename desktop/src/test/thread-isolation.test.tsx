import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { useConversationController } from "../features/conversation-chat/useConversationController";
import { controllerBridge, conversation, deferred, messageText, streamingEvents } from "../features/conversation-chat/controller-test-support";
import { useAgentThread } from "../pages/swarm/useAgentThread";

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("../features/feedback", () => ({ useFeedback: () => ({ toast }) }));
const options = { conversationId: "ordinary", onUpdated: vi.fn(), scrollToBottom: vi.fn() };
function events(threadId: string, text: string): RuntimeEvent[] {
  return streamingEvents("same-turn-id", threadId).map((event) => event.type === "item.delta" ? { ...event, delta: text } : event);
}

test("ordinary chat and a Swarm node subscribe concurrently without crossing or duplicate projection", async () => {
  const bridge = controllerBridge();
  const ordinary = renderHook(() => useConversationController(options));
  const worker = renderHook(() => useAgentThread("worker"));
  await waitFor(() => expect(ordinary.result.current.conversation).not.toBeNull());
  await act(async () => {});
  act(() => {
    for (const event of events("ordinary", "ordinary answer")) { bridge.emit(event); bridge.emit(event); }
    for (const event of events("worker", "worker answer")) { bridge.emit(event); bridge.emit(event); }
  });
  bridge.flush();
  expect(messageText(ordinary.result.current.conversation?.messages)).toContain("ordinary answer");
  expect(messageText(ordinary.result.current.conversation?.messages)).not.toContain("worker answer");
  expect(messageText(worker.result.current.messages)).toContain("worker answer");
  expect(messageText(worker.result.current.messages)).not.toContain("ordinary answer");
  expect(worker.result.current.messages.filter((message) => message.role === "assistant")).toHaveLength(1);
  expect(worker.result.current.running).toBe(true);
});

test("switching Swarm nodes discards old history, callbacks and queued frames", async () => {
  const bridge = controllerBridge();
  const oldHistory = deferred<LocalConversation>();
  bridge.conversations.history.mockImplementation(async (id) => id === "old" ? oldHistory.promise : conversation(id));
  const hook = renderHook(({ id }) => useAgentThread(id), { initialProps: { id: "old" } });
  const oldCallback = bridge.conversations.onThreadEvent.mock.calls[0][1];
  hook.rerender({ id: "new" });
  await act(async () => {});
  act(() => events("new", "new node").forEach(bridge.emit));
  bridge.flush();
  expect(messageText(hook.result.current.messages)).toContain("new node");
  await act(async () => {
    oldHistory.resolve({ ...conversation("old"), messages: [{ id: "old-final", role: "assistant", content: "old history", createdAt: "2026-12-04T00:00:00Z" }] });
    events("old", "old output").forEach(oldCallback);
  });
  bridge.flush();
  expect(messageText(hook.result.current.messages)).toContain("new node");
  expect(messageText(hook.result.current.messages)).not.toMatch(/old history|old output/);
  hook.unmount();
  act(() => events("new", "after unmount").forEach(bridge.emit));
  bridge.flush();
});

test("Swarm snapshot and buffered live events replay once, then history restores on reopen", async () => {
  const bridge = controllerBridge();
  const history = deferred<LocalConversation>();
  bridge.conversations.history.mockReturnValue(history.promise);
  const replay = events("worker", "restored output");
  bridge.conversations.threadSnapshot.mockResolvedValue({ threadId: "worker", turnId: "same-turn-id", status: "in_progress", lastSequence: 4, events: replay });
  const hook = renderHook(() => useAgentThread("worker"));
  act(() => replay.forEach(bridge.emit));
  await act(async () => history.resolve(conversation("worker")));
  bridge.flush();
  expect(hook.result.current.messages).toHaveLength(2);
  const assistant = hook.result.current.messages.find((message) => message.role === "assistant")!;
  expect(assistant.activity?.filter((step) => step.type === "message")).toHaveLength(1);
  expect(messageText(hook.result.current.messages).split("restored output")).toHaveLength(2);
  act(() => bridge.emit({ type: "turn.completed", threadId: "worker", turnId: "same-turn-id", sequence: 5 }));
  bridge.flush();
  expect(hook.result.current.running).toBe(false);
  hook.unmount();
  bridge.conversations.history.mockResolvedValue({ ...conversation("worker"), messages: [{ id: "final", role: "assistant", content: "saved answer", createdAt: "2026-12-04T00:00:00Z" }] });
  bridge.conversations.threadSnapshot.mockResolvedValue(null);
  const reopened = renderHook(() => useAgentThread("worker"));
  await waitFor(() => expect(reopened.result.current.messages[0]?.content).toBe("saved answer"));
  expect(reopened.result.current.running).toBe(false);
});
