import { useEffect, useState } from "react";
import { subscribeConversationEvents } from "../../features/conversation-chat/conversation-subscription";
import { projectRuntimeMessages } from "../../features/conversation-chat/runtime-messages";

export function useAgentThread(conversationId: string | null | undefined) {
  const [state, setState] = useState<{ id: string | null; messages: LocalMessage[]; running: boolean }>({
    id: null,
    messages: [],
    running: false,
  });

  useEffect(() => {
    if (!conversationId) return;
    return subscribeConversationEvents(conversationId, {
      loaded(conversation, snapshot) {
        setState({
          id: conversationId,
          messages: conversation.messages ?? [],
          running: snapshot?.status === "in_progress",
        });
      },
      events(events) {
        setState((prev) => {
          const base = prev.id === conversationId ? prev.messages : [];
          const next = projectRuntimeMessages(base, events);
          const finished = events.some((ev) => ev.type === "turn.completed" || ev.type === "turn.failed" || ev.type === "turn.interrupted");
          const started = events.some((ev) => ev.type === "turn.started" || ev.type.startsWith("item."));
          return {
            id: conversationId,
            messages: next,
            running: finished ? false : started ? true : prev.running,
          };
        });
      },
      toolStarted() {},
      failed() {},
    });
  }, [conversationId]);

  if (!conversationId || state.id !== conversationId) {
    return { messages: [] as LocalMessage[], running: false };
  }
  return { messages: state.messages, running: state.running };
}
