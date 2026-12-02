import { useEffect, useState } from "react";
import { Plus, RotateCcw, Square, Trash2 } from "lucide-react";
import { AppShell } from "../../shared/layout/app-shell";
import { NavigationRail } from "../../widgets/navigation-rail";
import { Button } from "../../shared/ui/button";
import { IconButton } from "../../shared/ui/icon-button";
import { SwarmCanvas, type SwarmCanvasAgent } from "./SwarmCanvas";
import { SwarmWizard, type SwarmCapabilityOption, type SwarmWizardStep } from "./SwarmWizard";
import styles from "./SwarmPage.module.css";

type SwarmTask = Awaited<ReturnType<typeof window.ohmycode.swarm.get>>;

export function SwarmPage() {
  const [tasks, setTasks] = useState<SwarmTask[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeTask, setActiveTask] = useState<SwarmTask | null>(null);
  const [workspacePath, setWorkspacePath] = useState("");
  const [models, setModels] = useState<SwarmCapabilityOption[]>([]);
  const [skills, setSkills] = useState<SwarmCapabilityOption[]>([]);
  const [mcps, setMcps] = useState<SwarmCapabilityOption[]>([]);
  const [activeTools, setActiveTools] = useState<Record<string, string>>({});

  useEffect(() => {
    void window.ohmycode.swarm.list().then(setTasks);
    void window.ohmycode.settings.listModels().then((list) => setModels(list.map((m) => ({ id: m.id, name: m.name }))));
    void window.ohmycode.capabilities.listSkills().then((list) => setSkills(list.map((s) => ({ id: s.id, name: s.name }))));
    void window.ohmycode.capabilities.listMcp().then((list) => setMcps(list.map((m) => ({ id: m.id, name: m.name }))));
  }, []);

  useEffect(() => {
    if (!selectedId) return;
    void window.ohmycode.swarm.get(selectedId).then(setActiveTask);
    void window.ohmycode.swarm.subscribe(selectedId);
    return window.ohmycode.swarm.onEvent((event) => {
      if (event.type === "task.updated" && event.task.id === selectedId) {
        setActiveTask(event.task);
        setTasks((prev) => prev.map((t) => (t.id === event.task.id ? event.task : t)));
      } else if (event.type === "agent.updated" && event.agent.taskId === selectedId) {
        setActiveTask((prev) => {
          if (!prev) return prev;
          const exists = prev.agents.some((a) => a.id === event.agent.id);
          const agents = exists ? prev.agents.map((a) => (a.id === event.agent.id ? event.agent : a)) : [...prev.agents, event.agent];
          return { ...prev, agents };
        });
      } else if (event.type === "agent.activity" && event.taskId === selectedId && event.tool) {
        setActiveTools((prev) => ({ ...prev, [event.agentId]: event.tool! }));
      }
    });
  }, [selectedId]);

  const wizardStep: SwarmWizardStep = !activeTask
    ? "configure"
    : activeTask.status === "ready_to_run"
      ? "confirm"
      : "clarify";

  const showCanvas = activeTask && !["clarifying", "ready_to_run"].includes(activeTask.status);

  const canvasAgents: SwarmCanvasAgent[] = (activeTask?.agents ?? []).map((agent) => ({
    ...agent,
    activeTool: activeTools[agent.id],
  }));

  const sidebar = (
    <div className={styles.sidebar}>
      <Button variant="primary" onClick={() => { setSelectedId(null); setActiveTask(null); }}>
        <Plus size={14} />
        新建协作
      </Button>
      <div className={styles.taskList}>
        {tasks.map((task) => (
          <div
            key={task.id}
            role="button"
            tabIndex={0}
            className={`${styles.taskItem} ${selectedId === task.id ? styles.active : ""}`}
            onClick={() => setSelectedId(task.id)}
            onKeyDown={(e) => { if (e.key === "Enter") setSelectedId(task.id); }}
          >
            <span className={styles.taskTitle}>{task.title}</span>
            <IconButton
              size="compact"
              aria-label="Delete"
              onClick={(e) => {
                e.stopPropagation();
                void window.ohmycode.swarm.delete(task.id).then(() => {
                  setTasks((prev) => prev.filter((t) => t.id !== task.id));
                  if (selectedId === task.id) setSelectedId(null);
                });
              }}
            >
              <Trash2 size={13} />
            </IconButton>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <AppShell navigation={<NavigationRail />} sidebar={sidebar}>
      <div className={styles.page}>
        <header className={styles.header}>
          <div>
            <h1>{activeTask ? activeTask.title : "Multi-Agent 协作"}</h1>
            {activeTask && <p className={styles.headerMeta}>{activeTask.workspacePath} · {activeTask.status}</p>}
          </div>
          {showCanvas && activeTask && (
            <div className={styles.headerActions}>
              {activeTask.status === "running" && (
                <Button variant="secondary" onClick={() => void window.ohmycode.swarm.stop(activeTask.id)}>
                  <Square size={13} />
                  停止
                </Button>
              )}
              {activeTask.baseTree && (
                <Button variant="secondary" onClick={() => void window.ohmycode.swarm.rollback(activeTask.id)}>
                  <RotateCcw size={13} />
                  回滚工作区
                </Button>
              )}
            </div>
          )}
        </header>

        <div className={styles.content}>
          {showCanvas ? (
            <SwarmCanvas
              agents={canvasAgents}
              onMergeAgent={(agentId) => {
                if (activeTask) void window.ohmycode.swarm.merge(activeTask.id, agentId);
              }}
            />
          ) : (
            <SwarmWizard
              step={wizardStep}
              workspacePath={activeTask?.workspacePath ?? workspacePath}
              models={models}
              skills={skills}
              mcps={mcps}
              questions={activeTask?.pendingQuestions}
              plan={activeTask?.plan}
              onSelectWorkspace={() => {
                void window.ohmycode.swarm.selectWorkspace().then((dir) => { if (dir) setWorkspacePath(dir); });
              }}
              onSubmitConfig={(config) => {
                void window.ohmycode.swarm.create({ ...config, workspacePath }).then((created) => {
                  setTasks((prev) => [created, ...prev]);
                  setSelectedId(created.id);
                  setActiveTask(created);
                });
              }}
              onSubmitAnswers={(answers, freeText) => {
                if (!activeTask) return;
                void window.ohmycode.swarm.answer(activeTask.id, { ...answers, note: freeText });
              }}
              onConfirmPlan={() => {
                if (!activeTask) return;
                void window.ohmycode.swarm.confirm(activeTask.id);
              }}
              onRevisePlan={(note) => {
                if (!activeTask) return;
                void window.ohmycode.swarm.answer(activeTask.id, { revise: note });
              }}
            />
          )}
        </div>
      </div>
    </AppShell>
  );
}
