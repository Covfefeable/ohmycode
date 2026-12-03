import type { SwarmDecisionMode } from "@ohmycode/protocol";
import type { ProviderToolDefinition } from "@ohmycode/tool-contracts";

export type CapabilityScope = {
  enabledSkillIds: string[];
  enabledMcpIds: string[];
  preloadedTools: ProviderToolDefinition[];
  skillInstructions: string;
};

export type DesktopExecutionContext = {
  ownerId: string;
  workspacePath: string;
  isHost: boolean;
  needsBrowser?: boolean;
  capabilityScope?: CapabilityScope;
  swarm?: { taskId: string; phase: "clarifying" | "running"; decisionMode: SwarmDecisionMode };
};
