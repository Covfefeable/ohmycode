import { defineToolPlugin } from "@ohmycode/agent-runtime";
import type { ToolCall, ToolDefinition, ToolPlugin } from "@ohmycode/tool-contracts";
import type { SwarmClarifyingQuestion, SwarmDecisionMode, SwarmDecisionRequest, SwarmPlan } from "./types.js";

export type SwarmToolHandlers = {
  askQuestions(questions: SwarmClarifyingQuestion[]): Promise<unknown>;
  proposePlan(plan: SwarmPlan): Promise<unknown>;
  spawnAgent(input: { role: string; prompt: string; modelId?: string; needsBrowser?: boolean }): Promise<unknown>;
  sendAgentMessage(input: { agentId: string; message: string }): Promise<unknown>;
  stopAgent(input: { agentId: string }): Promise<unknown>;
  mergeAgentChanges(input: { agentId: string }): Promise<unknown>;
  askDecision(decision: SwarmDecisionRequest): Promise<unknown>;
  completeTask(input: { summary: string }): Promise<unknown>;
};

const CLARIFY_DEFINITIONS: ToolDefinition[] = [
  {
    name: "ask_clarifying_questions",
    description: "Ask the user structured multiple-choice questions to clarify missing requirements before proposing a plan.",
    inputSchema: {
      type: "object",
      properties: {
        questions: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              question: { type: "string" },
              options: { type: "array", items: { type: "string" } },
              multiSelect: { type: "boolean" },
            },
            required: ["id", "question", "options"],
          },
        },
      },
      required: ["questions"],
    },
  },
  {
    name: "propose_plan",
    description: "Present the final execution plan to the user for approval before launching parallel worker agents.",
    inputSchema: {
      type: "object",
      properties: {
        summary: { type: "string" },
        steps: { type: "array", items: { type: "string" } },
      },
      required: ["summary", "steps"],
    },
  },
];

const EXECUTION_DEFINITIONS: ToolDefinition[] = [
  {
    name: "spawn_agent",
    description: "Spawn a parallel worker agent in an isolated workspace sandbox. Non-blocking; returns agentId immediately.",
    inputSchema: {
      type: "object",
      properties: {
        role: { type: "string", description: "Short role title, e.g. 'Backend API' or 'UI Verification'." },
        prompt: { type: "string", description: "Self-contained instructions and completion criteria for this worker." },
        modelId: { type: "string", description: "Optional model configuration UUID." },
        needsBrowser: { type: "boolean", description: "Whether this worker needs its own isolated browser tab." },
      },
      required: ["role", "prompt"],
    },
  },
  {
    name: "send_agent_message",
    description: "Send follow-up instructions to an existing worker agent, reusing its conversation context.",
    inputSchema: {
      type: "object",
      properties: {
        agentId: { type: "string" },
        message: { type: "string" },
      },
      required: ["agentId", "message"],
    },
  },
  {
    name: "stop_agent",
    description: "Stop a running worker agent and release its sandbox and browser tab.",
    inputSchema: {
      type: "object",
      properties: { agentId: { type: "string" } },
      required: ["agentId"],
    },
  },
  {
    name: "merge_agent_changes",
    description: "Three-way merge a completed worker agent's sandbox changes back into the main workspace.",
    inputSchema: {
      type: "object",
      properties: { agentId: { type: "string" } },
      required: ["agentId"],
    },
  },
  {
    name: "complete_task",
    description: "Finish the swarm task and present the final summary to the user.",
    inputSchema: {
      type: "object",
      properties: { summary: { type: "string" } },
      required: ["summary"],
    },
  },
];

const USER_DECISION_DEFINITION: ToolDefinition = {
  name: "ask_user_decision",
  description: "Pause execution and ask the user to decide on a merge conflict or architectural trade-off.",
  inputSchema: {
    type: "object",
    properties: {
      title: { type: "string" },
      description: { type: "string" },
      options: { type: "array", items: { type: "string" } },
    },
    required: ["title", "options"],
  },
};

export function createSwarmCoordinatorPlugin(
  phase: "clarifying" | "running",
  decisionMode: SwarmDecisionMode,
  handlers: SwarmToolHandlers,
): ToolPlugin {
  const definitions = phase === "clarifying"
    ? CLARIFY_DEFINITIONS
    : decisionMode === "user"
      ? [...EXECUTION_DEFINITIONS, USER_DECISION_DEFINITION]
      : EXECUTION_DEFINITIONS;

  return defineToolPlugin({
    id: "swarm-coordinator",
    definitions,
    execute: async (call: ToolCall) => {
      const args = call.arguments as Record<string, unknown>;
      if (call.tool === "ask_clarifying_questions") {
        return handlers.askQuestions((args.questions as SwarmClarifyingQuestion[]) ?? []);
      }
      if (call.tool === "propose_plan") {
        return handlers.proposePlan({ summary: String(args.summary ?? ""), steps: (args.steps as string[]) ?? [] });
      }
      if (call.tool === "spawn_agent") {
        return handlers.spawnAgent({
          role: String(args.role ?? ""),
          prompt: String(args.prompt ?? ""),
          modelId: args.modelId ? String(args.modelId) : undefined,
          needsBrowser: Boolean(args.needsBrowser),
        });
      }
      if (call.tool === "send_agent_message") {
        return handlers.sendAgentMessage({ agentId: String(args.agentId ?? ""), message: String(args.message ?? "") });
      }
      if (call.tool === "stop_agent") {
        return handlers.stopAgent({ agentId: String(args.agentId ?? "") });
      }
      if (call.tool === "merge_agent_changes") {
        return handlers.mergeAgentChanges({ agentId: String(args.agentId ?? "") });
      }
      if (call.tool === "ask_user_decision") {
        return handlers.askDecision({
          title: String(args.title ?? ""),
          description: args.description ? String(args.description) : undefined,
          options: (args.options as string[]) ?? [],
        });
      }
      if (call.tool === "complete_task") {
        return handlers.completeTask({ summary: String(args.summary ?? "") });
      }
      throw new Error(`unknown_swarm_tool:${call.tool}`);
    },
  });
}
