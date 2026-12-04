import type { FollowupInput } from "@ohmycode/protocol";
import { listProjects } from "../projects/projects-service.js";
import type { MessageAttachment } from "../projects/types.js";
import { activeThreadTurn, startTurn } from "../runtime/desktop-runtime-host.js";
import type { SqliteEventStore } from "../runtime/sqlite-event-store.js";
import { initializeFollowups, finishFollowups, followupReceived } from "./followup-host.js";

type Input = {
  threadId: string;
  turnId?: string;
  followupId?: string;
  content: string;
  modelId?: string;
  reasoningEffort?: string;
  editMessageId?: string;
  attachments?: MessageAttachment[];
};

export function initializeConversationRuntime(store: SqliteEventStore): void {
  initializeFollowups(store, {
    active: activeThreadTurn,
    start: (threadId, input: FollowupInput) => { startConversationTurn({ ...input, threadId, followupId: input.id }); },
  });
}

export function startConversationTurn(input: Input) {
  const executionContext = listProjects().then((projects) => {
    const project = projects.find((item) => item.conversations.some((conversation) => conversation.id === input.threadId));
    return { projectId: project?.id ?? input.threadId, workspacePath: project?.path, approvalPolicy: "conversation" as const };
  });
  const received = new Set<string>();
  const receive = (id: string) => {
    if (received.has(id)) return;
    received.add(id);
    void followupReceived(input.threadId, id).catch(console.error);
  };
  const { followupId, ...turn } = input;
  return startTurn({
    ...turn,
    executionContext,
    lifecycle: {
      started: () => { if (followupId) receive(followupId); },
      inputReceived: receive,
      settled: (completed) => { void finishFollowups(input.threadId, completed).catch(console.error); },
    },
  });
}
