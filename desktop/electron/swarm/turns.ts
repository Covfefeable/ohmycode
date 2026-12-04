import path from "node:path";
import { stat } from "node:fs/promises";
import { app, dialog } from "electron";
import { ApiError } from "../api/api-client.js";
import { apiRequest } from "../api/api-client.js";
import { SwarmWorkspaceManager } from "../files/swarm-workspace.js";
import { activeThreadTurn, getThreadSnapshot, interruptTurn, startTurn, waitForTurn, waitForTurnReady } from "../runtime/desktop-runtime-host.js";
import { workerProgress } from "./worker-progress.js";
import { swarmExecutionContext } from "./execution-context.js";
import type { CapabilityScope } from "../runtime/types.js";
import { resolveSwarmCapabilityScope } from "./capability-scope.js";
import { CoordinatorMailbox, type CoordinatorPhase } from "./coordinator-mailbox.js";
import { orphanedAgents } from "./recovery-policy.js";
import { TurnGuidance } from "./turn-guidance.js";
import {
  callTask,
  emitAgentPatch,
  emitSwarmEvent,
  getSwarmTask,
  getTaskTelemetryStore,
  recordTaskInbox,
  setSwarmTaskLoadedHook,
} from "./swarm-client.js";
import type { SwarmToolHandlers } from "./swarm-plugin.js";
import { bindTurnTelemetry, clearActiveToolTelemetry } from "./telemetry.js";
import {
  isTerminalAgentStatus,
  isTerminalTaskStatus,
  type CreateSwarmTaskInput,
  type SendWorkerMessageResult,
  type SwarmAgentRecord,
  type SwarmClarifyingQuestion,
  type SwarmDecisionRequest,
  type SwarmPlan,
  type SwarmTaskRecord,
} from "./types.js";

type ActiveTurn = {
  agentId: string;
  turnId: string;
  conversationId: string;
  sandboxPath?: string;
};

type ActiveTask = {
  taskId: string;
  workspacePath: string;
  turns: Map<string, ActiveTurn>;
  workerJobs: Map<string, AbortController>;
  workerReady: Map<string, Promise<void>>;
  workerDone: Map<string, Promise<void>>;
  coordinatorPhase: CoordinatorPhase | null;
  mailbox: CoordinatorMailbox;
  cancelled: boolean;
  capabilitiesPromise: Promise<CapabilityScope> | null;
};

type BrowserHooks = {
  openSession(conversationId: string): Promise<void>;
  closeSession(conversationId: string): void;
};

const activeTasks = new Map<string, ActiveTask>();
const recoveringTasks = new Set<string>();
const workerDeliveries = new Map<string, Promise<SendWorkerMessageResult>>();
const guidance = new TurnGuidance({
  active: activeThreadTurn,
  ready: waitForTurnReady,
  post: (turnId, inputId, content) => apiRequest<void>(`/api/agent-runs/${turnId}/inputs/${inputId}`, {
    method: "POST", body: JSON.stringify({ content, attachments: [] }),
  }),
  status: async (turnId, inputId) => (await apiRequest<{ status: "waiting" | "received" | "not_received" }>(`/api/agent-runs/${turnId}/inputs/${inputId}`)).status,
  wait: async (turnId) => { await waitForTurn(turnId)?.catch(() => undefined); },
  isFinishedError: (error) => error instanceof ApiError && error.code === "turn_finished",
});
let workspaceManager: SwarmWorkspaceManager | null = null;
let browserHooks: BrowserHooks | null = null;

function getWorkspaceManager(): SwarmWorkspaceManager {
  if (!workspaceManager) {
    workspaceManager = new SwarmWorkspaceManager(path.join(app.getPath("userData"), "swarm-snapshots"));
  }
  return workspaceManager;
}

export function setSwarmBrowserHandlers(hooks: BrowserHooks): void {
  browserHooks = hooks;
}

function sandboxDirFor(taskId: string, agentId: string): string {
  return path.join(app.getPath("userData"), "swarm-workspaces", taskId, agentId);
}

function resolveWorkerWorkspace(
  task: SwarmTaskRecord,
  agent: SwarmAgentRecord,
): { sandboxPath: string; baseTree: string } {
  return {
    sandboxPath: agent.sandboxPath || sandboxDirFor(task.id, agent.id),
    baseTree: agent.baseTree || task.baseTree,
  };
}

function getTaskCapabilities(state: ActiveTask, task: SwarmTaskRecord): Promise<CapabilityScope> {
  if (!state.capabilitiesPromise) {
    state.capabilitiesPromise = resolveSwarmCapabilityScope(task.enabledSkillIds, task.enabledMcpIds);
  }
  return state.capabilitiesPromise;
}

async function runTrackedTurn(
  state: ActiveTask,
  agentId: string,
  conversationId: string,
  turnId: string,
  sandboxPath?: string,
) {
  const telemetryStore = getTaskTelemetryStore(state.taskId);
  state.turns.set(agentId, { agentId, turnId, conversationId, sandboxPath });
  const unsub = bindTurnTelemetry(telemetryStore, state.taskId, agentId, turnId, emitSwarmEvent);
  try {
    return await waitForTurn(turnId);
  } finally {
    unsub();
    state.turns.delete(agentId);
    clearActiveToolTelemetry(telemetryStore, state.taskId, agentId, emitSwarmEvent);
  }
}

async function syncCoordinatorIdleStatus(state: ActiveTask, coordinatorId: string): Promise<void> {
  if (state.cancelled) return;
  const latest = await getSwarmTask(state.taskId).catch(() => null);
  if (!latest || isTerminalTaskStatus(latest.status)) return;
  const coordinator = latest.agents.find((agent) => agent.id === coordinatorId);
  if (coordinator?.conversationId && activeThreadTurn(coordinator.conversationId)) return;
  const hasRunningWorkers = latest.agents.some((a) => !a.isCoordinator && a.status === "running");
  const nextStatus = latest.status === "running" && hasRunningWorkers ? "waiting" : "idle";
  await emitAgentPatch(state.taskId, coordinatorId, { status: nextStatus });
}

async function executeCoordinatorTurn(state: ActiveTask, prompt: string, phase: CoordinatorPhase, inputId: string): Promise<void> {
  const task = await getSwarmTask(state.taskId);
  if (state.cancelled || isTerminalTaskStatus(task.status)) {
    state.mailbox.close();
    return;
  }
  const coordinator = task.agents.find((a) => a.isCoordinator);
  if (!coordinator?.conversationId) return;

  const inFlightTurn = activeThreadTurn(coordinator.conversationId);
  if (inFlightTurn && state.coordinatorPhase !== null && state.coordinatorPhase !== phase) {
    await waitForTurn(inFlightTurn)?.catch(() => undefined);
  } else if (await guidance.inject(coordinator.conversationId, inputId, prompt)) {
    return;
  }
  if (state.cancelled) return;

  const capabilityScope = await getTaskCapabilities(state, task);
  await emitAgentPatch(task.id, coordinator.id, { status: "running" });
  if (state.cancelled) return;
  state.coordinatorPhase = phase;

  const { turnId } = startTurn({
    threadId: coordinator.conversationId,
    content: prompt,
    modelId: task.coordinatorModelId ?? undefined,
    reasoningEffort: task.reasoningEffort || undefined,
    executionContext: swarmExecutionContext({
      role: "coordinator",
      conversationId: coordinator.conversationId,
      workspacePath: task.workspacePath,
      capabilityScope,
      phase,
      decisionMode: task.decisionMode,
      handlers: getSwarmToolHandlers(task.id, coordinator.id),
    }),
  });

  // The mailbox waits for acceptance, not for the whole model Turn to finish.
  void runTrackedTurn(state, coordinator.id, coordinator.conversationId, turnId)
    .catch((error) => emitSwarmEvent(task.id, { type: "task.error", taskId: task.id, error: String(error) }))
    .finally(() => syncCoordinatorIdleStatus(state, coordinator.id))
    .catch((error) => emitSwarmEvent(task.id, { type: "task.error", taskId: task.id, error: String(error) }));
}

function createActiveTask(taskId: string, workspacePath = ""): ActiveTask {
  const mailbox = new CoordinatorMailbox(
    async (prompt, phase, inputId) => {
      const current = activeTasks.get(taskId);
      if (!current) return;
      await executeCoordinatorTurn(current, prompt, phase, inputId);
    },
    (error) => emitSwarmEvent(taskId, { type: "task.error", taskId, error: String(error) }),
  );
  const state: ActiveTask = {
    taskId,
    workspacePath,
    turns: new Map(),
    workerJobs: new Map(),
    workerReady: new Map(),
    workerDone: new Map(),
    coordinatorPhase: null,
    mailbox,
    cancelled: false,
    capabilitiesPromise: null,
  };
  activeTasks.set(taskId, state);
  return state;
}

function ensureActive(task: SwarmTaskRecord): ActiveTask {
  const existing = activeTasks.get(task.id);
  if (existing) {
    existing.workspacePath = task.workspacePath;
    return existing;
  }
  return createActiveTask(task.id, task.workspacePath);
}

async function recoverOrphanedTask(task: SwarmTaskRecord): Promise<SwarmTaskRecord> {
  if (isTerminalTaskStatus(task.status) || activeTasks.has(task.id) || recoveringTasks.has(task.id)) return task;
  const staleAgents = orphanedAgents(task, activeTasks.has(task.id), (id) => Boolean(activeThreadTurn(id)));
  if (staleAgents.length === 0) return task;

  recoveringTasks.add(task.id);
  try {
    const patchedById = new Map<string, SwarmAgentRecord>();
    for (const agent of staleAgents) {
      if (activeTasks.has(task.id)) break;
      const updated = agent.isCoordinator
        ? await emitAgentPatch(task.id, agent.id, { status: "idle" })
        : await emitAgentPatch(task.id, agent.id, { status: "failed", errorCode: "runtime_restarted" });
      if (updated) patchedById.set(updated.id, updated);
    }
    return {
      ...task,
      agents: task.agents.map((agent) => patchedById.get(agent.id) ?? agent),
    };
  } finally {
    recoveringTasks.delete(task.id);
  }
}

setSwarmTaskLoadedHook(recoverOrphanedTask);

export async function selectSwarmWorkspace(): Promise<string | null> {
  const result = await dialog.showOpenDialog({ properties: ["openDirectory"] });
  return result.canceled || !result.filePaths[0] ? null : path.resolve(result.filePaths[0]);
}

export function getSwarmToolHandlers(taskId: string, coordinatorId: string): SwarmToolHandlers {
  return {
    ask_clarifying_questions: async ({ questions }) => {
      await askSwarmQuestions(taskId, questions);
      return { status: "waiting_for_user_answers", count: questions.length };
    },
    propose_plan: async (plan) => {
      await proposeSwarmPlan(taskId, plan);
      return { status: "waiting_for_plan_confirmation" };
    },
    spawn_agent: async (input, call) => {
      try {
        const agent = await spawnSwarmWorker(taskId, coordinatorId, input, call?.batchId);
        return { spawned: true, agentId: agent.id, role: agent.role, status: agent.status };
      } catch (error) {
        if (error instanceof ApiError && error.code === "concurrency_limit_reached") {
          return {
            spawned: false,
            code: "concurrency_limit_reached",
            message: "Max concurrent workers reached. Wait for a worker completion notification or check list_agents.",
          };
        }
        throw error;
      }
    },
    list_agents: async ({ agentId }) => {
      const task = await getSwarmTask(taskId);
      const workers = task.agents.filter(
        (agent) => !agent.isCoordinator && (!agentId || agent.id === agentId),
      );
      return {
        maxConcurrency: task.maxConcurrency,
        runningCount: workers.filter((agent) => agent.status === "running").length,
        agents: workers.map((agent) => ({
          agentId: agent.id,
          role: agent.role,
          status: agent.status,
          merged: agent.merged,
          changedFileCount: agent.changedFiles.length,
          changedFiles: agent.changedFiles.slice(0, 20),
          summary: agent.summary?.slice(0, 1200) ?? null,
          errorCode: agent.errorCode,
          createdAt: agent.createdAt,
          completedAt: agent.completedAt,
          progress: workerProgress(agent, agent.conversationId ? getThreadSnapshot(agent.conversationId) : null, getTaskTelemetryStore(taskId).get(agent.id)),
        })),
      };
    },
    send_agent_message: ({ agentId, message }) => sendSwarmWorkerMessage(taskId, agentId, message, coordinatorId),
    stop_agent: async ({ agentId }) => {
      await stopSwarmAgent(taskId, agentId);
      return { stopped: true, agentId };
    },
    merge_agent_changes: ({ agentId }) => mergeSwarmAgentChanges(taskId, agentId),
    ask_user_decision: async (decision) => {
      await askSwarmDecision(taskId, decision);
      return { status: "waiting_for_user_decision" };
    },
    complete_task: async ({ summary }) => {
      await completeSwarmTask(taskId, summary);
      return { completed: true };
    },
  };
}

export async function createSwarmTask(input: CreateSwarmTaskInput): Promise<SwarmTaskRecord> {
  const resolved = path.resolve(input.workspacePath);
  const info = await stat(resolved).catch(() => null);
  if (!info?.isDirectory()) throw new ApiError(422, "workspace_not_found");

  const task = await apiRequest<SwarmTaskRecord>("/api/swarm/tasks", {
    method: "POST",
    body: JSON.stringify({ ...input, workspacePath: resolved }),
  });
  const active = ensureActive(task);
  active.cancelled = false;
  active.mailbox.reopen();
  emitSwarmEvent(task.id, { type: "task.updated", task });

  const clarifyPrompt = [
    `你是本次多 Agent 协作的主控（Coordinator）。用户初始目标：\n${task.goal}`,
    `工作区路径：${task.workspacePath}`,
    `最大并行子 Agent 数：${task.maxConcurrency}`,
    `执行中决策模式：${task.decisionMode === "user" ? "由用户决策" : "由 Coordinator 自行处理"}`,
    "你可以先使用只读工具（list_directory / read_file / search_files）快速查看工作区现状，然后判断是否存在关键遗漏信息：若有，请调用 ask_clarifying_questions 向用户提出简洁、带可点选选项的问题；若信息已经明确，请直接调用 propose_plan 输出结构化执行方案。",
  ].join("\n\n");
  active.mailbox.enqueue(clarifyPrompt, "clarifying");
  return task;
}

export function askSwarmQuestions(taskId: string, questions: SwarmClarifyingQuestion[]): Promise<SwarmTaskRecord> {
  return callTask(taskId, "/questions", { questions });
}

export async function answerSwarmQuestions(taskId: string, answers: Record<string, unknown>): Promise<SwarmTaskRecord> {
  const task = await callTask(taskId, "/answers", { answers });
  const active = ensureActive(task);
  const lines = Object.entries(answers)
    .filter(([, v]) => v !== "" && v !== undefined && (!Array.isArray(v) || v.length > 0))
    .map(([k, v]) => `- ${k}: ${Array.isArray(v) ? v.join("、") : String(v)}`);
  active.mailbox.enqueue(
    lines.join("\n") || "(无额外补充)",
    "clarifying",
  );
  return task;
}

export async function steerSwarmCoordinator(taskId: string, message: string): Promise<SwarmTaskRecord> {
  const content = message.trim();
  if (!content) return getSwarmTask(taskId);
  let task = await getSwarmTask(taskId);
  if (isTerminalTaskStatus(task.status)) {
    throw new ApiError(409, "invalid_task_state");
  }
  const active = ensureActive(task);
  if (task.pendingQuestions) {
    task = await callTask(taskId, "/answers", { answers: { message: content } });
  } else {
    task = await recordTaskInbox(taskId, "user", content);
  }
  const phase: CoordinatorPhase = task.status === "running" || task.status === "waiting_user" ? "running" : "clarifying";
  active.mailbox.enqueue(content, phase);
  return task;
}

export function askSwarmDecision(taskId: string, decision: SwarmDecisionRequest): Promise<SwarmTaskRecord> {
  return callTask(taskId, "/decision", { decision });
}

export async function resolveSwarmDecision(taskId: string, resolution: Record<string, unknown>): Promise<SwarmTaskRecord> {
  const task = await callTask(taskId, "/decision/resolve", { resolution });
  const active = ensureActive(task);
  const content = [resolution.choice, resolution.note]
    .filter((value): value is string => typeof value === "string" && Boolean(value.trim()))
    .map((value) => value.trim())
    .join("\n\n");
  active.mailbox.enqueue(content, "running");
  return task;
}

export function proposeSwarmPlan(taskId: string, plan: SwarmPlan): Promise<SwarmTaskRecord> {
  return callTask(taskId, "/plan", { plan });
}

export async function confirmSwarmPlan(taskId: string): Promise<SwarmTaskRecord> {
  const current = await getSwarmTask(taskId);
  const baseTree = await getWorkspaceManager().captureTree(current.workspacePath);
  const task = await callTask(taskId, "/confirm", { baseTree });
  const active = ensureActive(task);
  active.cancelled = false;
  active.mailbox.reopen();
  active.mailbox.enqueue(
    `用户已确认执行方案，现在进入并行画布执行阶段（最多同时运行 ${task.maxConcurrency} 个子 Agent）。支持按单阶段或多阶段波次推进：可先调用 spawn_agent 并行派发当前阶段子任务，待其完成回传并调用 merge_agent_changes 合入主工作区后，再调用 spawn_agent 派生下一阶段子任务（新子 Agent 沙箱会自动基于主工作区最新已合并状态创建）；需要查看子 Agent 状态时使用只读工具 list_agents，不要对已完成的子 Agent 重复发送消息；全部阶段验收完成后调用 complete_task 输出最终总结。`,
    "running",
  );
  return task;
}

export function completeSwarmTask(taskId: string, summary: string): Promise<SwarmTaskRecord> {
  return callTask(taskId, "/complete", { summary });
}

async function handleWorkerFailure(
  active: ActiveTask,
  task: SwarmTaskRecord,
  agent: SwarmAgentRecord,
  error: unknown,
): Promise<void> {
  const status = active.cancelled ? "cancelled" : "failed";
  const reason = String(error);
  await emitAgentPatch(task.id, agent.id, { status, errorCode: reason });
  if (active.cancelled || !agent.parentAgentId) return;
  emitSwarmEvent(task.id, {
    type: "edge.pulse",
    taskId: task.id,
    fromAgentId: agent.id,
    toAgentId: agent.parentAgentId,
    direction: "return",
    label: "failed",
  });
  const report = `子 Agent「${agent.role}」(${agent.id}) 执行失败：${reason}`;
  await recordTaskInbox(task.id, "worker", report, agent.id).catch(() => null);
  active.mailbox.enqueue(report, "running");
}

function launchWorkerTurn(
  task: SwarmTaskRecord,
  agent: SwarmAgentRecord,
  prompt: string,
  baseTree: string,
  sandboxPath: string,
  materializeSandbox = false,
): void {
  const conversationId = agent.conversationId;
  if (!conversationId) return;
  const active = ensureActive(task);
  const controller = new AbortController();
  active.workerJobs.set(agent.id, controller);
  let ready!: () => void;
  active.workerReady.set(agent.id, new Promise<void>((resolve) => { ready = resolve; }));
  const checkActive = () => {
    controller.signal.throwIfAborted();
    if (active.cancelled) throw new Error("swarm_cancelled");
  };

  const job = (async () => {
    let conv: Awaited<ReturnType<typeof waitForTurn>>;
    try {
      checkActive();
      if (materializeSandbox) {
        await getWorkspaceManager().createSandbox(task.workspacePath, baseTree, sandboxPath, controller.signal);
        checkActive();
        await emitAgentPatch(task.id, agent.id, { sandboxPath, status: "running" });
      }
      if (agent.needsBrowser) {
        await browserHooks?.openSession(conversationId).catch(() => undefined);
      }
      const capabilityScope = await getTaskCapabilities(active, task);
      checkActive();
      const { turnId } = startTurn({
        threadId: conversationId,
        content: prompt,
        modelId: agent.modelId ?? undefined,
        executionContext: swarmExecutionContext({
          role: "worker",
          conversationId,
          workspacePath: sandboxPath,
          needsBrowser: agent.needsBrowser,
          capabilityScope,
          decisionMode: task.decisionMode,
          sendMessage: (message) => reportSwarmWorkerProgress(task.id, agent.id, message),
        }),
      });
      ready();
      try {
        conv = await runTrackedTurn(active, agent.id, conversationId, turnId, sandboxPath);
      } finally {
        if (agent.needsBrowser) browserHooks?.closeSession(conversationId);
      }
    } catch (error) {
      if (active.cancelled || controller.signal.aborted) return;
      await handleWorkerFailure(active, task, agent, error);
      return;
    }

    checkActive();
    const afterTree = await getWorkspaceManager().captureTree(sandboxPath, task.workspacePath);
    const changedFiles = afterTree !== baseTree
      ? await getWorkspaceManager().diffTrees(task.workspacePath, baseTree, afterTree)
      : [];
    const lastMsg = [...(conv?.messages ?? [])].reverse().find((m) => m.role === "assistant");
    const summary = lastMsg?.content ?? "";
    checkActive();
    await emitAgentPatch(task.id, agent.id, { status: "completed", afterTree, changedFiles, summary });

    if (active.cancelled) return;
    if (agent.parentAgentId) {
      emitSwarmEvent(task.id, {
        type: "edge.pulse",
        taskId: task.id,
        fromAgentId: agent.id,
        toAgentId: agent.parentAgentId,
        direction: "return",
        label: changedFiles.length > 0 ? `${changedFiles.length} files` : "done",
      });
    }
    const report = `子 Agent「${agent.role}」(${agent.id}) 已完成。\n改动文件数：${changedFiles.length}\n结果摘要：\n${summary || "(无文本输出)"}`;
    await recordTaskInbox(task.id, "worker", report, agent.id).catch(() => null);
    active.mailbox.enqueue(report, "running");
  })().catch(async (error) => {
    if (active.cancelled || controller.signal.aborted) return;
    await handleWorkerFailure(active, task, agent, error);
  }).catch((error) => {
    emitSwarmEvent(task.id, { type: "task.error", taskId: task.id, error: String(error) });
  }).finally(async () => {
    ready();
    if (active.workerJobs.get(agent.id) !== controller) return;
    active.workerJobs.delete(agent.id);
    active.workerReady.delete(agent.id);
    active.workerDone.delete(agent.id);
    if (agent.needsBrowser) browserHooks?.closeSession(conversationId);
    if (controller.signal.aborted && materializeSandbox) {
      await getWorkspaceManager().removeSandbox(sandboxPath).catch((error) => {
        emitSwarmEvent(task.id, { type: "task.error", taskId: task.id, error: String(error) });
      });
    }
  });
  active.workerDone.set(agent.id, job);
  void job.catch((error) => emitSwarmEvent(task.id, { type: "task.error", taskId: task.id, error: String(error) }));
}

export async function spawnSwarmWorker(
  taskId: string,
  parentAgentId: string,
  input: { role: string; prompt: string; modelId?: string; needsBrowser?: boolean },
  batchId?: string,
): Promise<SwarmAgentRecord> {
  const task = await getSwarmTask(taskId);
  ensureActive(task);
  // Capture the live main workspace tree so multi-stage waves inherit previously merged changes,
  // while task.baseTree remains the pre-execution snapshot for full workspace rollback.
  const baseTree = await getWorkspaceManager().captureTree(task.workspacePath);
  const agent = await apiRequest<SwarmAgentRecord>(`/api/swarm/tasks/${taskId}/agents`, {
    method: "POST",
    body: JSON.stringify({ ...input, parentAgentId, baseTree, batchId }),
  });

  const sandboxPath = sandboxDirFor(taskId, agent.id);
  const updated: SwarmAgentRecord = { ...agent, sandboxPath, status: "running" };
  emitSwarmEvent(taskId, { type: "agent.updated", agent: updated });
  emitSwarmEvent(taskId, {
    type: "edge.pulse",
    taskId,
    fromAgentId: parentAgentId,
    toAgentId: updated.id,
    direction: "dispatch",
    label: updated.role,
  });

  launchWorkerTurn(task, updated, updated.prompt, baseTree, sandboxPath, true);
  return updated;
}

export async function reportSwarmWorkerProgress(taskId: string, agentId: string, message: string) {
  const content = message.trim();
  if (!content) throw new ApiError(422, "validation_error");
  const task = await getSwarmTask(taskId);
  const agent = task.agents.find((entry) => entry.id === agentId && !entry.isCoordinator);
  if (!agent || !agent.parentAgentId) throw new ApiError(404, "agent_not_found");
  const active = ensureActive(task);
  if (active.cancelled || isTerminalTaskStatus(task.status)) throw new ApiError(409, "invalid_task_state");
  const report = `子 Agent【${agent.role}】(${agent.id}) 中途消息（任务尚未完成）：\n${content}`;
  await recordTaskInbox(taskId, "worker", report, agent.id);
  active.mailbox.enqueue(report, "running");
  emitSwarmEvent(taskId, { type: "edge.pulse", taskId, fromAgentId: agent.id, toAgentId: agent.parentAgentId, direction: "return" });
  return { sent: true, agentId: agent.parentAgentId, final: false };
}

export async function sendSwarmWorkerMessage(
  taskId: string,
  agentId: string,
  message: string,
  fromAgentId?: string,
): Promise<SendWorkerMessageResult> {
  // Serialize acceptance only; concurrent idle messages must not start overlapping Turns.
  const previous = workerDeliveries.get(agentId);
  const delivery = (previous ?? Promise.resolve()).catch(() => undefined)
    .then(() => deliverSwarmWorkerMessage(taskId, agentId, message, fromAgentId));
  workerDeliveries.set(agentId, delivery);
  try {
    return await delivery;
  } finally {
    if (workerDeliveries.get(agentId) === delivery) workerDeliveries.delete(agentId);
  }
}

async function deliverSwarmWorkerMessage(
  taskId: string,
  agentId: string,
  message: string,
  fromAgentId?: string,
): Promise<SendWorkerMessageResult> {
  const content = message.trim();
  let task = await getSwarmTask(taskId);
  let agent = task.agents.find((a) => a.id === agentId);
  if (!agent?.conversationId) throw new ApiError(404, "agent_not_found");

  if (isTerminalAgentStatus(agent.status)) {
    return {
      sent: false,
      code: "agent_already_finished",
      status: agent.status,
      summary: agent.summary,
    };
  }
  if (!content) return { sent: true, agentId: agent.id };

  if (fromAgentId) {
    emitSwarmEvent(taskId, { type: "edge.pulse", taskId, fromAgentId, toAgentId: agent.id, direction: "dispatch" });
  }

  const active = ensureActive(task);
  const instruction = fromAgentId
    ? `主控补充指令（来自 Agent ${fromAgentId}）：\n${content}`
    : content;
  await active.workerReady.get(agentId);
  if (active.cancelled) throw new ApiError(409, "invalid_task_state");
  if (await guidance.inject(agent.conversationId, crypto.randomUUID(), instruction)) {
    return { sent: true, agentId: agent.id };
  }

  // A message arriving during finalization must not race an old job into a second Turn.
  await active.workerDone.get(agentId)?.catch(() => undefined);
  task = await getSwarmTask(taskId);
  agent = task.agents.find((a) => a.id === agentId);
  if (!agent?.conversationId) throw new ApiError(404, "agent_not_found");
  if (isTerminalAgentStatus(agent.status)) {
    return { sent: false, code: "agent_already_finished", status: agent.status, summary: agent.summary };
  }
  if (active.cancelled || isTerminalTaskStatus(task.status)) throw new ApiError(409, "invalid_task_state");

  const resolvedBaseTree = agent.baseTree || task.baseTree || (await getWorkspaceManager().captureTree(task.workspacePath));
  const { sandboxPath } = resolveWorkerWorkspace(task, agent);
  if (agent.needsBrowser) {
    await browserHooks?.openSession(agent.conversationId).catch(() => undefined);
  }
  const reopened = await emitAgentPatch(taskId, agent.id, { status: "running" });
  launchWorkerTurn(task, reopened, instruction, resolvedBaseTree, sandboxPath);
  return { sent: true, agentId: agent.id };
}

export async function stopSwarmAgent(taskId: string, agentId: string): Promise<SwarmAgentRecord | null> {
  const active = activeTasks.get(taskId);
  active?.workerJobs.get(agentId)?.abort();
  const turn = active?.turns.get(agentId);
  if (turn) {
    await interruptTurn(turn.turnId).catch(() => undefined);
    browserHooks?.closeSession(turn.conversationId);
    active?.turns.delete(agentId);
  }
  return emitAgentPatch(taskId, agentId, { status: "cancelled" });
}

export async function mergeSwarmAgentChanges(taskId: string, agentId: string) {
  const task = await getSwarmTask(taskId);
  const agent = task.agents.find((a) => a.id === agentId);
  if (!agent || !agent.afterTree || !agent.baseTree) return { merged: true, changedFiles: [] };
  const result = await getWorkspaceManager().mergeToMain(task.workspacePath, agent.baseTree, agent.afterTree);
  if (result.merged) {
    await emitAgentPatch(taskId, agentId, { merged: true });
  }
  return result;
}

export async function getSwarmAgentFileDiff(taskId: string, agentId: string, file: string) {
  const task = await getSwarmTask(taskId);
  const agent = task.agents.find((a) => a.id === agentId);
  if (!agent || !agent.baseTree || !agent.afterTree) throw new Error("diff_not_available");
  return getWorkspaceManager().fileDiff(task.workspacePath, agent.baseTree, agent.afterTree, file);
}

export async function rollbackSwarmTask(taskId: string) {
  const task = await getSwarmTask(taskId);
  if (!task.baseTree) throw new Error("base_tree_missing");
  return getWorkspaceManager().rollbackToTree(task.workspacePath, task.baseTree);
}

export async function stopSwarmTask(taskId: string): Promise<SwarmTaskRecord> {
  const active = activeTasks.get(taskId);
  if (active) {
    active.cancelled = true;
    for (const controller of active.workerJobs.values()) controller.abort();
    active.mailbox.close();
    for (const turn of active.turns.values()) {
      await interruptTurn(turn.turnId).catch(() => undefined);
      browserHooks?.closeSession(turn.conversationId);
      if (turn.sandboxPath) await getWorkspaceManager().removeSandbox(turn.sandboxPath).catch(() => undefined);
    }
    active.turns.clear();
  }
  return callTask(taskId, "/stop");
}
