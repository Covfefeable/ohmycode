import type { SwarmFileChange } from "../files/swarm-workspace.js";

export type SwarmDecisionMode = "user" | "coordinator";

export type SwarmClarifyingQuestion = {
  id: string;
  question: string;
  options: string[];
  multiSelect?: boolean;
};

export type SwarmPlan = {
  summary: string;
  steps: string[];
};

export type SwarmDecisionRequest = {
  title: string;
  description?: string;
  options: string[];
};

export type SwarmAgentRecord = {
  id: string;
  taskId: string;
  parentAgentId: string | null;
  conversationId: string | null;
  role: string;
  prompt: string;
  isCoordinator: boolean;
  needsBrowser: boolean;
  modelId: string | null;
  status: "idle" | "running" | "waiting" | "completed" | "failed" | "cancelled";
  sandboxPath: string;
  baseTree: string;
  afterTree: string;
  changedFiles: SwarmFileChange[];
  merged: boolean;
  summary: string | null;
  errorCode: string | null;
  createdAt: string;
  completedAt: string | null;
};

export type SwarmEventRecord = {
  id: string;
  taskId: string;
  agentId: string | null;
  sequence: number;
  eventType: string;
  payload: Record<string, unknown>;
  createdAt: string;
};

export type SwarmTaskRecord = {
  id: string;
  projectId: string;
  workspacePath: string;
  title: string;
  goal: string;
  status: "clarifying" | "ready_to_run" | "running" | "waiting_user" | "completed" | "failed" | "cancelled";
  coordinatorModelId: string | null;
  reasoningEffort: string;
  decisionMode: SwarmDecisionMode;
  enabledSkillIds: string[];
  enabledMcpIds: string[];
  maxConcurrency: number;
  plan: SwarmPlan | null;
  pendingQuestions: SwarmClarifyingQuestion[] | null;
  pendingDecision: SwarmDecisionRequest | null;
  baseTree: string;
  summary: string | null;
  errorCode: string | null;
  agents: SwarmAgentRecord[];
  events?: SwarmEventRecord[];
  createdAt: string;
  updatedAt: string;
};

export type CreateSwarmTaskInput = {
  goal: string;
  workspacePath: string;
  title?: string;
  coordinatorModelId?: string | null;
  reasoningEffort?: string;
  decisionMode: SwarmDecisionMode;
  enabledSkillIds: string[];
  enabledMcpIds: string[];
  maxConcurrency?: number;
};

export type SwarmAgentTelemetry = {
  activeTool?: string | null;
  activeTarget?: string | null;
  reasoningSnippet?: string;
  recentTools?: string[];
  usedTokens?: number;
  startedAt?: string;
};

export type SwarmStreamEvent =
  | { type: "task.updated"; task: SwarmTaskRecord }
  | { type: "agent.updated"; agent: SwarmAgentRecord }
  | { type: "agent.telemetry"; taskId: string; agentId: string; telemetry: SwarmAgentTelemetry }
  | { type: "edge.pulse"; taskId: string; fromAgentId: string; toAgentId: string; direction: "dispatch" | "return"; label?: string }
  | { type: "task.error"; taskId: string; error: string };
