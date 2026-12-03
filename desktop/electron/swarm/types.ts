import type {
  SwarmAgentStatus,
  SwarmAgentTelemetry,
  SwarmClarifyingQuestion,
  SwarmDecisionMode,
  SwarmDecisionRequest,
  SwarmFileChange,
  SwarmPlan,
  SwarmTaskStatus,
} from "@ohmycode/protocol";

export {
  INTAKE_TASK_STATUSES,
  SWARM_AGENT_STATUSES,
  SWARM_DECISION_MODES,
  SWARM_TASK_STATUSES,
  TERMINAL_AGENT_STATUSES,
  TERMINAL_TASK_STATUSES,
  isIntakeTaskStatus,
  isTerminalAgentStatus,
  isTerminalTaskStatus,
} from "@ohmycode/protocol";

export type {
  SwarmAgentStatus,
  SwarmAgentTelemetry,
  SwarmClarifyingQuestion,
  SwarmDecisionMode,
  SwarmDecisionRequest,
  SwarmFileChange,
  SwarmPlan,
  SwarmTaskStatus,
};

export type SwarmAgentRecord = {
  id: string;
  taskId: string;
  parentAgentId: string | null;
  spawnBatchId?: string;
  conversationId: string | null;
  role: string;
  prompt: string;
  isCoordinator: boolean;
  needsBrowser: boolean;
  modelId: string | null;
  status: SwarmAgentStatus;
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
  status: SwarmTaskStatus;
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

export type SendWorkerMessageResult =
  | { sent: true; agentId: string }
  | { sent: false; code: "agent_already_finished"; status: SwarmAgentStatus; summary: string | null };

export type SwarmStreamEvent =
  | { type: "task.updated"; task: SwarmTaskRecord }
  | { type: "agent.updated"; agent: SwarmAgentRecord }
  | { type: "agent.telemetry"; taskId: string; agentId: string; telemetry: SwarmAgentTelemetry }
  | { type: "edge.pulse"; taskId: string; fromAgentId: string; toAgentId: string; direction: "dispatch" | "return"; label?: string }
  | { type: "task.error"; taskId: string; error: string };
