import { activeBrowser } from "../browser/browser-service.js";
import { deleteConversation } from "../projects/projects-service.js";
import type { MessageAttachment } from "../projects/types.js";
import { activeThreadTurn } from "../runtime/desktop-runtime-host.js";
import { startConversationTurn } from "./conversation-turns.js";
import { enqueueFollowup, followupSnapshot } from "./followup-host.js";

export async function submitConversationMessage(input: {
  conversationId: string;
  content: string;
  modelId?: string;
  reasoningEffort?: string;
  editMessageId?: string;
  attachments?: MessageAttachment[];
}) {
  const { conversationId, content, modelId, reasoningEffort, editMessageId, attachments = [] } = input;
  const state = await followupSnapshot(conversationId);
  if (!editMessageId && (activeThreadTurn(conversationId) || state.inputs.length)) {
    await enqueueFollowup(conversationId, { id: crypto.randomUUID(), content, modelId, reasoningEffort, attachments, status: "queued" });
    return { queued: true as const };
  }
  return startConversationTurn({ threadId: conversationId, content, modelId, reasoningEffort, editMessageId, attachments });
}

export async function removeConversation(projectId: string, conversationId: string): Promise<void> {
  await deleteConversation(projectId, conversationId);
  activeBrowser().closeSession(conversationId);
}
