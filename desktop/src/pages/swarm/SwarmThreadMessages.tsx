import { ActivityExpansionProvider } from "../../features/conversation-chat/activity-timeline/ActivityExpansionProvider";
import { ActivityTimeline } from "../../features/conversation-chat/activity-timeline/ActivityTimeline";
import { withoutFinalResponse } from "../../features/conversation-chat/activity-timeline/updateActivity";
import { ImageScopeContext } from "../../shared/ui/image-preview/image-scope";
import { MarkdownContent } from "../../shared/ui/markdown-content";
import styles from "./SwarmThreadMessages.module.css";

type Props = {
  conversationId: string;
  messages: LocalMessage[];
  running: boolean;
  hideInternalPrompts?: boolean;
};

export function SwarmThreadMessages({ conversationId, messages, running, hideInternalPrompts = false }: Props) {
  const visible = hideInternalPrompts
    ? messages.filter((msg, idx) => !(idx === 0 && msg.role === "user" && msg.content.startsWith("你是本次多 Agent 协作的主控")))
    : messages;

  return (
    <ImageScopeContext.Provider value={{ conversationId }}>
      <ActivityExpansionProvider>
        <div className={styles.thread}>
          {visible.map((message) => {
            if (message.role === "user") {
              return (
                <article key={message.id} className={styles.user}>
                  <div className={styles.userBubble}>
                    <MarkdownContent>{message.content}</MarkdownContent>
                  </div>
                </article>
              );
            }
            const steps = message.activity?.length
              ? withoutFinalResponse(message.activity, message.content)
              : message.reasoning
                ? [{ id: `reasoning-${message.id}`, type: "reasoning" as const, content: message.reasoning, status: "completed" as const }]
                : [];
            const isStreaming = running && message.id.startsWith("stream-");
            const showBody = Boolean(message.content) || !message.activity?.some((step) => step.type === "message");
            return (
              <article key={message.id} className={styles.assistant}>
                <ActivityTimeline
                  active={isStreaming}
                  durationMs={message.agentDurationMs}
                  startedAt={message.agentStartedAt}
                  steps={steps}
                />
                {showBody && (
                  <div className={styles.response}>
                    <MarkdownContent>{message.content || (isStreaming ? "▍" : "")}</MarkdownContent>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </ActivityExpansionProvider>
    </ImageScopeContext.Provider>
  );
}
