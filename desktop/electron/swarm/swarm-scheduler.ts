import path from "node:path";
import { stat } from "node:fs/promises";
import { app, dialog } from "electron";
import type { RuntimeEvent } from "@ohmycode/protocol";
import { ApiError, apiRequest } from "../api/api-client.js";
import { SwarmWorkspaceManager } from "../files/swarm-workspace.js";
import { activeThreadTurn, interruptTurn, startTurn, subscribeTurn, waitForTurn } from "../runtime/desktop-runtime-host.js";
import { CoordinatorMailbox } from "./coordinator-mailbox.js";
import type { SwarmToolHandlers } from "./swarm-plugin.js";
import type {
  CreateSwarmTaskInput,
  SwarmAgentRecord,
  SwarmAgentTelemetry,
  SwarmClarifyingQuestion,
  SwarmPlan,
  SwarmStreamEvent,
  SwarmTaskRecord,
} from "./types.js";

type ActiveTurn = { agentId: string; turnId: string; conversationId: string; sandboxPath?: string };
type ActiveTask = {
  taskId: string;
  workspacePath: string;
  turns: Map<string, ActiveTurn>;
  telemetry: Map<string, SwarmAgentTelemetry>;
  listeners: Set<(event: SwarmStreamEvent) => void>;
  mailbox: CoordinatorMailbox;
  cancelled: boolean;
};

const activeTasks = new Map<string, ActiveTask>();
let workspaceManager: SwarmWorkspaceManager | null = null;
let closeBrowserSession: ((conversationId: string) => void) | null = null;

function getWorkspaceManager(): SwarmWorkspaceManager {
  if (!workspaceManager) {
    workspaceManager = new SwarmWorkspaceManager(path.join(app.getPath("userData"), "swarm-snapshots"));
  }
  return workspaceManager;
}

export function setSwarmBrowserCloser(closer: (conversationId: string) => void): void {
  closeBrowserSession = closer;
}

function sandboxDirFor(taskId: string, agentId: string): string {
  return path.join(app.getPath("userData"), "swarm-workspaces", taskId, agentId);
}

function emit(taskId: string, event: SwarmStreamEvent): void {
  const state = activeTasks.get(taskId);
  if (!state) return;
  for (const listener of state.listeners) listener(event);
}

function extractToolTarget(input: unknown): string | null {
  if (!input || typeof input !== "object") return null;
  const rec = input as Record<string, unknown>;
  for (const key of ["path", "role", "url", "command", "query", "agentId"]) {
    if (typeof rec[key] === "string" && rec[key]) {
      return String(rec[key]).slice(0, 64);
    }
  }
  return null;
}

function bindTurnTelemetry(taskId: string, agentId: string, turnId: string): () => void {
  const state = activeTasks.get(taskId);
  const startedAt = new Date().toISOString();
  const recentTools: string[] = [...(state?.telemetry.get(agentId)?.recentTools ?? [])];
  const reasoningIds = new Set<string>();
  let reasoningBuffer = "";

  const push = (patch: Partial<SwarmAgentTelemetry>) => {
    const current = state?.telemetry.get(agentId) ?? { startedAt };
    const next: SwarmAgentTelemetry = { ...current, ...patch };
    state?.telemetry.set(agentId, next);
    emit(taskId, { type: "agent.telemetry", taskId, agentId, telemetry: next });
  };

  push({ startedAt, activeTool: null, activeTarget: null });

  return subscribeTurn(turnId, (event: RuntimeEvent) => {
    if (event.type === "item.started") {
      if (event.item.kind === "reasoning") {
        reasoningIds.add(event.item.id);
      } else if (event.item.kind === "tool" && event.item.tool) {
        const tool = event.item.tool;
        recentTools.push(tool);
        if (recentTools.length > 5) recentTools.shift();
        push({
          activeTool: tool,
          activeTarget: extractToolTarget(event.item.input),
          recentTools: [...recentTools],
        });
      }
    } else if (event.type === "item.delta" && reasoningIds.has(event.itemId)) {
      reasoningBuffer = `${reasoningBuffer}${event.delta}`.slice(-160);
      const compact = reasoningBuffer.replace(/\s+/g, " ").trim();
      if (compact) push({ reasoningSnippet: compact });
    } else if (event.type === "item.completed" && event.item.kind === "tool") {
      push({ activeTool: null, activeTarget: null });
    } else if (event.type === "context.updated") {
      push({ usedTokens: event.usedTokens });
    }
  });
}

async function patchAgentStatus(agentId: string, payload: Record<string, unknown>): Promise<SwarmAgentRecord | null> {
  try {
    return await apiRequest<SwarmAgentRecord>(`/api/swarm/agents/${agentId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  } catch {
    return null;
  }
}

function createActiveTask(taskId: string, workspacePath = ""): ActiveTask {
  const mailbox = new CoordinatorMailbox(
    async (prompt, phase) => {
      const task = await getSwarmTask(taskId);
      const coordinator = task.agents.find((a) => a.isCoordinator);
      if (!coordinator?.conversationId) return;
      const state = activeTasks.get(taskId);
      if (!state || state.cancelled) return;
      if (task.status === "completed" || task.status === "cancelled" || task.status === "failed") return;

      const runningCoord = await patchAgentStatus(coordinator.id, { status: "running" });
      if (runningCoord) emit(taskId, { type: "agent.updated", agent: runningCoord });

      const { turnId } = startTurn({
        threadId: coordinator.conversationId,
        content: prompt,
        modelId: task.coordinatorModelId ?? undefined,
        reasoningEffort: task.reasoningEffort || undefined,
        executionContext: {
          ownerId: coordinator.id,
          workspacePath: task.workspacePath,
          isHost: true,
          swarm: { taskId: task.id, phase, decisionMode: task.decisionMode },
        },
      });
      state.turns.set(coordinator.id, { agentId: coordinator.id, turnId, conversationId: coordinator.conversationId });
      const unsub = bindTurnTelemetry(taskId, coordinator.id, turnId);
      try {
        await waitForTurn(turnId);
      } finally {
        unsub();
        state.turns.delete(coordinator.id);
        state.telemetry.set(coordinator.id, { ...(state.telemetry.get(coordinator.id) ?? {}), activeTool: null, activeTarget: null });
        emit(taskId, { type: "agent.telemetry", taskId, agentId: coordinator.id, telemetry: state.telemetry.get(coordinator.id)! });
        if (!state.cancelled) {
          const latest = await getSwarmTask(taskId).catch(() => null);
          if (latest && !["completed", "cancelled", "failed"].includes(latest.status)) {
            const hasRunningWorkers = latest.agents.some((a) => !a.isCoordinator && a.status === "running");
            const nextStatus = latest.status === "running" && hasRunningWorkers ? "waiting" : "idle";
            const updatedCoord = await patchAgentStatus(coordinator.id, { status: nextStatus });
            if (updatedCoord) emit(taskId, { type: "agent.updated", agent: updatedCoord });
          }
        }
      }
    },
    (error) => {
      emit(taskId, { type: "task.error", taskId, error: String(error) });
    },
  );

  const state: ActiveTask = {
    taskId,
    workspacePath,
    turns: new Map(),
    telemetry: new Map(),
    listeners: new Set(),
    mailbox,
    cancelled: false,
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

export function subscribeSwarmTask(taskId: string, listener: (event: SwarmStreamEvent) => void): () => void {
  const state = activeTasks.get(taskId) ?? createActiveTask(taskId);
  state.listeners.add(listener);
  for (const [agentId, telemetry] of state.telemetry) {
    listener({ type: "agent.telemetry", taskId, agentId, telemetry });
  }
  return () => { state.listeners.delete(listener); };
}

export const listSwarmTasks = (): Promise<SwarmTaskRecord[]> => apiRequest("/api/swarm/tasks");
export const getSwarmTask = (taskId: string): Promise<SwarmTaskRecord> => apiRequest(`/api/swarm/tasks/${taskId}`);
export const deleteSwarmTask = (taskId: string): Promise<void> => apiRequest(`/api/swarm/tasks/${taskId}`, { method: "DELETE" });

export async function selectSwarmWorkspace(): Promise<string | null> {
  const result = await dialog.showOpenDialog({ properties: ["openDirectory"] });
  return result.canceled || !result.filePaths[0] ? null : path.resolve(result.filePaths[0]);
}

export function getSwarmToolHandlers(taskId: string, coordinatorId: string): SwarmToolHandlers {
  return {
    askQuestions: async (questions) => {
      await askSwarmQuestions(taskId, questions);
      return { status: "waiting_for_user_answers", count: questions.length };
    },
    proposePlan: async (plan) => {
      await proposeSwarmPlan(taskId, plan);
      return { status: "waiting_for_plan_confirmation" };
    },
    spawnAgent: async (input) => {
      const agent = await spawnSwarmWorker(taskId, coordinatorId, input);
      return { agentId: agent.id, role: agent.role, status: agent.status };
    },
    sendAgentMessage: async ({ agentId, message }) => {
      await sendSwarmWorkerMessage(taskId, agentId, message, coordinatorId);
      return { sent: true, agentId };
    },
    stopAgent: async ({ agentId }) => {
      await stopSwarmAgent(taskId, agentId);
      return { stopped: true, agentId };
    },
    mergeAgentChanges: ({ agentId }) => mergeSwarmAgentChanges(taskId, agentId),
    askDecision: async (decision) => {
      const task = await apiRequest<SwarmTaskRecord>(`/api/swarm/tasks/${taskId}/decision`, {
        method: "POST",
        body: JSON.stringify({ decision }),
      });
      emit(taskId, { type: "task.updated", task });
      return { status: "waiting_for_user_decision" };
    },
    completeTask: async ({ summary }) => {
      const task = await apiRequest<SwarmTaskRecord>(`/api/swarm/tasks/${taskId}/complete`, {
        method: "POST",
        body: JSON.stringify({ summary }),
      });
      emit(taskId, { type: "task.updated", task });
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
  emit(task.id, { type: "task.updated", task });
  const clarifyPrompt = [
    `你是本次多 Agent 协作的主控（Coordinator）。用户初始目标：\n${task.goal}`,
    `工作区路径：${task.workspacePath}`,
    `执行中决策模式：${task.decisionMode === "user" ? "由用户决策" : "由 Coordinator 自行处理"}`,
    "你可以先使用只读工具（list_directory / read_file / search_files）快速查看工作区现状，然后判断是否存在关键遗漏信息：若有，请调用 ask_clarifying_questions 向用户提出简洁、带可点选选项的问题；若信息已经明确，请直接调用 propose_plan 输出结构化执行方案。",
  ].join("\n\n");
  active.mailbox.enqueue(clarifyPrompt, "clarifying");
  return task;
}

export async function askSwarmQuestions(taskId: string, questions: SwarmClarifyingQuestion[]): Promise<SwarmTaskRecord> {
  const task = await apiRequest<SwarmTaskRecord>(`/api/swarm/tasks/${taskId}/questions`, {
    method: "POST",
    body: JSON.stringify({ questions }),
  });
  emit(taskId, { type: "task.updated", task });
  return task;
}

export async function answerSwarmQuestions(taskId: string, answers: Record<string, unknown>): Promise<SwarmTaskRecord> {
  const task = await apiRequest<SwarmTaskRecord>(`/api/swarm/tasks/${taskId}/answers`, {
    method: "POST",
    body: JSON.stringify({ answers }),
  });
  const active = ensureActive(task);
  emit(taskId, { type: "task.updated", task });
  const lines = Object.entries(answers)
    .filter(([, v]) => v !== "" && v !== undefined && (!Array.isArray(v) || v.length > 0))
    .map(([k, v]) => `- ${k}: ${Array.isArray(v) ? v.join("、") : String(v)}`);
  active.mailbox.enqueue(
    `用户补充回复：\n${lines.join("\n") || "(无额外补充)"}\n\n若仍有必须确认的问题可继续调用 ask_clarifying_questions；否则请调用 propose_plan 给出最终执行方案。`,
    "clarifying",
  );
  return task;
}

export async function steerSwarmCoordinator(taskId: string, message: string): Promise<SwarmTaskRecord> {
  const content = message.trim();
  if (!content) return getSwarmTask(taskId);
  let task = await getSwarmTask(taskId);
  const active = ensureActive(task);
  if (task.pendingQuestions) {
    task = await apiRequest<SwarmTaskRecord>(`/api/swarm/tasks/${taskId}/answers`, {
      method: "POST",
      body: JSON.stringify({ answers: { message: content } }),
    });
    emit(taskId, { type: "task.updated", task });
  }
  const phase = ["running", "waiting_user"].includes(task.status) ? "running" : "clarifying";
  active.mailbox.enqueue(content, phase);
  return task;
}

export async function resolveSwarmDecision(taskId: string, resolution: Record<string, unknown>): Promise<SwarmTaskRecord> {
  const task = await apiRequest<SwarmTaskRecord>(`/api/swarm/tasks/${taskId}/decision/resolve`, {
    method: "POST",
    body: JSON.stringify({ resolution }),
  });
  const active = ensureActive(task);
  emit(taskId, { type: "task.updated", task });
  active.mailbox.enqueue(`用户已作出决策：\n${JSON.stringify(resolution, null, 2)}\n\n请继续推进后续任务。`, "running");
  return task;
}

export async function proposeSwarmPlan(taskId: string, plan: SwarmPlan): Promise<SwarmTaskRecord> {
  const task = await apiRequest<SwarmTaskRecord>(`/api/swarm/tasks/${taskId}/plan`, {
    method: "POST",
    body: JSON.stringify({ plan }),
  });
  emit(taskId, { type: "task.updated", task });
  return task;
}

export async function confirmSwarmPlan(taskId: string): Promise<SwarmTaskRecord> {
  const current = await getSwarmTask(taskId);
  const baseTree = await getWorkspaceManager().captureTree(current.workspacePath);
  const task = await apiRequest<SwarmTaskRecord>(`/api/swarm/tasks/${taskId}/confirm`, {
    method: "POST",
    body: JSON.stringify({ baseTree }),
  });
  const active = ensureActive(task);
  active.cancelled = false;
  active.mailbox.reopen();
  emit(taskId, { type: "task.updated", task });
  active.mailbox.enqueue(
    "用户已确认执行方案，现在进入并行画布执行阶段。请按方案调用 spawn_agent 并行派发独立子任务（每个子 Agent 在独立工作区沙箱中运行），收到子 Agent 完成回传后调用 merge_agent_changes 合并变更，全部验收完成后调用 complete_task 输出最终总结。",
    "running",
  );
  return task;
}

function launchWorkerTurn(
  task: SwarmTaskRecord,
  agent: SwarmAgentRecord,
  prompt: string,
  baseTree: string,
  sandboxPath: string,
): void {
  if (!agent.conversationId) return;
  const active = ensureActive(task);
  const { turnId } = startTurn({
    threadId: agent.conversationId,
    content: prompt,
    modelId: agent.modelId ?? undefined,
    executionContext: { ownerId: agent.id, workspacePath: sandboxPath, isHost: false },
  });
  active.turns.set(agent.id, { agentId: agent.id, turnId, conversationId: agent.conversationId, sandboxPath });
  const unsub = bindTurnTelemetry(task.id, agent.id, turnId);

  void (async () => {
    let conv: Awaited<ReturnType<typeof waitForTurn>> | undefined;
    let turnError: unknown;
    try {
      conv = await waitForTurn(turnId);
    } catch (err) {
      turnError = err;
    } finally {
      unsub();
      active.turns.delete(agent.id);
      const prevTel = active.telemetry.get(agent.id) ?? {};
      active.telemetry.set(agent.id, { ...prevTel, activeTool: null, activeTarget: null });
      emit(task.id, { type: "agent.telemetry", taskId: task.id, agentId: agent.id, telemetry: active.telemetry.get(agent.id)! });
      if (agent.needsBrowser && agent.conversationId) closeBrowserSession?.(agent.conversationId);
    }

    if (turnError !== undefined) {
      const status = active.cancelled ? "cancelled" : "failed";
      const failed = await patchAgentStatus(agent.id, { status, errorCode: String(turnError) });
      if (failed) emit(task.id, { type: "agent.updated", agent: failed });
      if (!active.cancelled && agent.parentAgentId) {
        emit(task.id, { type: "edge.pulse", taskId: task.id, fromAgentId: agent.id, toAgentId: agent.parentAgentId, direction: "return", label: "failed" });
        active.mailbox.enqueue(`子 Agent「${agent.role}」(${agent.id}) 执行失败：${String(turnError)}`, "running");
      }
      return;
    }

    const afterTree = await getWorkspaceManager().captureTree(sandboxPath, task.workspacePath).catch(() => baseTree);
    const changedFiles = afterTree !== baseTree
      ? await getWorkspaceManager().diffTrees(task.workspacePath, baseTree, afterTree).catch(() => [])
      : [];
    const lastMsg = [...(conv?.messages ?? [])].reverse().find((m) => m.role === "assistant");
    const summary = lastMsg?.content ?? "";
    const done = await patchAgentStatus(agent.id, { status: "completed", afterTree, changedFiles, summary });
    if (done) emit(task.id, { type: "agent.updated", agent: done });

    if (!active.cancelled) {
      if (agent.parentAgentId) {
        emit(task.id, {
          type: "edge.pulse",
          taskId: task.id,
          fromAgentId: agent.id,
          toAgentId: agent.parentAgentId,
          direction: "return",
          label: changedFiles.length > 0 ? `${changedFiles.length} files` : "done",
        });
      }
      active.mailbox.enqueue(
        `子 Agent「${agent.role}」(${agent.id}) 已完成。\n改动文件数：${changedFiles.length}\n结果摘要：\n${summary || "(无文本输出)"}`,
        "running",
      );
    }
  })();
}

export async function spawnSwarmWorker(
  taskId: string,
  parentAgentId: string,
  input: { role: string; prompt: string; modelId?: string; needsBrowser?: boolean },
): Promise<SwarmAgentRecord> {
  const task = await getSwarmTask(taskId);
  ensureActive(task);
  const baseTree = task.baseTree || (await getWorkspaceManager().captureTree(task.workspacePath));
  const agent = await apiRequest<SwarmAgentRecord>(`/api/swarm/tasks/${taskId}/agents`, {
    method: "POST",
    body: JSON.stringify({ ...input, parentAgentId, baseTree }),
  });
  const sandboxPath = sandboxDirFor(taskId, agent.id);
  await getWorkspaceManager().createSandbox(task.workspacePath, baseTree, sandboxPath);
  const updated = (await patchAgentStatus(agent.id, { sandboxPath, status: "running" })) ?? { ...agent, sandboxPath, status: "running" as const };
  emit(taskId, { type: "agent.updated", agent: updated });
  emit(taskId, { type: "edge.pulse", taskId, fromAgentId: parentAgentId, toAgentId: updated.id, direction: "dispatch", label: updated.role });

  launchWorkerTurn(task, updated, updated.prompt, baseTree, sandboxPath);
  return updated;
}

export async function sendSwarmWorkerMessage(
  taskId: string,
  agentId: string,
  message: string,
  fromAgentId?: string,
): Promise<void> {
  const content = message.trim();
  if (!content) return;
  const task = await getSwarmTask(taskId);
  const agent = task.agents.find((a) => a.id === agentId);
  if (!agent?.conversationId) throw new Error("agent_not_found");
  if (fromAgentId) {
    emit(taskId, { type: "edge.pulse", taskId, fromAgentId, toAgentId: agent.id, direction: "dispatch" });
  }
  const runningTurn = activeThreadTurn(agent.conversationId);
  if (runningTurn) {
    void waitForTurn(runningTurn)?.catch(() => undefined).finally(() => {
      const sandboxPath = agent.sandboxPath || sandboxDirFor(taskId, agent.id);
      const baseTree = agent.baseTree || task.baseTree;
      launchWorkerTurn(task, agent, content, baseTree, sandboxPath);
    });
    return;
  }
  const sandboxPath = agent.sandboxPath || sandboxDirFor(taskId, agent.id);
  const baseTree = agent.baseTree || task.baseTree || (await getWorkspaceManager().captureTree(task.workspacePath));
  const reopened = await patchAgentStatus(agent.id, { status: "running" });
  if (reopened) emit(taskId, { type: "agent.updated", agent: reopened });
  launchWorkerTurn(task, reopened ?? agent, content, baseTree, sandboxPath);
}

export async function stopSwarmAgent(taskId: string, agentId: string): Promise<SwarmAgentRecord | null> {
  const active = activeTasks.get(taskId);
  const turn = active?.turns.get(agentId);
  if (turn) {
    await interruptTurn(turn.turnId).catch(() => undefined);
    closeBrowserSession?.(turn.conversationId);
    active?.turns.delete(agentId);
  }
  const updated = await patchAgentStatus(agentId, { status: "cancelled" });
  if (updated) emit(taskId, { type: "agent.updated", agent: updated });
  return updated;
}

export async function mergeSwarmAgentChanges(taskId: string, agentId: string) {
  const task = await getSwarmTask(taskId);
  const agent = task.agents.find((a) => a.id === agentId);
  if (!agent || !agent.afterTree || !agent.baseTree) return { merged: true, changedFiles: [] };
  const result = await getWorkspaceManager().mergeToMain(task.workspacePath, agent.baseTree, agent.afterTree);
  if (result.merged) {
    const updated = await patchAgentStatus(agentId, { merged: true });
    if (updated) emit(taskId, { type: "agent.updated", agent: updated });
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
    active.mailbox.close();
    for (const turn of active.turns.values()) {
      await interruptTurn(turn.turnId).catch(() => undefined);
      closeBrowserSession?.(turn.conversationId);
      if (turn.sandboxPath) await getWorkspaceManager().removeSandbox(turn.sandboxPath).catch(() => undefined);
    }
    active.turns.clear();
  }
  const task = await apiRequest<SwarmTaskRecord>(`/api/swarm/tasks/${taskId}/stop`, { method: "POST" });
  emit(taskId, { type: "task.updated", task });
  return task;
}
