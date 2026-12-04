import { useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  EdgeLabelRenderer,
  getBezierPath,
  Handle,
  NodeChangeset,
  Position,
  ReactFlow,
  ReactFlowProvider,
  ViewportPortal,
  useEdgesState,
  useNodesInitialized,
  useNodesState,
  useReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import dagre from "@dagrejs/dagre";
import { isTerminalTaskStatus, type SwarmAgentTelemetry } from "@ohmycode/protocol";
import {
  Activity,
  ArrowUp,
  Check,
  Clock,
  Cpu,
  FileDiff,
  Globe,
  Maximize2,
  ShieldQuestion,
  Square,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useFeedback } from "../../features/feedback";
import { Button } from "../../shared/ui/button";
import { ConfirmDialog } from "../../shared/ui/confirm-dialog";
import { IconButton } from "../../shared/ui/icon-button";
import { Tooltip } from "../../shared/ui/tooltip";
import { PopoverMenu } from "../../shared/ui/popover-menu";
import { SwarmInspector } from "./SwarmInspector";
import { activitySummaryKeys, groupActivitySteps } from "../../features/thread-view/activity-timeline/activity-groups";
import { toolResultFailed } from "../../features/thread-view/activity-timeline/tool-presentation";
import styles from "./SwarmCanvas.module.css";
import { alignCanvasNode, readCanvasLayout, saveCanvasLayout } from "./canvas-layout";

type SwarmTask = Awaited<ReturnType<typeof window.ohmycode.swarm.get>>;
type SwarmAgent = SwarmTask["agents"][number];
type SwarmEvent = NonNullable<SwarmTask["events"]>[number];

export type EdgePulseState = {
  fromAgentId: string;
  toAgentId: string;
  direction: "dispatch" | "return";
  label?: string;
  at: number;
};

type AgentNodeData = {
  agent: SwarmAgent;
  telemetry?: SwarmAgentTelemetry;
  workerProgress?: { done: number; total: number };
  entering: boolean;
};

type FlowEdgeData = {
  running: boolean;
  completed: boolean;
  pulse?: EdgePulseState;
};

const PULSE_TTL_MS = 6000;

function formatDuration(startIso: string, endIso: string | null, now: number): string {
  const start = Date.parse(startIso);
  const end = endIso ? Date.parse(endIso) : now;
  const sec = Math.max(0, Math.floor((end - start) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${min}m ${String(rem).padStart(2, "0")}s`;
}

function ElapsedTimer({
  startIso,
  endIso,
  active,
}: {
  startIso: string;
  endIso: string | null;
  active: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!active || endIso) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active, endIso]);

  return <>{formatDuration(startIso, endIso, now)}</>;
}

function SwarmAgentNode({ data, selected }: NodeProps<Node<AgentNodeData>>) {
  const { t } = useTranslation();
  const { agent, telemetry, workerProgress, entering } = data;
  const cardRef = useRef<HTMLDivElement>(null);
  const activityId = telemetry?.recentActivity?.at(-1)?.id;
  const previousActivity = useRef(activityId);
  useEffect(() => {
    if (previousActivity.current === activityId) return;
    previousActivity.current = activityId;
    if (!activityId || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const animation = cardRef.current?.animate([
      {},
      { offset: 0.3, borderColor: "var(--color-operation)", boxShadow: "0 0 0 2px color-mix(in srgb, var(--color-operation) 30%, transparent), 0 0 18px color-mix(in srgb, var(--color-operation) 40%, transparent), var(--shadow-popover)" },
      {},
    ], { duration: 650, easing: "ease-out", iterations: 1 });
    return () => animation?.cancel();
  }, [activityId]);
  const statusLabel = agent.isCoordinator && agent.status === "waiting" && workerProgress && workerProgress.total > 0
    ? t("swarm.waitingWorkers", workerProgress)
    : t(`swarm.agent_${agent.status}`);
  const description = agent.status === "failed"
    ? agent.errorCode === "runtime_restarted" ? t("swarm.workerInterrupted") : agent.errorCode || t("swarm.workerFailed")
    : agent.summary || agent.prompt;
  const activity = groupActivitySteps((telemetry?.recentActivity ?? []).flatMap((item): AgentActivityStep[] => {
    if (item.kind === "agent_message") return [{ id: item.id, type: "message", content: item.content ?? "", status: item.status === "in_progress" ? "running" : "completed" }];
    if (item.kind === "tool" && item.tool) return [{ id: item.id, type: "tool", tool: item.tool, input: item.input, result: item.output, status: item.status === "in_progress" ? "running" : "completed" }];
    return [];
  })).slice(-2).map((entry) => ({
    id: entry.id,
    text: entry.type === "message" ? entry.content : [
      activitySummaryKeys(entry.steps).map((key) => t(key)).join(t("agent.groupSeparator")),
      entry.steps.some((step) => step.type === "tool" && toolResultFailed(step.result)) ? t("agent.toolFailed") : "",
    ].filter(Boolean).join(" · "),
  }));
  if (!activity.length) activity.push({ id: "description", text: description });

  return (
    <div
      ref={cardRef}
      className={[
        styles.nodeCard,
        entering ? styles.nodeEntering : "",
        agent.isCoordinator ? styles.coordinator : "",
        styles[agent.status] ?? "",
        selected ? styles.selected : "",
      ].filter(Boolean).join(" ")}
    >
      {!agent.isCoordinator && <Handle type="target" position={Position.Left} className={styles.handleDot} />}

      <div className={styles.nodeHeader}>
        <div className={styles.nodeIdentity}>
          <span className={`${styles.statusDot} ${styles[agent.status] ?? ""}`} />
          <Tooltip content={agent.role} className={styles.roleRoot} tooltipClassName={styles.nodeTooltip}><span className={styles.roleName}>{agent.role}</span></Tooltip>
          {agent.isCoordinator && <span className={styles.coordTag}>{t("swarm.coordinatorBadge")}</span>}
        </div>
        <span className={`${styles.statusChip} ${styles[agent.status] ?? ""}`}>
          {agent.status === "completed" && <Check size={11} />}
          {statusLabel}
        </span>
      </div>

      <div className={styles.nodeActivity}>
        {activity.map((entry) => {
          const preview = entry.text.replace(/\s+/g, " ").trim();
          return <Tooltip key={entry.id} content={preview.length > 160 ? `${preview.slice(0, 160)}…` : preview} className={styles.nodeDescription} tooltipClassName={styles.nodeTooltip}><p className={styles.activityLine}>{entry.text}</p></Tooltip>;
        })}
      </div>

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
          {telemetry && telemetry.usedTokens > 0 && (
            <span className={styles.metaBadge}>{Math.round(telemetry.usedTokens / 100) / 10}k</span>
          )}
        </div>
        <span className={styles.timerText}>
          <ElapsedTimer
            startIso={telemetry?.startedAt ?? agent.createdAt}
            endIso={agent.completedAt}
            active={agent.status === "running" || agent.status === "waiting"}
          />
        </span>
      </div>

      <Handle type="source" position={Position.Right} className={styles.handleDot} />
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
  const [hovered, setHovered] = useState(false);
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  return (
    <>
      <path d={edgePath} fill="none" stroke="transparent" strokeWidth={18} onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)} />
      <path
        id={id}
        d={edgePath}
        className={[
          styles.edgePath,
          data?.running ? styles.active : "",
          data?.completed ? styles.completed : "",
        ].filter(Boolean).join(" ")}
      />
      {hovered && data?.pulse?.label && (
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

type TopologyEntry = { id: string; parentAgentId: string | null; isCoordinator: boolean; batchId: string };

function computeDagrePositions(topologyKey: string): Map<string, { x: number; y: number }> {
  const map = new Map<string, { x: number; y: number }>();
  if (!topologyKey) return map;

  const entries: TopologyEntry[] = topologyKey.split("|").map((part) => {
    const [id, parentRaw, coordRaw, batchRaw] = part.split(":");
    return {
      id,
      parentAgentId: parentRaw || null,
      isCoordinator: coordRaw === "1",
      batchId: decodeURIComponent(batchRaw || ""),
    };
  });

  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({ rankdir: "LR", nodesep: 44, ranksep: 86 });

  for (const entry of entries) {
    g.setNode(entry.id, { width: entry.isCoordinator ? 296 : 272, height: 146 });
  }
  for (const entry of entries) {
    if (entry.parentAgentId) g.setEdge(entry.parentAgentId, entry.id);
  }
  dagre.layout(g);

  for (const entry of entries) {
    const pos = g.node(entry.id);
    const halfW = entry.isCoordinator ? 148 : 136;
    map.set(entry.id, { x: (pos?.x ?? 0) - halfW, y: (pos?.y ?? 0) - 73 });
  }
  const coordinator = entries.find((entry) => entry.isCoordinator);
  if (coordinator) {
    const origin = map.get(coordinator.id)!;
    const groups = new Map<string, TopologyEntry[]>();
    for (const entry of entries.filter((item) => !item.isCoordinator)) {
      const group = groups.get(entry.batchId) ?? [];
      group.push(entry);
      groups.set(entry.batchId, group);
    }
    let row = 0;
    for (const group of groups.values()) {
      row += 1;
      group.forEach((entry, index) => map.set(entry.id, {
        x: origin.x + row * 382,
        y: origin.y + (index - (group.length - 1) / 2) * 190,
      }));
    }
  }
  return map;
}

function workerProgressFor(agents: SwarmAgent[]): { done: number; total: number } {
  const workers = agents.filter((a) => !a.isCoordinator);
  return {
    done: workers.filter((a) => a.status === "completed").length,
    total: workers.length,
  };
}

function activePulseFor(pulses: Record<string, EdgePulseState>, key: string, nowMs: number): EdgePulseState | undefined {
  const pulse = pulses[key];
  return pulse && nowMs - pulse.at < PULSE_TTL_MS ? pulse : undefined;
}

function formatEventText(ev: SwarmEvent, t: ReturnType<typeof useTranslation>["t"]): string {
  const role = String(ev.payload?.role ?? "");
  switch (ev.eventType) {
    case "task.created": return t("swarm.eventCreated");
    case "clarification.asked": return t("swarm.eventAsked");
    case "clarification.answered": return t("swarm.eventAnswered");
    case "plan.proposed": return t("swarm.eventPlanProposed");
    case "task.started": return t("swarm.eventStarted");
    case "inbox.received": return ev.payload?.source === "user" ? t("swarm.eventSteered") : t("swarm.eventAgentDone", { role: role || "Worker" });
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
  telemetryMap: Record<string, SwarmAgentTelemetry>;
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
  const { toast } = useFeedback();
  const reactFlow = useReactFlow();
  const nodesInitialized = useNodesInitialized();

  const [nodes, setNodes, onNodesChange] = useNodesState<Node<AgentNodeData>>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge<FlowEdgeData>>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [steerText, setSteerText] = useState("");
  const [sendingSteer, setSendingSteer] = useState(false);
  const [confirmRollback, setConfirmRollback] = useState(false);
  const [rollingBack, setRollingBack] = useState(false);
  const [decisionChoice, setDecisionChoice] = useState("");
  const [decisionNote, setDecisionNote] = useState("");
  const [alignment, setAlignment] = useState<ReturnType<typeof alignCanvasNode> | null>(null);
  const savedPositions = useMemo(() => readCanvasLayout(task.id), [task.id]);

  const seenTaskIdRef = useRef<string>("");
  const seenAgentIdsRef = useRef<Set<string>>(new Set());
  const fittedTopologyRef = useRef<string>("");
  const latestDataRef = useRef({ agents: task.agents, telemetryMap, pulses });

  useEffect(() => {
    latestDataRef.current = { agents: task.agents, telemetryMap, pulses };
  });

  const topologyKey = task.agents
    .map((a) => `${a.id}:${a.parentAgentId ?? ""}:${a.isCoordinator ? 1 : 0}:${encodeURIComponent(a.spawnBatchId ?? "")}`)
    .join("|");

  const positions = useMemo(() => computeDagrePositions(topologyKey), [topologyKey]);

  // 1. Topology effect: runs dagre placement ONLY when agents are added, removed, or reparented.
  useEffect(() => {
    const { agents, telemetryMap: telMap, pulses: pulseMap } = latestDataRef.current;
    const isTaskSwitch = seenTaskIdRef.current !== task.id;
    if (isTaskSwitch) {
      seenTaskIdRef.current = task.id;
      seenAgentIdsRef.current = new Set(agents.map((a) => a.id));
    }

    const progress = workerProgressFor(agents);
    setNodes((prev) => {
      const prevById = new Map(prev.map((n) => [n.id, n]));
      return agents.map((agent) => {
        const existing = prevById.get(agent.id);
        const isNew = !isTaskSwitch && !seenAgentIdsRef.current.has(agent.id);
        seenAgentIdsRef.current.add(agent.id);
        return {
          ...(existing ?? {}),
          id: agent.id,
          type: "swarmAgent",
          position: !isTaskSwitch && existing ? existing.position : savedPositions[agent.id] ?? positions.get(agent.id) ?? { x: 0, y: 0 },
          data: {
            agent,
            telemetry: telMap[agent.id],
            workerProgress: agent.isCoordinator ? progress : undefined,
            entering: isNew,
          },
          draggable: true,
          zIndex: 1,
          connectable: false,
        };
      });
    });

    const nowMs = Date.now();
    setEdges(
      agents
        .filter((agent) => Boolean(agent.parentAgentId))
        .map((agent) => {
          const parentId = agent.parentAgentId!;
          return {
            id: `${parentId}->${agent.id}`,
            source: parentId,
            target: agent.id,
            type: "swarmEdge",
            data: {
              running: agent.status === "running",
              completed: agent.status === "completed",
              pulse: activePulseFor(pulseMap, `${parentId}:${agent.id}`, nowMs),
            },
          };
        }),
    );
  }, [task.id, topologyKey, positions, savedPositions, setNodes, setEdges]);

  // 2. Presentation effect: patches node data in place without discarding XYFlow measurements or layout.
  useEffect(() => {
    const byId = new Map(task.agents.map((a) => [a.id, a]));
    const progress = workerProgressFor(task.agents);
    setNodes((prev) =>
      prev.map((node) => {
        const agent = byId.get(node.id);
        if (!agent) return node;
        const telemetry = telemetryMap[node.id];
        const nextProgress = agent.isCoordinator ? progress : undefined;
        const prevProgress = node.data.workerProgress;
        if (
          node.data.agent === agent &&
          node.data.telemetry === telemetry &&
          prevProgress?.done === nextProgress?.done &&
          prevProgress?.total === nextProgress?.total
        ) {
          return node;
        }
        return {
          ...node,
          data: {
            ...node.data,
            agent,
            telemetry,
            workerProgress: nextProgress,
          },
        };
      }),
    );
  }, [task.agents, telemetryMap, setNodes]);

  // 3. Edge state & pulse TTL effect: updates edge status and clears expired pulses cleanly.
  useEffect(() => {
    const byId = new Map(task.agents.map((a) => [a.id, a]));
    const syncEdges = () => {
      const nowMs = Date.now();
      setEdges((prev) =>
        prev.map((edge) => {
          const child = byId.get(edge.target);
          if (!child) return edge;
          const pulse = activePulseFor(pulses, `${edge.source}:${edge.target}`, nowMs);
          const running = child.status === "running";
          const completed = child.status === "completed";
          if (
            edge.data?.running === running &&
            edge.data?.completed === completed &&
            edge.data?.pulse === pulse
          ) {
            return edge;
          }
          return {
            ...edge,
            data: { running, completed, pulse },
          };
        }),
      );
    };

    syncEdges();

    const nowMs = Date.now();
    let earliestExpiry = Infinity;
    for (const pulse of Object.values(pulses)) {
      const remaining = PULSE_TTL_MS - (nowMs - pulse.at);
      if (remaining > 0 && remaining < earliestExpiry) earliestExpiry = remaining;
    }
    if (!Number.isFinite(earliestExpiry)) return;
    const timer = window.setTimeout(syncEdges, earliestExpiry + 25);
    return () => window.clearTimeout(timer);
  }, [task.agents, pulses, setEdges]);

  // 4. Viewport fit: fits only after XYFlow has measured all nodes for the current topology.
  useEffect(() => {
    const fitKey = `${task.id}:${topologyKey}`;
    if (!nodesInitialized || nodes.length === 0 || fittedTopologyRef.current === fitKey) return;
    const animate = fittedTopologyRef.current.startsWith(`${task.id}:`);
    fittedTopologyRef.current = fitKey;
    void reactFlow.fitView({ padding: 0.35, minZoom: 0.15, maxZoom: 0.85, duration: animate ? 240 : 0 });
  }, [nodesInitialized, nodes.length, task.id, topologyKey, reactFlow]);

  const selectedAgent = task.agents.find((a) => a.id === selectedId) ?? null;
  const runningCount = task.agents.filter((a) => a.status === "running").length;
  const totalFiles = task.agents.reduce((sum, a) => sum + a.changedFiles.length, 0);
  const totalTokens = Object.values(telemetryMap).reduce((sum, item) => sum + item.usedTokens, 0);
  const isFinished = isTerminalTaskStatus(task.status);
  const taskEndIso = isFinished ? task.updatedAt : null;

  const feedEvents = (task.events ?? []).filter(
    (ev) =>
      !(
        ev.eventType === "agent.updated" &&
        (ev.payload?.status === "running" || ev.payload?.status === "waiting" || ev.payload?.status === "idle")
      ) && !(ev.eventType === "inbox.received" && ev.payload?.source === "worker"),
  ).slice(-18).reverse();

  const submitSteer = async () => {
    const text = steerText.trim();
    if (!text || isFinished || sendingSteer) return;
    setSendingSteer(true);
    setSteerText("");
    try {
      await onSteerCoordinator(text);
    } catch {
      setSteerText(text);
      toast({ type: "error", message: t("swarm.steerFailed") });
    } finally {
      setSendingSteer(false);
    }
  };

  return (
    <div className={styles.workspaceSplit}>
      <div className={styles.canvasStage}>
        <div className={styles.hudBar}>
          <div className={styles.hudPill}>
            <div className={styles.hudTitle}>
              <span
                className={`${styles.statusDot} ${
                  styles[
                    task.status === "running"
                      ? "running"
                      : task.status === "waiting_user"
                        ? "waiting"
                        : task.status === "completed"
                          ? "completed"
                          : "failed"
                  ]
                }`}
              />
              <span>{task.title}</span>
            </div>
            <span className={styles.hudDivider} />
            <span className={styles.hudMetric}>
              <Clock />
              <ElapsedTimer startIso={task.createdAt} endIso={taskEndIso} active={!isFinished} />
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
            <PopoverMenu trigger={<Tooltip content={t("swarm.eventFeedTitle")}><IconButton aria-label={t("swarm.eventFeedTitle")} aria-haspopup="menu"><Activity size={14} /></IconButton></Tooltip>}>
              <div className={styles.eventFeed}>
                <div className={styles.feedHeader}>{t("swarm.eventFeedTitle")} ({feedEvents.length})</div>
                <div className={styles.feedList}>
                  {feedEvents.map((ev) => (
                    <button key={ev.id} type="button" className={styles.feedItem} onClick={() => {
                      if (!ev.agentId) return;
                      setSelectedId(ev.agentId);
                      const targetNode = nodes.find((n) => n.id === ev.agentId);
                      if (targetNode) void reactFlow.setCenter(targetNode.position.x + 136, targetNode.position.y + 73, { zoom: 1, duration: 280 });
                    }}>
                      <span className={styles.feedTime}>{new Date(ev.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
                      <span className={styles.feedText}>{formatEventText(ev, t)}</span>
                    </button>
                  ))}
                </div>
              </div>
            </PopoverMenu>
            <Tooltip content={t("swarm.fitCanvas")}>
              <IconButton aria-label={t("swarm.fitCanvas")} onClick={() => void reactFlow.fitView({ padding: 0.35, minZoom: 0.15, maxZoom: 0.85, duration: 260 })}>
                <Maximize2 size={14} />
              </IconButton>
            </Tooltip>
            {task.baseTree && (
              <Button variant="danger" onClick={() => setConfirmRollback(true)}>
                {t("swarm.rollbackWorkspace")}
              </Button>
            )}
            {!isFinished && (
              <Button variant="danger" onClick={() => void onStopTask()}>
                <Square size={13} />
                {t("swarm.stopTask")}
              </Button>
            )}
          </div>
        </div>

        <ReactFlow
          minZoom={0.15}
          nodes={nodes}
          edges={edges}
          onNodesChange={(changes) => {
            const adjusted = changes.toArray().map((change) => {
              if (change.type !== "position" || !change.dragging || !change.position) return change;
              const node = reactFlow.getNode(change.id);
              if (!node) return change;
              const next = alignCanvasNode({ ...node, position: change.position }, reactFlow.getNodes(), 8 / reactFlow.getZoom());
              setAlignment(next);
              return { ...change, position: next.position };
            });
            onNodesChange(new NodeChangeset(adjusted));
          }}
          onNodeDragStop={(_event, node) => {
            const current = reactFlow.getNodes() as Node<AgentNodeData>[];
            const next = alignCanvasNode(node, current, 8 / reactFlow.getZoom());
            const placed = current.map((item) => item.id === node.id ? { ...item, position: next.position } : item);
            setNodes(placed);
            saveCanvasLayout(task.id, placed);
            setAlignment(null);
          }}
          onEdgesChange={onEdgesChange}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          nodesDraggable
          defaultEdgeOptions={{ zIndex: 0 }}
          elevateEdgesOnSelect={false}
          nodesConnectable={false}
          elementsSelectable
          proOptions={{ hideAttribution: true }}
          onNodeClick={(_ev, node) => setSelectedId(node.id)}
          onPaneClick={() => setSelectedId(null)}
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} color="var(--color-border-strong)" />
          {alignment && <ViewportPortal>
            {alignment.vertical && <div className={styles.verticalGuide} style={{ left: alignment.vertical.at, top: alignment.vertical.from, height: alignment.vertical.to - alignment.vertical.from }} />}
            {alignment.horizontal && <div className={styles.horizontalGuide} style={{ top: alignment.horizontal.at, left: alignment.horizontal.from, width: alignment.horizontal.to - alignment.horizontal.from }} />}
          </ViewportPortal>}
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
              className={styles.decisionNoteInput}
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


        <div className={styles.steeringDock}>
          <input
            className={styles.steeringInput}
            value={steerText}
            disabled={isFinished || sendingSteer}
            onChange={(e) => setSteerText(e.target.value)}
            placeholder={t(isFinished ? "swarm.steerFinishedPlaceholder" : "swarm.steerPlaceholder")}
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
            disabled={isFinished || sendingSteer || !steerText.trim()}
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
          onMerge={onMergeAgent}
          onSendMessage={onSendWorkerMessage}
          onStopAgent={onStopAgent}
          onClose={() => setSelectedId(null)}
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
