export const SWARM_DECISION_MODES = ["user", "coordinator"] as const;
export type SwarmDecisionMode = (typeof SWARM_DECISION_MODES)[number];

export const INTAKE_TASK_STATUSES = ["clarifying", "ready_to_run"] as const;
export const TERMINAL_TASK_STATUSES = ["completed", "failed", "cancelled"] as const;
export const SWARM_TASK_STATUSES = [
  ...INTAKE_TASK_STATUSES,
  "running",
  "waiting_user",
  ...TERMINAL_TASK_STATUSES,
] as const;
export type SwarmTaskStatus = (typeof SWARM_TASK_STATUSES)[number];

export const TERMINAL_AGENT_STATUSES = ["completed", "failed", "cancelled"] as const;
export const SWARM_AGENT_STATUSES = [
  "idle",
  "running",
  "waiting",
  ...TERMINAL_AGENT_STATUSES,
] as const;
export type SwarmAgentStatus = (typeof SWARM_AGENT_STATUSES)[number];

const intakeTaskSet: ReadonlySet<string> = new Set(INTAKE_TASK_STATUSES);
const terminalTaskSet: ReadonlySet<string> = new Set(TERMINAL_TASK_STATUSES);
const terminalAgentSet: ReadonlySet<string> = new Set(TERMINAL_AGENT_STATUSES);

export const isIntakeTaskStatus = (status: string): boolean => intakeTaskSet.has(status);
export const isTerminalTaskStatus = (status: string): boolean => terminalTaskSet.has(status);
export const isTerminalAgentStatus = (status: string): boolean => terminalAgentSet.has(status);

export type SwarmFileOperation = "added" | "modified" | "deleted";

export type SwarmFileChange = {
  path: string;
  operation: SwarmFileOperation;
};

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

export type SwarmAgentTelemetry = {
  recentActivity?: import("./index.js").RuntimeItem[];
  lastActivityAt?: string;
  startedAt: string;
  activeTool: string | null;
  activeTarget: string | null;
  reasoningSnippet: string;
  recentTools: string[];
  usedTokens: number;
};
