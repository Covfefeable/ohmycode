import { useEffect, useMemo, useState } from "react";
import {
  Background,
  BackgroundVariant,
  EdgeLabelRenderer,
  getBezierPath,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import dagre from "@dagrejs/dagre";
import {
  Activity,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Cpu,
  FileDiff,
  Globe,
  LoaderCircle,
  Maximize2,
  RotateCcw,
  ShieldQuestion,
  Square,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../shared/ui/button";
import { ConfirmDialog } from "../../shared/ui/confirm-dialog";
import { IconButton } from "../../shared/ui/icon-button";
import { Tooltip } from "../../shared/ui/tooltip";
import { SwarmInspector } from "./SwarmInspector";
import styles from "./SwarmCanvas.module.css";

type SwarmTask = Awaited<ReturnType<typeof window.ohmycode.swarm.get>>;
type SwarmAgent = SwarmTask["agents"][number];
type SwarmEvent = NonNullable<SwarmTask["events"]>[number];

export type AgentTelemetryState = {
  activeTool?: string | null;
  activeTarget?: string | null;
  reasoningSnippet?: string;
  recentTools?: string[];
  usedTokens?: number;
  startedAt?: string;
};

export type EdgePulseState = {
  fromAgentId: string;
  toAgentId: string;
  direction: "dispatch" | "return";
  label?: string;
  at: number;
};

type AgentNodeData = {
  agent: SwarmAgent;
  telemetry?: AgentTelemetryState;
  workerProgress?: { done: number; total: number };
  now: number;
};

type FlowEdgeData = {
  running: boolean;
  completed: boolean;
  pulse?: EdgePulseState;
};

function formatDuration(startIso: string, endIso: string | null, now: number): string {
  const start = Date.parse(startIso);
  const end = endIso ? Date.parse(endIso) : now;
  const sec = Math.max(0, Math.floor((end - start) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${min}m ${String(rem).padStart(2, "0")}s`;
}

function SwarmAgentNode({ data, selected }: NodeProps<Node<AgentNodeData>>) {
  const { t } = useTranslation();
  const { agent, telemetry, workerProgress, now } = data;
  const elapsed = formatDuration(telemetry?.startedAt ?? agent.createdAt, agent.completedAt, now);
  const statusLabel = agent.isCoordinator && agent.status === "waiting" && workerProgress && workerProgress.total > 0
    ? t("swarm.waitingWorkers", workerProgress)
    : t(`swarm.agent_${agent.status}`);

  return (
    <div
      className={[
        styles.nodeCard,
        agent.isCoordinator ? styles.coordinator : "",
        styles[agent.status] ?? "",
        selected ? styles.selected : "",
      ].filter(Boolean).join(" ")}
    >
      {!agent.isCoordinator && <Handle type="target" position={Position.Top} className={styles.handleDot} />}

      <div className={styles.nodeHeader}>
        <div className={styles.nodeIdentity}>
          <span className={`${styles.statusDot} ${styles[agent.status] ?? ""}`} />
          <span className={styles.roleName}>{agent.role}</span>
          {agent.isCoordinator && <span className={styles.coordTag}>{t("swarm.coordinatorBadge")}</span>}
        </div>
        <span className={`${styles.statusChip} ${styles[agent.status] ?? ""}`}>
          {agent.status === "completed" && <Check size={11} />}
          {statusLabel}
        </span>
      </div>

      {telemetry?.activeTool ? (
        <div className={styles.liveToolBar}>
          <LoaderCircle className={styles.liveToolSpinner} />
          <span className={styles.liveToolName}>{telemetry.activeTool}</span>
          {telemetry.activeTarget && <span className={styles.liveToolTarget}>{telemetry.activeTarget}</span>}
        </div>
      ) : telemetry?.reasoningSnippet && (agent.status === "running" || agent.status === "waiting") ? (
        <p className={styles.thinkingStream}>{telemetry.reasoningSnippet}</p>
      ) : (
        <p className={styles.thinkingLine}>{agent.summary || agent.prompt}</p>
      )}

      {(telemetry?.recentTools?.length ?? 0) > 0 && (
        <div className={styles.toolTrail}>
          {telemetry!.recentTools!.slice(-3).map((tool, idx) => (
            <span key={`${tool}-${idx}`} className={styles.trailPill}>{tool}</span>
          ))}
        </div>
      )}

      <div className={styles.nodeFooter}>
        <div className={styles.footerBadges}>
          {agent.needsBrowser && (
            <span className={styles.metaBadge}>
              <Globe size={11} />
              {t("swarm.browserBadge")}
            </span>
          )}
          {agent.changedFiles.length > 0 && (
            <span className={`${styles.metaBadge} ${agent.merged ? styles.merged : ""}`}>
              <FileDiff size={11} />
              {agent.merged ? t("swarm.mergedBadge") : t("swarm.filesChanged", { count: agent.changedFiles.length })}
            </span>
          )}
          {Boolean(telemetry?.usedTokens) && (
            <span className={styles.metaBadge}>{Math.round((telemetry!.usedTokens ?? 0) / 100) / 10}k</span>
          )}
        </div>
        <span className={styles.timerText}>{elapsed}</span>
      </div>

      <Handle type="source" position={Position.Bottom} className={styles.handleDot} />
    </div>
  );
}

function SwarmFlowEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
}: EdgeProps<Edge<FlowEdgeData>>) {
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });
  const isReturn = data?.pulse?.direction === "return";
  const showComet = Boolean(data?.running || data?.pulse);

  return (
    <>
      <path
        id={id}
        d={edgePath}
        className={[
          styles.edgePath,
          data?.running ? styles.active : "",
          data?.completed ? styles.completed : "",
        ].filter(Boolean).join(" ")}
      />
      {showComet && (
        <circle r="3.5" fill={isReturn ? "var(--color-operation)" : "var(--color-accent)"}>
          <animateMotion
            dur={isReturn ? "1.1s" : "1.5s"}
            repeatCount="indefinite"
            keyPoints={isReturn ? "1;0" : "0;1"}
            keyTimes="0;1"
            calcMode="linear"
            path={edgePath}
          />
        </circle>
      )}
      {data?.pulse?.label && (
        <EdgeLabelRenderer>
          <div
            className={styles.edgeLabel}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          >
            {data.pulse.label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

const NODE_TYPES = { swarmAgent: SwarmAgentNode };
const EDGE_TYPES = { swarmEdge: SwarmFlowEdge };

function buildGraph(
  agents: SwarmAgent[],
  telemetryMap: Record<string, AgentTelemetryState>,
  pulses: Record<string, EdgePulseState>,
  now: number,
): { nodes: Node<AgentNodeData>[]; edges: Edge<FlowEdgeData>[] } {
  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({ rankdir: "TB", nodesep: 44, ranksep: 86 });

  const workers = agents.filter((a) => !a.isCoordinator);
  const doneWorkers = workers.filter((a) => a.status === "completed").length;

  for (const agent of agents) {
    g.setNode(agent.id, { width: agent.isCoordinator ? 296 : 272, height: 146 });
  }

  const edges: Edge<FlowEdgeData>[] = [];
  for (const agent of agents) {
    if (!agent.parentAgentId) continue;
    g.setEdge(agent.parentAgentId, agent.id);
    const pulseKey = `${agent.parentAgentId}:${agent.id}`;
    const pulse = pulses[pulseKey] && now - pulses[pulseKey].at < 6000 ? pulses[pulseKey] : undefined;
    edges.push({
      id: `${agent.parentAgentId}->${agent.id}`,
      source: agent.parentAgentId,
      target: agent.id,
      type: "swarmEdge",
      data: {
        running: agent.status === "running",
        completed: agent.status === "completed",
        pulse,
      },
    });
  }

  dagre.layout(g);

  const nodes: Node<AgentNodeData>[] = agents.map((agent) => {
    const pos = g.node(agent.id);
    const halfW = agent.isCoordinator ? 148 : 136;
    return {
      id: agent.id,
      type: "swarmAgent",
      position: { x: (pos?.x ?? 0) - halfW, y: (pos?.y ?? 0) - 73 },
      data: {
        agent,
        telemetry: telemetryMap[agent.id],
        workerProgress: agent.isCoordinator ? { done: doneWorkers, total: workers.length } : undefined,
        now,
      },
      draggable: false,
      connectable: false,
    };
  });

  return { nodes, edges };
}

function formatEventText(ev: SwarmEvent, t: ReturnType<typeof useTranslation>["t"]): string {
  const role = String(ev.payload?.role ?? "");
  switch (ev.eventType) {
    case "task.created": return t("swarm.eventCreated");
    case "clarification.asked": return t("swarm.eventAsked");
    case "clarification.answered": return t("swarm.eventAnswered");
    case "plan.proposed": return t("swarm.eventPlanProposed");
    case "task.started": return t("swarm.eventStarted");
    case "agent.spawned": return t("swarm.eventSpawned", { role });
    case "agent.updated": {
      if (ev.payload?.merged) return t("swarm.eventAgentMerged", { role });
      if (ev.payload?.status === "completed") return t("swarm.eventAgentDone", { role });
      if (ev.payload?.status === "failed") return t("swarm.eventAgentFailed", { role });
      return `${role} · ${String(ev.payload?.status ?? "")}`;
    }
    case "task.completed": return t("swarm.eventCompleted");
    case "task.cancelled": return t("swarm.eventCancelled");
    default: return ev.eventType;
  }
}

type InnerProps = {
  task: SwarmTask;
  telemetryMap: Record<string, AgentTelemetryState>;
  pulses: Record<string, EdgePulseState>;
  onStopTask(): Promise<void>;
  onRollbackTask(): Promise<void>;
  onMergeAgent(agentId: string): Promise<void>;
  onSteerCoordinator(message: string): Promise<void>;
  onSendWorkerMessage(agentId: string, message: string): Promise<void>;
  onStopAgent(agentId: string): Promise<void>;
  onResolveDecision(resolution: Record<string, unknown>): Promise<void>;
};

function SwarmCanvasInner({
  task,
  telemetryMap,
  pulses,
  onStopTask,
  onRollbackTask,
  onMergeAgent,
  onSteerCoordinator,
  onSendWorkerMessage,
  onStopAgent,
  onResolveDecision,
}: InnerProps) {
  const { t } = useTranslation();
  const reactFlow = useReactFlow();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [feedCollapsed, setFeedCollapsed] = useState(false);
  const [steerText, setSteerText] = useState("");
  const [confirmRollback, setConfirmRollback] = useState(false);
  const [rollingBack, setRollingBack] = useState(false);
  const [decisionChoice, setDecisionChoice] = useState("");
  const [decisionNote, setDecisionNote] = useState("");

  const hasActive = task.status === "running" || task.agents.some((a) => a.status === "running");

  useEffect(() => {
    if (!hasActive) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasActive]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void reactFlow.fitView({ padding: 0.24, duration: 280 });
    }, 60);
    return () => window.clearTimeout(id);
  }, [task.agents.length, reactFlow]);

  const { nodes, edges } = useMemo(
    () => buildGraph(task.agents, telemetryMap, pulses, now),
    [task.agents, telemetryMap, pulses, now],
  );

  const selectedAgent = task.agents.find((a) => a.id === selectedId) ?? null;
  const runningCount = task.agents.filter((a) => a.status === "running").length;
  const totalFiles = task.agents.reduce((sum, a) => sum + a.changedFiles.length, 0);
  const totalTokens = Object.values(telemetryMap).reduce((sum, item) => sum + (item.usedTokens ?? 0), 0);
  const taskEndIso = ["completed", "failed", "cancelled"].includes(task.status) ? task.updatedAt : null;
  const totalElapsed = formatDuration(task.createdAt, taskEndIso, now);

  const feedEvents = (task.events ?? []).filter(
    (ev) => !(ev.eventType === "agent.updated" && (ev.payload?.status === "running" || ev.payload?.status === "waiting" || ev.payload?.status === "idle")),
  ).slice(-18).reverse();

  const submitSteer = async () => {
    const text = steerText.trim();
    if (!text) return;
    setSteerText("");
    await onSteerCoordinator(text);
  };

  return (
    <div className={styles.workspaceSplit}>
      <div className={styles.canvasStage}>
        <div className={styles.hudBar}>
          <div className={styles.hudPill}>
            <div className={styles.hudTitle}>
              <span className={`${styles.statusDot} ${styles[task.status === "running" ? "running" : task.status === "waiting_user" ? "waiting" : task.status === "completed" ? "completed" : "failed"]}`} />
              <span>{task.title}</span>
            </div>
            <span className={styles.hudDivider} />
            <span className={styles.hudMetric}>
              <Clock />
              {totalElapsed}
            </span>
            <span className={styles.hudMetric}>
              <Activity />
              {t("swarm.hudRunning", { running: runningCount, total: task.agents.length })}
            </span>
            {totalFiles > 0 && (
              <span className={styles.hudMetric}>
                <FileDiff />
                {t("swarm.hudFiles", { count: totalFiles })}
              </span>
            )}
            {totalTokens > 0 && (
              <span className={styles.hudMetric}>
                <Cpu />
                {t("swarm.hudTokens", { count: totalTokens.toLocaleString() })}
              </span>
            )}
          </div>

          <div className={styles.hudActions}>
            <Tooltip content={t("swarm.fitCanvas")}>
              <IconButton aria-label={t("swarm.fitCanvas")} onClick={() => void reactFlow.fitView({ padding: 0.24, duration: 260 })}>
                <Maximize2 size={14} />
              </IconButton>
            </Tooltip>
            {task.baseTree && (
              <Button variant="secondary" onClick={() => setConfirmRollback(true)}>
                <RotateCcw size={13} />
                {t("swarm.rollbackWorkspace")}
              </Button>
            )}
            {(task.status === "running" || task.status === "waiting_user") && (
              <Button variant="danger" onClick={() => void onStopTask()}>
                <Square size={13} />
                {t("swarm.stopTask")}
              </Button>
            )}
          </div>
        </div>

        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable
          fitView
          fitViewOptions={{ padding: 0.24 }}
          proOptions={{ hideAttribution: true }}
          onNodeClick={(_ev, node) => setSelectedId(node.id)}
          onPaneClick={() => setSelectedId(null)}
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} color="var(--color-border-strong)" />
        </ReactFlow>

        {task.status === "waiting_user" && task.pendingDecision && (
          <section className={styles.decisionOverlay} aria-live="polite">
            <div className={styles.decisionHeader}>
              <ShieldQuestion />
              <span>{task.pendingDecision.title || t("swarm.decisionCardTitle")}</span>
            </div>
            {task.pendingDecision.description && <p className={styles.decisionDesc}>{task.pendingDecision.description}</p>}
            <div className={styles.decisionOptions}>
              {task.pendingDecision.options.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  className={`${styles.decisionOptBtn} ${decisionChoice === opt ? styles.selected : ""}`}
                  onClick={() => setDecisionChoice(opt)}
                >
                  {opt}
                </button>
              ))}
            </div>
            <input
              className={styles.steeringInput}
              value={decisionNote}
              onChange={(e) => setDecisionNote(e.target.value)}
              placeholder={t("swarm.decisionNotePlaceholder")}
            />
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <Button
                variant="primary"
                disabled={!decisionChoice && !decisionNote.trim()}
                onClick={async () => {
                  await onResolveDecision({ choice: decisionChoice, note: decisionNote.trim() });
                  setDecisionChoice("");
                  setDecisionNote("");
                }}
              >
                <Check size={14} />
                {t("swarm.confirmDecision")}
              </Button>
            </div>
          </section>
        )}

        {feedEvents.length > 0 && (
          <div className={styles.eventFeed}>
            <button type="button" className={styles.feedHeader} onClick={() => setFeedCollapsed((v) => !v)}>
              <span>{t("swarm.eventFeedTitle")} ({feedEvents.length})</span>
              {feedCollapsed ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>
            {!feedCollapsed && (
              <div className={styles.feedList}>
                {feedEvents.map((ev) => (
                  <button
                    key={ev.id}
                    type="button"
                    className={styles.feedItem}
                    onClick={() => {
                      if (!ev.agentId) return;
                      setSelectedId(ev.agentId);
                      const targetNode = nodes.find((n) => n.id === ev.agentId);
                      if (targetNode) {
                        void reactFlow.setCenter(targetNode.position.x + 136, targetNode.position.y + 73, { zoom: 1, duration: 280 });
                      }
                    }}
                  >
                    <span className={styles.feedTime}>
                      {new Date(ev.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                    </span>
                    <span className={styles.feedText}>{formatEventText(ev, t)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className={styles.steeringDock}>
          <input
            className={styles.steeringInput}
            value={steerText}
            onChange={(e) => setSteerText(e.target.value)}
            placeholder={t("swarm.steerPlaceholder")}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void submitSteer();
              }
            }}
          />
          <button
            type="button"
            className={styles.sendBtn}
            aria-label={t("swarm.send")}
            disabled={!steerText.trim()}
            onClick={() => void submitSteer()}
          >
            <ArrowUp size={15} />
          </button>
        </div>
      </div>

      {selectedAgent && (
        <SwarmInspector
          key={selectedAgent.id}
          taskId={task.id}
          agent={selectedAgent}
          onClose={() => setSelectedId(null)}
          onMerge={onMergeAgent}
          onSendMessage={onSendWorkerMessage}
          onStopAgent={onStopAgent}
        />
      )}

      <ConfirmDialog
        open={confirmRollback}
        title={t("swarm.rollbackConfirmTitle")}
        description={t("swarm.rollbackConfirmDesc")}
        confirmLabel={t("swarm.rollbackWorkspace")}
        busy={rollingBack}
        onCancel={() => setConfirmRollback(false)}
        onConfirm={async () => {
          setRollingBack(true);
          try {
            await onRollbackTask();
            setConfirmRollback(false);
          } finally {
            setRollingBack(false);
          }
        }}
      />
    </div>
  );
}

export function SwarmCanvas(props: InnerProps) {
  return (
    <ReactFlowProvider>
      <SwarmCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
