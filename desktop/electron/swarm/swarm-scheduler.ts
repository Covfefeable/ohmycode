import path from "node:path";
import { stat } from "node:fs/promises";
import { app, dialog } from "electron";
import { ApiError, apiRequest } from "../api/api-client.js";
import { SwarmWorkspaceManager } from "../files/swarm-workspace.js";
import { interruptTurn, startTurn, subscribeTurn, waitForTurn } from "../runtime/desktop-runtime-host.js";
import type { SwarmToolHandlers } from "./swarm-plugin.js";
import type {
  CreateSwarmTaskInput,
  SwarmAgentRecord,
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
  listeners: Set<(event: SwarmStreamEvent) => void>;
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

function ensureActive(task: SwarmTaskRecord): ActiveTask {
  let state = activeTasks.get(task.id);
  if (!state) {
    state = { taskId: task.id, workspacePath: task.workspacePath, turns: new Map(), listeners: new Set(), cancelled: false };
    activeTasks.set(task.id, state);
  }
  return state;
}

function emit(taskId: string, event: SwarmStreamEvent): void {
  const state = activeTasks.get(taskId);
  if (!state) return;
  for (const listener of state.listeners) listener(event);
}

export function subscribeSwarmTask(taskId: string, listener: (event: SwarmStreamEvent) => void): () => void {
  let state = activeTasks.get(taskId);
  if (!state) {
    state = { taskId, workspacePath: "", turns: new Map(), listeners: new Set(), cancelled: false };
    activeTasks.set(taskId, state);
  }
  state.listeners.add(listener);
  return () => { state?.listeners.delete(listener); };
}

export const listSwarmTasks = (): Promise<SwarmTaskRecord[]> => apiRequest("/api/swarm/tasks");
export const getSwarmTask = (taskId: string): Promise<SwarmTaskRecord> => apiRequest(`/api/swarm/tasks/${taskId}`);
export const deleteSwarmTask = (taskId: string): Promise<void> => apiRequest(`/api/swarm/tasks/${taskId}`, { method: "DELETE" });

export async function selectSwarmWorkspace(): Promise<string | null> {
  const result = await dialog.showOpenDialog({ properties: ["openDirectory"] });
  return result.canceled || !result.filePaths[0] ? null : path.resolve(result.filePaths[0]);
}

function coordinatorOf(task: SwarmTaskRecord): SwarmAgentRecord | undefined {
  return task.agents.find((a) => a.isCoordinator);
}

function runCoordinatorTurn(task: SwarmTaskRecord, prompt: string, phase: "clarifying" | "running"): void {
  const coordinator = coordinatorOf(task);
  if (!coordinator?.conversationId) return;
  const active = ensureActive(task);
  const { turnId } = startTurn({
    threadId: coordinator.conversationId,
    content: prompt,
    modelId: task.coordinatorModelId ?? undefined,
    reasoningEffort: task.reasoningEffort || undefined,
    executionContext: {
      ownerId: coordinator.id,
      workspacePath: task.workspacePath,
      isHost: true,
      swarm: { taskId: task.id, phase },
    },
  });
  active.turns.set(coordinator.id, { agentId: coordinator.id, turnId, conversationId: coordinator.conversationId });
  const unsub = subscribeTurn(turnId, (event) => {
    if (event.type === "item.started" && event.item.kind === "tool") {
      emit(task.id, { type: "agent.activity", taskId: task.id, agentId: coordinator.id, tool: event.item.tool, status: "running" });
    }
  });
  void waitForTurn(turnId)?.finally(() => {
    unsub();
    active.turns.delete(coordinator.id);
  });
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
      const task = await getSwarmTask(taskId);
      const agent = task.agents.find((a) => a.id === agentId);
      if (!agent?.conversationId) throw new Error("agent_not_found");
      startTurn({
        threadId: agent.conversationId,
        content: message,
        modelId: agent.modelId ?? undefined,
        executionContext: { ownerId: agent.id, workspacePath: agent.sandboxPath || task.workspacePath, isHost: false },
      });
      return { sent: true, agentId };
    },
    stopAgent: async ({ agentId }) => {
      const active = activeTasks.get(taskId);
      const turn = active?.turns.get(agentId);
      if (turn) {
        await interruptTurn(turn.turnId).catch(() => undefined);
        closeBrowserSession?.(turn.conversationId);
        active?.turns.delete(agentId);
      }
      const updated = await apiRequest<SwarmAgentRecord>(`/api/swarm/agents/${agentId}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "cancelled" }),
      });
      emit(taskId, { type: "agent.updated", agent: updated });
      return { stopped: true, agentId };
    },
    mergeAgentChanges: ({ agentId }) => mergeSwarmAgentChanges(taskId, agentId),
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
  ensureActive(task);
  emit(task.id, { type: "task.updated", task });
  const clarifyPrompt = [
    `你是本次多 Agent 协作的 Coordinator。用户目标：\n${task.goal}`,
    `工作区：${task.workspacePath}`,
    `中间决策模式：${task.decisionMode === "user" ? "由用户决策" : "由 Coordinator 自行处理"}`,
    "请先判断是否还有缺失的关键信息。如果有，调用 ask_clarifying_questions 向用户提出带可点选选项的问题；如果信息已充分，直接调用 propose_plan 输出具体执行方案。",
  ].join("\n\n");
  runCoordinatorTurn(task, clarifyPrompt, "clarifying");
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
  emit(taskId, { type: "task.updated", task });
  runCoordinatorTurn(
    task,
    `用户已回复澄清信息：\n${JSON.stringify(answers, null, 2)}\n\n如果仍有必须确认的问题，请继续调用 ask_clarifying_questions；否则调用 propose_plan 输出最终执行方案。`,
    "clarifying",
  );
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
  emit(taskId, { type: "task.updated", task });
  runCoordinatorTurn(
    task,
    `用户已确认执行方案，现在进入并行执行阶段。请使用 spawn_agent 并行派发独立子任务（每个子 Agent 拥有独立工作区沙箱，互不冲突），完成后使用 merge_agent_changes 合并变更，全部完成后调用 complete_task。`,
    "running",
  );
  return task;
}

export async function spawnSwarmWorker(
  taskId: string,
  parentAgentId: string,
  input: { role: string; prompt: string; modelId?: string; needsBrowser?: boolean },
): Promise<SwarmAgentRecord> {
  const task = await getSwarmTask(taskId);
  const active = ensureActive(task);
  const baseTree = task.baseTree || (await getWorkspaceManager().captureTree(task.workspacePath));
  const agent = await apiRequest<SwarmAgentRecord>(`/api/swarm/tasks/${taskId}/agents`, {
    method: "POST",
    body: JSON.stringify({ ...input, parentAgentId, baseTree }),
  });
  const sandboxPath = sandboxDirFor(taskId, agent.id);
  await getWorkspaceManager().createSandbox(task.workspacePath, baseTree, sandboxPath);
  const updated = await apiRequest<SwarmAgentRecord>(`/api/swarm/agents/${agent.id}`, {
    method: "PATCH",
    body: JSON.stringify({ sandboxPath, status: "running" }),
  });
  emit(taskId, { type: "agent.updated", agent: updated });

  if (updated.conversationId) {
    const { turnId } = startTurn({
      threadId: updated.conversationId,
      content: updated.prompt,
      modelId: updated.modelId ?? undefined,
      executionContext: { ownerId: updated.id, workspacePath: sandboxPath, isHost: false },
    });
    active.turns.set(updated.id, { agentId: updated.id, turnId, conversationId: updated.conversationId, sandboxPath });
    const unsub = subscribeTurn(turnId, (event) => {
      if (event.type === "item.started" && event.item.kind === "tool") {
        emit(taskId, { type: "agent.activity", taskId, agentId: updated.id, tool: event.item.tool, status: "running" });
      }
    });
    void waitForTurn(turnId)
      ?.then(async (conv) => {
        unsub();
        active.turns.delete(updated.id);
        const afterTree = await getWorkspaceManager().captureTree(sandboxPath, task.workspacePath);
        const changedFiles = await getWorkspaceManager().diffTrees(task.workspacePath, baseTree, afterTree);
        const lastMsg = [...(conv?.messages ?? [])].reverse().find((m) => m.role === "assistant");
        const done = await apiRequest<SwarmAgentRecord>(`/api/swarm/agents/${updated.id}`, {
          method: "PATCH",
          body: JSON.stringify({ status: "completed", afterTree, changedFiles, summary: lastMsg?.content ?? "" }),
        });
        emit(taskId, { type: "agent.updated", agent: done });
        if (updated.needsBrowser && updated.conversationId) closeBrowserSession?.(updated.conversationId);
        if (!active.cancelled) {
          const latestTask = await getSwarmTask(taskId);
          if (latestTask.status === "running") {
            runCoordinatorTurn(
              latestTask,
              `子 Agent「${done.role}」(${done.id}) 已完成。\n改动文件数：${changedFiles.length}\n摘要：${done.summary || "(无)"}`,
              "running",
            );
          }
        }
      })
      .catch(async (err) => {
        unsub();
        active.turns.delete(updated.id);
        const failed = await apiRequest<SwarmAgentRecord>(`/api/swarm/agents/${updated.id}`, {
          method: "PATCH",
          body: JSON.stringify({ status: active.cancelled ? "cancelled" : "failed", errorCode: String(err) }),
        });
        emit(taskId, { type: "agent.updated", agent: failed });
        if (updated.needsBrowser && updated.conversationId) closeBrowserSession?.(updated.conversationId);
      });
  }
  return updated;
}

export async function mergeSwarmAgentChanges(taskId: string, agentId: string) {
  const task = await getSwarmTask(taskId);
  const agent = task.agents.find((a) => a.id === agentId);
  if (!agent || !agent.afterTree || !agent.baseTree) return { merged: true, changedFiles: [] };
  const result = await getWorkspaceManager().mergeToMain(task.workspacePath, agent.baseTree, agent.afterTree);
  if (result.merged) {
    const updated = await apiRequest<SwarmAgentRecord>(`/api/swarm/agents/${agentId}`, {
      method: "PATCH",
      body: JSON.stringify({ merged: true }),
    });
    emit(taskId, { type: "agent.updated", agent: updated });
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
