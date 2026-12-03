import { useEffect, useRef, useState } from "react";
import { Check, FolderOpen, HelpCircle, LoaderCircle, Play, Sparkles, Workflow } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useFeedback } from "../../features/feedback";
import { TaskComposer } from "../../features/task-composer";
import { Button } from "../../shared/ui/button";
import { CapabilityToken } from "../../shared/ui/capability-token";
import { MarkdownContent } from "../../shared/ui/markdown-content";
import { Select } from "../../shared/ui/select";
import { SwarmThreadMessages } from "./SwarmThreadMessages";
import { useAgentThread } from "./useAgentThread";
import styles from "./SwarmIntakeView.module.css";

type SwarmTask = Awaited<ReturnType<typeof window.ohmycode.swarm.get>>;

type Props = {
  task: SwarmTask | null;
  workspacePath: string;
  models: ModelConfiguration[];
  skills: { id: string; name: string }[];
  mcps: { id: string; name: string }[];
  onSelectWorkspace(): Promise<string | null>;
  onCreateTask(input: {
    goal: string;
    workspacePath: string;
    coordinatorModelId: string;
    reasoningEffort: string;
    decisionMode: "user" | "coordinator";
    enabledSkillIds: string[];
    enabledMcpIds: string[];
    maxConcurrency: number;
  }): Promise<void>;
  onAnswerQuestions(answers: Record<string, unknown>): Promise<void>;
  onSteerCoordinator(message: string): Promise<void>;
  onConfirmPlan(): Promise<void>;
  onStopTask(): Promise<void>;
};

export function SwarmIntakeView({
  task,
  workspacePath,
  models,
  skills,
  mcps,
  onSelectWorkspace,
  onCreateTask,
  onAnswerQuestions,
  onSteerCoordinator,
  onConfirmPlan,
  onStopTask,
}: Props) {
  const { t } = useTranslation();
  const { toast } = useFeedback();
  const [selectedModelId, setSelectedModelId] = useState("");
  const [reasoningEffort, setReasoningEffort] = useState("");
  const [decisionMode, setDecisionMode] = useState<"user" | "coordinator">("user");
  const [maxConcurrency, setMaxConcurrency] = useState(4);
  const [skillIds, setSkillIds] = useState<string[]>([]);
  const [mcpIds, setMcpIds] = useState<string[]>([]);
  const [capOpen, setCapOpen] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [clarifyNote, setClarifyNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const capRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const composer = composerRef.current;
    const root = rootRef.current;
    if (!composer || !root) return;
    const observer = new ResizeObserver(() => {
      root.style.setProperty("--swarm-composer-height", `${composer.getBoundingClientRect().height}px`);
    });
    observer.observe(composer);
    return () => observer.disconnect();
  }, [task?.id]);

  const effectiveModelId = selectedModelId || models[0]?.id || "";
  const coordinator = task?.agents.find((a) => a.isCoordinator);
  const thread = useAgentThread(coordinator?.conversationId);

  useEffect(() => {
    if (!capOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!capRef.current?.contains(e.target as Node)) setCapOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [capOpen]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [thread.messages.length, task?.pendingQuestions, task?.plan]);

  const toggleId = (list: string[], id: string, setter: (next: string[]) => void) => {
    setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  if (!task) {
    const totalCaps = skillIds.length + mcpIds.length;
    return (
      <div className={styles.root}>
        <div className={styles.configureStage}>
          <div className={styles.configureInner}>
            <div className={styles.hero}>
              <div className={styles.promptMark}>›_</div>
              <p className={styles.eyebrow}>{t("swarm.eyebrow")}</p>
              <h1>{t("swarm.heading")}</h1>
              <p className={styles.description}>{t("swarm.description")}</p>
            </div>

            <div className={styles.configToolbar}>
              <button
                type="button"
                className={styles.workspaceBtn}
                onClick={() => void onSelectWorkspace()}
              >
                <FolderOpen />
                <span>{workspacePath || t("swarm.chooseWorkspace")}</span>
              </button>

              <Select
                compact
                ariaLabel={t("swarm.decisionModeLabel")}
                value={decisionMode}
                options={[
                  { value: "user", label: t("swarm.decisionUser") },
                  { value: "coordinator", label: t("swarm.decisionCoordinator") },
                ]}
                onChange={(v) => setDecisionMode(v as "user" | "coordinator")}
              />

              <Select
                compact
                ariaLabel={t("swarm.concurrencyLabel")}
                value={String(maxConcurrency)}
                options={[1, 2, 4, 6, 8].map((count) => ({
                  value: String(count),
                  label: t("swarm.concurrencyOption", { count }),
                }))}
                onChange={(v) => setMaxConcurrency(Number(v))}
              />

              {(skills.length > 0 || mcps.length > 0) && (
                <div ref={capRef} className={styles.capPopover}>
                  <button type="button" className={styles.capTrigger} onClick={() => setCapOpen((v) => !v)}>
                    <Sparkles />
                    <span>{totalCaps > 0 ? t("swarm.capabilitiesCount", { count: totalCaps }) : t("swarm.capabilitiesEmpty")}</span>
                  </button>
                  {capOpen && (
                    <div className={styles.capMenu}>
                      {skills.length > 0 && (
                        <>
                          <div className={styles.capGroupLabel}>{t("promptEditor.skills")}</div>
                          {skills.map((s) => (
                            <button key={s.id} type="button" className={styles.capOption} onClick={() => toggleId(skillIds, s.id, setSkillIds)}>
                              <CapabilityToken kind="skill" label={s.name} />
                              {skillIds.includes(s.id) && <Check size={14} />}
                            </button>
                          ))}
                        </>
                      )}
                      {mcps.length > 0 && (
                        <>
                          <div className={styles.capGroupLabel}>{t("promptEditor.mcpTools")}</div>
                          {mcps.map((m) => (
                            <button key={m.id} type="button" className={styles.capOption} onClick={() => toggleId(mcpIds, m.id, setMcpIds)}>
                              <CapabilityToken kind="mcp" label={m.name} />
                              {mcpIds.includes(m.id) && <Check size={14} />}
                            </button>
                          ))}
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {totalCaps > 0 && (
              <div className={styles.capTokensRow}>
                {skills.filter((s) => skillIds.includes(s.id)).map((s) => <CapabilityToken key={s.id} kind="skill" label={s.name} />)}
                {mcps.filter((m) => mcpIds.includes(m.id)).map((m) => <CapabilityToken key={m.id} kind="mcp" label={m.name} />)}
              </div>
            )}

            <TaskComposer
              busy={submitting}
              models={models}
              selectedModelId={effectiveModelId}
              reasoningEffort={reasoningEffort}
              onReasoningEffortChange={setReasoningEffort}
              onModelChange={setSelectedModelId}
              onSubmit={async (content) => {
                let dir = workspacePath;
                if (!dir) {
                  const picked = await onSelectWorkspace();
                  if (!picked) {
                    toast({ type: "error", message: t("swarm.workspaceRequired") });
                    return false;
                  }
                  dir = picked;
                }
                setSubmitting(true);
                try {
                  await onCreateTask({
                    goal: content,
                    workspacePath: dir,
                    coordinatorModelId: effectiveModelId,
                    reasoningEffort,
                    decisionMode,
                    enabledSkillIds: skillIds,
                    enabledMcpIds: mcpIds,
                    maxConcurrency,
                  });
                  return true;
                } finally {
                  setSubmitting(false);
                }
              }}
              onStop={async () => {}}
            />
          </div>
        </div>
      </div>
    );
  }

  const isPlanReady = task.status === "ready_to_run" && Boolean(task.plan);
  const questions = task.pendingQuestions ?? [];

  return (
    <div ref={rootRef} className={styles.root}>
      <header className={styles.stepHeader}>
        <div className={styles.titleGroup}>
          <h1>{task.title}</h1>
          <p className={styles.workspaceMeta}>{task.workspacePath}</p>
        </div>
      </header>

      <div ref={scrollRef} className={styles.scrollArea}>
        <div className={styles.chatColumn}>
          <div className={styles.goalBanner}>
            <MarkdownContent>{task.goal}</MarkdownContent>
          </div>

          {coordinator?.conversationId && (
            <SwarmThreadMessages
              conversationId={coordinator.conversationId}
              messages={thread.messages}
              running={thread.running}
              hideInternalPrompts
            />
          )}

          {thread.running && thread.messages.length <= 1 && (
            <div className={styles.thinkingBanner}>
              <LoaderCircle className={styles.spin} />
              <span>{t("swarm.coordinatorThinking")}</span>
            </div>
          )}

          {questions.length > 0 && (
            <section className={styles.interactiveCard}>
              <div className={styles.cardHeader}>
                <HelpCircle />
                <span>{t("swarm.clarifyCardTitle")}</span>
              </div>
              {questions.map((q, idx) => (
                <div key={q.id} className={styles.questionBlock}>
                  <div className={styles.questionTitle}>
                    <span>{idx + 1}. {q.question}</span>
                    <span className={styles.questionHint}>
                      {t(q.multiSelect ? "swarm.clarifyMultiHint" : "swarm.clarifySingleHint")}
                    </span>
                  </div>
                  <div className={styles.optionsGrid}>
                    {q.options.map((opt) => {
                      const cur = answers[q.id];
                      const selected = Array.isArray(cur) ? cur.includes(opt) : cur === opt;
                      return (
                        <button
                          key={opt}
                          type="button"
                          className={`${styles.optionBtn} ${selected ? styles.selected : ""}`}
                          onClick={() => {
                            if (q.multiSelect) {
                              const prev = Array.isArray(cur) ? cur : [];
                              setAnswers({ ...answers, [q.id]: prev.includes(opt) ? prev.filter((x) => x !== opt) : [...prev, opt] });
                            } else {
                              setAnswers({ ...answers, [q.id]: opt });
                            }
                          }}
                        >
                          {selected && <Check />}
                          <span>{opt}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
              <input
                className={styles.noteInput}
                value={clarifyNote}
                onChange={(e) => setClarifyNote(e.target.value)}
                placeholder={t("swarm.clarifyNotePlaceholder")}
              />
              <div className={styles.cardFooter}>
                <span />
                <Button
                  variant="primary"
                  disabled={submitting || thread.running}
                  onClick={async () => {
                    setSubmitting(true);
                    try {
                      const payload: Record<string, unknown> = { ...answers };
                      if (clarifyNote.trim()) payload.note = clarifyNote.trim();
                      await onAnswerQuestions(payload);
                      setAnswers({});
                      setClarifyNote("");
                    } finally {
                      setSubmitting(false);
                    }
                  }}
                >
                  <Check size={15} />
                  {t("swarm.submitAnswers")}
                </Button>
              </div>
            </section>
          )}

          {isPlanReady && task.plan && (
            <section className={styles.interactiveCard}>
              <div className={styles.cardHeader}>
                <Workflow />
                <span>{t("swarm.planCardTitle")}</span>
              </div>
              <div>
                <MarkdownContent>{task.plan.summary}</MarkdownContent>
              </div>
              <ol className={styles.planSteps}>
                {task.plan.steps.map((stepText, idx) => (
                  <li key={idx} className={styles.planStepRow}>
                    <span className={styles.planStepIndex}>{idx + 1}</span>
                    <span>{stepText}</span>
                  </li>
                ))}
              </ol>
              <div className={styles.cardFooter}>
                <span className={styles.reviseHint}>{t("swarm.reviseHint")}</span>
                <Button
                  variant="primary"
                  disabled={submitting || thread.running}
                  onClick={async () => {
                    setSubmitting(true);
                    try { await onConfirmPlan(); }
                    finally { setSubmitting(false); }
                  }}
                >
                  <Play size={14} />
                  {t("swarm.confirmAndStart")}
                </Button>
              </div>
            </section>
          )}
        </div>
      </div>

      <div ref={composerRef} className={styles.composerDock}>
        <TaskComposer
          sessionId={coordinator?.conversationId ?? undefined}
          busy={thread.running}
          models={models}
          selectedModelId={task.coordinatorModelId || effectiveModelId}
          reasoningEffort={task.reasoningEffort || reasoningEffort}
          onModelChange={setSelectedModelId}
          onSubmit={async (content) => {
            await onSteerCoordinator(content);
            return true;
          }}
          onStop={onStopTask}
        />
      </div>
    </div>
  );
}
