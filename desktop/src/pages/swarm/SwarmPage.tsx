import { useEffect, useState } from "react";
import { isIntakeTaskStatus, type SwarmAgentTelemetry } from "@ohmycode/protocol";
import { Plus, Search, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useFeedback } from "../../features/feedback";
import { AppShell } from "../../shared/layout/app-shell";
import { ConfirmDialog } from "../../shared/ui/confirm-dialog";
import { IconButton } from "../../shared/ui/icon-button";
import { NavigationRail } from "../../widgets/navigation-rail";
import { SwarmCanvas, type EdgePulseState } from "./SwarmCanvas";
import { SwarmIntakeView } from "./SwarmIntakeView";
import styles from "./SwarmPage.module.css";

type SwarmTask = Awaited<ReturnType<typeof window.ohmycode.swarm.get>>;

export function SwarmPage() {
  const { t } = useTranslation();
  const { toast } = useFeedback();
  const [tasks, setTasks] = useState<SwarmTask[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(() => sessionStorage.getItem("ohmycode.activeSwarmTaskId"));
  const [activeTask, setActiveTask] = useState<SwarmTask | null>(null);
  const [workspacePath, setWorkspacePath] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [models, setModels] = useState<ModelConfiguration[]>([]);
  const [skills, setSkills] = useState<{ id: string; name: string }[]>([]);
  const [mcps, setMcps] = useState<{ id: string; name: string }[]>([]);
  const [telemetryMap, setTelemetryMap] = useState<Record<string, SwarmAgentTelemetry>>({});
  const [pulses, setPulses] = useState<Record<string, EdgePulseState>>({});
  const [pendingDelete, setPendingDelete] = useState<SwarmTask | null>(null);

  useEffect(() => {
    void window.ohmycode.swarm.list().then(setTasks);
    void window.ohmycode.settings.listModels().then(setModels);
    void window.ohmycode.capabilities.listSkills().then((list) =>
      setSkills(list.filter((s) => s.enabled).map((s) => ({ id: s.id, name: s.name }))),
    );
    void window.ohmycode.capabilities.listMcp().then((list) =>
      setMcps(list.filter((m) => m.enabled).map((m) => ({ id: m.id, name: m.name }))),
    );
  }, []);

  useEffect(() => {
    if (!selectedId) return;
    let cancelled = false;
    void window.ohmycode.swarm.get(selectedId)
      .then((loaded) => { if (!cancelled) setActiveTask(loaded); })
      .catch(() => {
        if (!cancelled) {
          sessionStorage.removeItem("ohmycode.activeSwarmTaskId");
          setSelectedId(null);
          setActiveTask(null);
        }
      });
    const off = window.ohmycode.swarm.subscribe(selectedId, (event) => {
      if (event.type === "task.updated" && event.task.id === selectedId) {
        setActiveTask(event.task);
        setTasks((prev) => prev.map((item) => (item.id === event.task.id ? event.task : item)));
      } else if (event.type === "agent.updated" && event.agent.taskId === selectedId) {
        setActiveTask((prev) => {
          if (!prev) return prev;
          const exists = prev.agents.some((a) => a.id === event.agent.id);
          const agents = exists
            ? prev.agents.map((a) => (a.id === event.agent.id ? event.agent : a))
            : [...prev.agents, event.agent];
          return { ...prev, agents };
        });
      } else if (event.type === "agent.telemetry" && event.taskId === selectedId) {
        setTelemetryMap((prev) => ({ ...prev, [event.agentId]: event.telemetry }));
      } else if (event.type === "edge.pulse" && event.taskId === selectedId) {
        const [parentId, childId] = event.direction === "dispatch"
          ? [event.fromAgentId, event.toAgentId]
          : [event.toAgentId, event.fromAgentId];
        setPulses((prev) => ({
          ...prev,
          [`${parentId}:${childId}`]: { ...event, at: Date.now() },
        }));
      }
    });
    return () => {
      cancelled = true;
      off();
    };
  }, [selectedId]);

  const selectTask = (id: string | null) => {
    if (id) sessionStorage.setItem("ohmycode.activeSwarmTaskId", id);
    else sessionStorage.removeItem("ohmycode.activeSwarmTaskId");
    setTelemetryMap({});
    setPulses({});
    setSelectedId(id);
    if (!id) setActiveTask(null);
  };

  const filteredTasks = searchQuery.trim()
    ? tasks.filter((item) => item.title.toLowerCase().includes(searchQuery.trim().toLowerCase()))
    : tasks;

  const showCanvas = Boolean(activeTask && !isIntakeTaskStatus(activeTask.status));

  const sidebar = (
    <aside className={styles.sidebar}>
      <div className={styles.stickyTop}>
        <h2>{t("swarm.title")}</h2>
        <button type="button" className={styles.createBtn} onClick={() => selectTask(null)}>
          <Plus />
          <span>{t("swarm.newCollaboration")}</span>
        </button>
        <div className={styles.searchBox}>
          <Search />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t("swarm.searchPlaceholder")}
          />
          {searchQuery && (
            <IconButton size="compact" aria-label={t("common.close")} onClick={() => setSearchQuery("")}>
              <X size={12} />
            </IconButton>
          )}
        </div>
      </div>

      {filteredTasks.length === 0 ? (
        <p className={styles.emptyTasks}>{t("swarm.emptyTasks")}</p>
      ) : (
        <div className={styles.taskList}>
          {filteredTasks.map((item) => {
            const folder = item.workspacePath.split(/[\\/]/).filter(Boolean).at(-1) ?? item.workspacePath;
            return (
              <div key={item.id} className={`${styles.taskRow} ${selectedId === item.id ? styles.active : ""}`}>
                <button type="button" className={styles.taskSelect} onClick={() => selectTask(item.id)}>
                  <span className={`${styles.dot} ${styles[item.status] ?? ""}`} />
                  <span className={styles.taskCopy}>
                    <span className={styles.taskTitle}>{item.title}</span>
                    <span className={styles.taskMeta}>{folder} · {t(`swarm.status_${item.status}`)}</span>
                  </span>
                </button>
                <span className={styles.deleteBtn}>
                  <IconButton
                    size="compact"
                    tone="danger"
                    aria-label={t("swarm.deleteTitle")}
                    onClick={() => setPendingDelete(item)}
                  >
                    <Trash2 size={13} />
                  </IconButton>
                </span>
              </div>
            );
          })}
        </div>
      )}
    </aside>
  );

  return (
    <AppShell navigation={<NavigationRail />} sidebar={sidebar}>
      <main className={styles.main}>
        {showCanvas && activeTask ? (
          <SwarmCanvas
            task={activeTask}
            telemetryMap={telemetryMap}
            pulses={pulses}
            onStopTask={async () => {
              const updated = await window.ohmycode.swarm.stop(activeTask.id);
              setActiveTask(updated);
            }}
            onRollbackTask={async () => {
              await window.ohmycode.swarm.rollback(activeTask.id);
              toast({ type: "success", message: t("swarm.rollbackSuccess") });
            }}
            onMergeAgent={async (agentId) => {
              const res = await window.ohmycode.swarm.merge(activeTask.id, agentId);
              if (res.merged) {
                toast({ type: "success", message: t("swarm.mergeSuccess") });
              } else {
                toast({ type: "error", message: t("swarm.mergeConflict", { files: (res.conflicts ?? []).join(", ") }) });
              }
            }}
            onSteerCoordinator={async (msg) => {
              await window.ohmycode.swarm.steer(activeTask.id, msg);
            }}
            onSendWorkerMessage={async (agentId, msg) => {
              const res = await window.ohmycode.swarm.sendWorkerMessage(activeTask.id, agentId, msg);
              if (!res.sent) {
                toast({ type: "error", message: t("swarm.workerAlreadyFinished") });
                throw new Error(res.code);
              }
            }}
            onStopAgent={async (agentId) => {
              await window.ohmycode.swarm.stopAgent(activeTask.id, agentId);
            }}
            onResolveDecision={async (resolution) => {
              const updated = await window.ohmycode.swarm.resolveDecision(activeTask.id, resolution);
              setActiveTask(updated);
            }}
          />
        ) : (
          <SwarmIntakeView
            task={activeTask}
            workspacePath={activeTask?.workspacePath ?? workspacePath}
            models={models}
            skills={skills}
            mcps={mcps}
            onSelectWorkspace={async () => {
              const dir = await window.ohmycode.swarm.selectWorkspace();
              if (dir) setWorkspacePath(dir);
              return dir;
            }}
            onCreateTask={async (input) => {
              const created = await window.ohmycode.swarm.create(input);
              setTasks((prev) => [created, ...prev]);
              selectTask(created.id);
              setActiveTask(created);
            }}
            onAnswerQuestions={async (answers) => {
              if (!activeTask) return;
              const updated = await window.ohmycode.swarm.answer(activeTask.id, answers);
              setActiveTask(updated);
            }}
            onSteerCoordinator={async (msg) => {
              if (!activeTask) return;
              await window.ohmycode.swarm.steer(activeTask.id, msg);
            }}
            onConfirmPlan={async () => {
              if (!activeTask) return;
              const updated = await window.ohmycode.swarm.confirm(activeTask.id);
              setActiveTask(updated);
            }}
            onStopTask={async () => {
              if (!activeTask) return;
              const updated = await window.ohmycode.swarm.stop(activeTask.id);
              setActiveTask(updated);
            }}
          />
        )}
      </main>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={t("swarm.deleteTitle")}
        description={t("swarm.deleteDescription", { title: pendingDelete?.title ?? "" })}
        confirmLabel={t("common.delete")}
        onCancel={() => setPendingDelete(null)}
        onConfirm={async () => {
          if (!pendingDelete) return;
          const id = pendingDelete.id;
          await window.ohmycode.swarm.delete(id);
          setTasks((prev) => prev.filter((item) => item.id !== id));
          if (selectedId === id) selectTask(null);
          setPendingDelete(null);
        }}
      />
    </AppShell>
  );
}
