import type { CapabilityScope, DesktopExecutionContext } from "../runtime/types.js";
import { swarmInstructions } from "./instructions.js";
import { createSwarmCoordinatorPlugin, createSwarmWorkerPlugin, type SwarmToolHandlers } from "./swarm-plugin.js";
import type { SwarmDecisionMode } from "./types.js";

type Input = {
  conversationId: string;
  workspacePath: string;
  capabilityScope: CapabilityScope;
  decisionMode: SwarmDecisionMode;
} & (
  | { role: "coordinator"; phase: "clarifying" | "running"; handlers: SwarmToolHandlers }
  | { role: "worker"; needsBrowser: boolean; sendMessage(message: string): Promise<unknown> }
);

/** Swarm owns role policy; the shared executor receives only executable configuration. */
export function swarmExecutionContext(input: Input): DesktopExecutionContext {
  const coordinator = input.role === "coordinator";
  return {
    projectId: input.conversationId,
    workspacePath: input.workspacePath,
    approvalPolicy: "allow",
    capabilityScope: input.capabilityScope,
    needsBrowser: coordinator ? false : input.needsBrowser,
    instructions: swarmInstructions({ isHost: coordinator, swarm: { decisionMode: input.decisionMode } }),
    extensionTools: [coordinator
      ? createSwarmCoordinatorPlugin(input.phase, input.decisionMode, input.handlers)
      : createSwarmWorkerPlugin(input.sendMessage)],
  };
}
