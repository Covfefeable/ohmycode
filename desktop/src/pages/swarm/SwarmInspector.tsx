import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties } from "react";
import { isTerminalAgentStatus } from "@ohmycode/protocol";
import { ArrowUp, Check, FileCode2, GitMerge, Globe, MessageSquare, Square, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { BrowserPanel } from "../../features/browser-panel/BrowserPanel";
import { useFeedback } from "../../features/feedback";
import { useSidePanelResize } from "../../shared/hooks/useSidePanelResize";
import { Button } from "../../shared/ui/button";
import { IconButton } from "../../shared/ui/icon-button";
import { Tooltip } from "../../shared/ui/tooltip";
import { SwarmThreadMessages } from "./SwarmThreadMessages";
import { useAgentThread } from "./useAgentThread";
import styles from "./SwarmInspector.module.css";

const FileDiffViewer = lazy(() =>
  import("../../features/conversation-chat/activity-timeline/file-diff-viewer/FileDiffViewer").then((m) => ({
    default: m.FileDiffViewer,
  })),
);

type SwarmAgent = Awaited<ReturnType<typeof window.ohmycode.swarm.get>>["agents"][number];
type BrowserState = Awaited<ReturnType<typeof window.ohmycode.browser.state>>;

type Props = {
  taskId: string;
  agent: SwarmAgent;
  onMerge(agentId: string): Promise<void>;
  onSendMessage(agentId: string, message: string): Promise<void>;
  onStopAgent(agentId: string): Promise<void>;
  onClose(): void;
};

export function SwarmInspector({ taskId, agent, onMerge, onSendMessage, onStopAgent, onClose }: Props) {
  const { t } = useTranslation();
  const { toast } = useFeedback();
  const panelRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const followBottomRef = useRef(true);
  const resize = useSidePanelResize(panelRef, true, "ohmycode.swarmInspectorWidth");
  const [tab, setTab] = useState<"stream" | "changes" | "browser">("stream");
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [diffDetail, setDiffDetail] = useState<{ key: string; path: string; original: string; modified: string } | null>(null);
  const [draft, setDraft] = useState("");
  const [merging, setMerging] = useState(false);
  const [browserState, setBrowserState] = useState<BrowserState | null>(null);

  const thread = useAgentThread(agent.conversationId);
  useEffect(() => {
    followBottomRef.current = true;
    if (bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
  }, [agent.id, tab]);
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const observer = new ResizeObserver(() => {
      if (followBottomRef.current) body.scrollTop = body.scrollHeight;
    });
    for (const child of body.children) observer.observe(child);
    if (followBottomRef.current) body.scrollTop = body.scrollHeight;
    return () => observer.disconnect();
  }, [agent.id, tab, thread.messages]);
  const activeFile = selectedFile && agent.changedFiles.some((f) => f.path === selectedFile)
    ? selectedFile
    : agent.changedFiles[0]?.path ?? null;

  useEffect(() => {
    if (tab !== "changes" || !activeFile) return;
    const key = `${agent.id}:${agent.afterTree}:${activeFile}`;
    if (diffDetail?.key === key) return;
    let cancelled = false;
    void window.ohmycode.swarm.fileDiff(taskId, agent.id, activeFile)
      .then((res) => { if (!cancelled) setDiffDetail({ key, ...res }); })
      .catch(() => { if (!cancelled) toast({ type: "error", message: t("snapshots.previewFailed") }); });
    return () => { cancelled = true; };
  }, [tab, taskId, agent.id, agent.afterTree, activeFile, diffDetail?.key, t, toast]);

  useEffect(() => {
    const convId = agent.conversationId;
    if (!convId || (!agent.needsBrowser && tab !== "browser")) return;
    void window.ohmycode.browser.setOpened(convId, tab === "browser").then(setBrowserState);
    const off = window.ohmycode.browser.onState(convId, setBrowserState);
    return () => {
      off();
      void window.ohmycode.browser.setOpened(convId, false);
    };
  }, [agent.conversationId, agent.needsBrowser, tab]);

  const isFinished = isTerminalAgentStatus(agent.status);

  const submitWorkerMessage = async () => {
    const text = draft.trim();
    if (!text || isFinished) return;
    setDraft("");
    try {
      await onSendMessage(agent.id, text);
    } catch {
      setDraft(text);
    }
  };

  return (
    <aside
      ref={panelRef}
      className={styles.drawer}
      style={{ "--browser-panel-width": resize.width ? `${resize.width}px` : undefined } as CSSProperties}
    >
      <div
        className={styles.resizeHandle}
        role="separator"
        tabIndex={0}
        aria-label={t("browserResize")}
        aria-orientation="vertical"
        aria-valuenow={resize.width ? Math.round(resize.width) : undefined}
        onPointerDown={resize.start}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          resize.nudge(event.key === "ArrowLeft" ? 1 : -1);
        }}
      />

      <header className={styles.header}>
        <div className={styles.titleWrap}>
          <h3>{agent.role}</h3>
          <span className={`${styles.statusBadge} ${styles[agent.status] ?? ""}`}>
            {t(`swarm.agent_${agent.status}`)}
          </span>
        </div>
        <div className={styles.headerActions}>
          {!agent.isCoordinator && agent.status === "running" && (
            <Tooltip content={t("swarm.stopAgent")}>
              <IconButton tone="danger" aria-label={t("swarm.stopAgent")} onClick={() => void onStopAgent(agent.id)}>
                <Square size={13} />
              </IconButton>
            </Tooltip>
          )}
          <Tooltip content={t("common.close")}>
            <IconButton aria-label={t("common.close")} onClick={onClose}><X size={15} /></IconButton>
          </Tooltip>
        </div>
      </header>

      <div className={styles.tabs} role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "stream"}
          className={`${styles.tabBtn} ${tab === "stream" ? styles.active : ""}`}
          onClick={() => setTab("stream")}
        >
          <MessageSquare size={14} />
          <span>{t("swarm.inspectorStream")}</span>
        </button>

        {!agent.isCoordinator && (
          <button
            type="button"
            role="tab"
            aria-selected={tab === "changes"}
            className={`${styles.tabBtn} ${tab === "changes" ? styles.active : ""}`}
            onClick={() => setTab("changes")}
          >
            <FileCode2 size={14} />
            <span>{t("swarm.inspectorChanges")}</span>
            {agent.changedFiles.length > 0 && <span className={styles.tabCount}>{agent.changedFiles.length}</span>}
          </button>
        )}

        {(agent.needsBrowser || (browserState?.tabs.length ?? 0) > 0) && agent.conversationId && (
          <button
            type="button"
            role="tab"
            aria-selected={tab === "browser"}
            className={`${styles.tabBtn} ${tab === "browser" ? styles.active : ""}`}
            onClick={() => setTab("browser")}
          >
            <Globe size={14} />
            <span>{t("swarm.inspectorBrowser")}</span>
          </button>
        )}
      </div>

      {tab === "stream" && (
        <>
          <div ref={bodyRef} className={styles.body} onScroll={(event) => {
            const body = event.currentTarget;
            followBottomRef.current = body.scrollHeight - body.scrollTop - body.clientHeight < 64;
          }}>
            {!agent.isCoordinator && agent.prompt && (
              <details className={styles.promptDetails}>
                <summary>{t("swarm.inspectorPrompt")}</summary>
                <div className={styles.promptText}>{agent.prompt}</div>
              </details>
            )}
            {agent.errorCode && <div className={styles.errorAlert}>{agent.errorCode}</div>}
            {agent.conversationId && (
              <SwarmThreadMessages
                conversationId={agent.conversationId}
                messages={thread.messages}
                running={thread.running}
                hideInternalPrompts={agent.isCoordinator}
              />
            )}
          </div>
          {!agent.isCoordinator && !isFinished && (
            <div className={styles.workerComposer}>
              <input
                className={styles.workerInput}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={t("swarm.workerMessagePlaceholder")}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void submitWorkerMessage();
                  }
                }}
              />
              <IconButton
                aria-label={t("swarm.send")}
                disabled={!draft.trim()}
                onClick={() => void submitWorkerMessage()}
              >
                <ArrowUp size={15} />
              </IconButton>
            </div>
          )}
        </>
      )}

      {tab === "changes" && (
        <div className={styles.changesPane}>
          {agent.changedFiles.length === 0 ? (
            <p className={styles.emptyHint}>{t("swarm.inspectorNoChanges")}</p>
          ) : (
            <>
              <div className={styles.fileList}>
                {agent.changedFiles.map((file) => (
                  <button
                    key={file.path}
                    type="button"
                    className={`${styles.fileRow} ${activeFile === file.path ? styles.selected : ""}`}
                    onClick={() => setSelectedFile(file.path)}
                  >
                    <span className={styles.filePath}>
                      <FileCode2 size={13} />
                      <span>{file.path}</span>
                    </span>
                    <span className={`${styles.opBadge} ${styles[file.operation]}`}>
                      {file.operation[0].toUpperCase()}
                    </span>
                  </button>
                ))}
              </div>
              <div className={styles.diffContainer}>
                {diffDetail && diffDetail.path === activeFile ? (
                  <Suspense fallback={<p className={styles.emptyHint}>{t("agent.loadingDiff")}</p>}>
                    <FileDiffViewer key={diffDetail.key} changes={[diffDetail]} />
                  </Suspense>
                ) : (
                  <p className={styles.emptyHint}>{t("swarm.inspectorSelectFile")}</p>
                )}
              </div>
              <footer className={styles.changesFooter}>
                {agent.merged ? (
                  <span className={styles.statusBadge}><Check size={12} /> {t("swarm.mergedBadge")}</span>
                ) : (
                  <Button
                    variant="primary"
                    disabled={merging || agent.status === "running"}
                    onClick={async () => {
                      setMerging(true);
                      try { await onMerge(agent.id); }
                      finally { setMerging(false); }
                    }}
                  >
                    <GitMerge size={14} />
                    {t("swarm.mergeToMain")}
                  </Button>
                )}
              </footer>
            </>
          )}
        </div>
      )}

      {tab === "browser" && agent.conversationId && browserState && (
        <div className={styles.browserEmbed}>
          <BrowserPanel
            conversationId={agent.conversationId}
            state={browserState}
            active
            embedded
          />
        </div>
      )}
    </aside>
  );
}
