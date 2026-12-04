import type { ProviderToolDefinition, ToolPlugin } from "@ohmycode/tool-contracts";

export type CapabilityScope = {
  enabledSkillIds: string[];
  enabledMcpIds: string[];
  preloadedTools: ProviderToolDefinition[];
  skillInstructions: string;
};

export type DesktopExecutionContext = {
  projectId: string;
  workspacePath?: string;
  approvalPolicy: "conversation" | "allow";
  needsBrowser?: boolean;
  capabilityScope?: CapabilityScope;
  instructions?: string;
  extensionTools?: ToolPlugin[];
};

/** Bound to one Turn by its owner, never selected through a global current mode. */
export type TurnLifecycle = {
  started?(): void;
  inputReceived?(inputId: string): void;
  settled?(completed: boolean): void;
};
