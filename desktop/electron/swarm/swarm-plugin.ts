import { defineToolPlugin } from "@ohmycode/agent-runtime";
import type { ToolCall, ToolDefinition, ToolPlugin } from "@ohmycode/tool-contracts";
import type { SwarmClarifyingQuestion, SwarmDecisionMode, SwarmDecisionRequest, SwarmPlan } from "./types.js";

type ObjectSpec<T> = {
  schema: Record<string, unknown>;
  parse(raw: Record<string, unknown>): T;
};

type FieldDef<V> = [NonNullable<V>] extends [string]
  ? { kind: "string"; optional?: undefined extends V ? true : false; description?: string }
  : [NonNullable<V>] extends [boolean]
    ? { kind: "boolean"; optional?: undefined extends V ? true : false; description?: string }
    : [NonNullable<V>] extends [string[]]
      ? { kind: "string_array"; optional?: undefined extends V ? true : false; description?: string }
      : [NonNullable<V>] extends [Array<infer Item>]
        ? { kind: "object_array"; item: ObjectSpec<Item>; optional?: undefined extends V ? true : false; description?: string }
        : never;

type RuntimeFieldDef =
  | { kind: "string" | "boolean" | "string_array"; optional?: boolean; description?: string }
  | { kind: "object_array"; item: ObjectSpec<unknown>; optional?: boolean; description?: string };

function defineObjectSpec<T extends Record<string, unknown>>(
  fields: { [K in keyof Required<T>]: FieldDef<T[K]> },
): ObjectSpec<T> {
  const entries = Object.entries(fields) as Array<[string, RuntimeFieldDef]>;
  const properties: Record<string, unknown> = {};
  const required: string[] = [];

  for (const [key, def] of entries) {
    const desc = def.description ? { description: def.description } : {};
    if (def.kind === "string") properties[key] = { type: "string", ...desc };
    else if (def.kind === "boolean") properties[key] = { type: "boolean", ...desc };
    else if (def.kind === "string_array") properties[key] = { type: "array", items: { type: "string" }, ...desc };
    else if (def.kind === "object_array") properties[key] = { type: "array", items: def.item.schema, ...desc };
    if (!def.optional) required.push(key);
  }

  return {
    schema: { type: "object", properties, ...(required.length > 0 ? { required } : {}) },
    parse(raw: Record<string, unknown>): T {
      const out: Record<string, unknown> = {};
      for (const [key, def] of entries) {
        const val = raw[key];
        if (val === undefined || val === null) {
          if (def.optional) continue;
          if (def.kind === "string") out[key] = "";
          else if (def.kind === "boolean") out[key] = false;
          else out[key] = [];
          continue;
        }
        if (def.kind === "string") out[key] = String(val);
        else if (def.kind === "boolean") out[key] = Boolean(val);
        else if (def.kind === "string_array") out[key] = Array.isArray(val) ? val.map(String) : [];
        else if (def.kind === "object_array") {
          out[key] = Array.isArray(val)
            ? val.map((entry) => def.item.parse((entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>))
            : [];
        }
      }
      return out as T;
    },
  };
}

const QUESTION_SPEC = defineObjectSpec<SwarmClarifyingQuestion>({
  id: { kind: "string" },
  question: { kind: "string" },
  options: { kind: "string_array" },
  multiSelect: { kind: "boolean", optional: true },
});

const PLAN_SPEC = defineObjectSpec<SwarmPlan>({
  summary: { kind: "string" },
  steps: { kind: "string_array" },
});

const DECISION_SPEC = defineObjectSpec<SwarmDecisionRequest>({
  title: { kind: "string" },
  description: { kind: "string", optional: true },
  options: { kind: "string_array" },
});

type ToolScope = "clarifying" | "running" | "user_decision";

type ToolEntry<Input extends Record<string, unknown>> = {
  scope: ToolScope;
  description: string;
  spec: ObjectSpec<Input>;
};

function tool<Input extends Record<string, unknown>>(
  scope: ToolScope,
  description: string,
  spec: ObjectSpec<Input>,
): ToolEntry<Input> {
  return { scope, description, spec };
}

const TOOL_TABLE = {
  ask_clarifying_questions: tool(
    "clarifying",
    "Ask the user structured multiple-choice questions to clarify missing requirements before proposing a plan.",
    defineObjectSpec<{ questions: SwarmClarifyingQuestion[] }>({
      questions: { kind: "object_array", item: QUESTION_SPEC },
    }),
  ),
  propose_plan: tool(
    "clarifying",
    "Present the final execution plan to the user for approval before launching parallel worker agents.",
    PLAN_SPEC,
  ),
  spawn_agent: tool(
    "running",
    "Spawn a parallel worker agent in an isolated workspace sandbox. Non-blocking; returns agentId immediately or concurrency_limit_reached when maxConcurrency is full.",
    defineObjectSpec<{ role: string; prompt: string; modelId?: string; needsBrowser?: boolean }>({
      role: { kind: "string", description: "Short role title, e.g. 'Backend API' or 'UI Verification'." },
      prompt: { kind: "string", description: "Self-contained instructions and completion criteria for this worker." },
      modelId: { kind: "string", optional: true, description: "Optional model configuration UUID." },
      needsBrowser: { kind: "boolean", optional: true, description: "Whether this worker needs its own isolated browser tab." },
    }),
  ),
  list_agents: tool(
    "running",
    "Read-only worker snapshots including elapsed time, Runtime Item and tool counts, active tools and recent activity. Item count is not model-request count. Poll approximately every 20 seconds while waiting; unchanged activity alone does not imply failure.",
    defineObjectSpec<{ agentId?: string }>({
      agentId: { kind: "string", optional: true, description: "Optional worker agent ID filter." },
    }),
  ),
  send_agent_message: tool(
    "running",
    "Send guidance to a live worker without interrupting its Turn or tools. Refuses to restart completed, cancelled, or failed workers.",
    defineObjectSpec<{ agentId: string; message: string }>({
      agentId: { kind: "string" },
      message: { kind: "string" },
    }),
  ),
  stop_agent: tool(
    "running",
    "Stop a running worker agent and release its sandbox and browser tab.",
    defineObjectSpec<{ agentId: string }>({
      agentId: { kind: "string" },
    }),
  ),
  merge_agent_changes: tool(
    "running",
    "Three-way merge a completed worker agent's sandbox changes back into the main workspace.",
    defineObjectSpec<{ agentId: string }>({
      agentId: { kind: "string" },
    }),
  ),
  ask_user_decision: tool(
    "user_decision",
    "Pause execution and ask the user to decide on a merge conflict or architectural trade-off.",
    DECISION_SPEC,
  ),
  complete_task: tool(
    "running",
    "Finish the swarm task and present the final summary to the user.",
    defineObjectSpec<{ summary: string }>({
      summary: { kind: "string" },
    }),
  ),
} as const;

export type SwarmToolName = keyof typeof TOOL_TABLE;
type ToolPayload<K extends SwarmToolName> = typeof TOOL_TABLE[K] extends ToolEntry<infer P> ? P : never;

export type SwarmToolHandlers = {
  [K in SwarmToolName]: (input: ToolPayload<K>, call?: ToolCall) => Promise<unknown>;
};

export function createSwarmWorkerPlugin(send: (message: string) => Promise<unknown>): ToolPlugin {
  const spec = defineObjectSpec<{ message: string }>({ message: { kind: "string" } });
  return defineToolPlugin({
    id: "swarm-worker",
    definitions: [{
      name: "send_agent_message",
      description: "Send an intermediate answer, progress report, or question to your coordinator. Delivery is guidance: neither Turn is interrupted and your task remains running. Continue working after the tool returns; final completion is reported separately.",
      inputSchema: spec.schema,
    }],
    execute: async (call: ToolCall) => {
      if (call.tool !== "send_agent_message") throw new Error(`unknown_swarm_tool:${call.tool}`);
      return send(spec.parse((call.arguments ?? {}) as Record<string, unknown>).message);
    },
  });
}

export function createSwarmCoordinatorPlugin(
  phase: "clarifying" | "running",
  decisionMode: SwarmDecisionMode,
  handlers: SwarmToolHandlers,
): ToolPlugin {
  const allowedScopes = new Set<ToolScope>(
    phase === "clarifying"
      ? ["clarifying"]
      : decisionMode === "user"
        ? ["running", "user_decision"]
        : ["running"],
  );

  const activeTools = new Map<SwarmToolName, (typeof TOOL_TABLE)[SwarmToolName]>();
  const definitions: ToolDefinition[] = [];

  for (const [name, entry] of Object.entries(TOOL_TABLE) as Array<[SwarmToolName, (typeof TOOL_TABLE)[SwarmToolName]]>) {
    if (!allowedScopes.has(entry.scope)) continue;
    activeTools.set(name, entry);
    definitions.push({
      name,
      description: entry.description,
      inputSchema: entry.spec.schema,
    });
  }

  return defineToolPlugin({
    id: "swarm-coordinator",
    definitions,
    execute: async (call: ToolCall) => {
      const name = call.tool as SwarmToolName;
      const entry = activeTools.get(name);
      if (!entry) throw new Error(`unknown_swarm_tool:${call.tool}`);
      const parsed = entry.spec.parse((call.arguments ?? {}) as Record<string, unknown>);
      const handler = handlers[name] as (input: unknown, call: ToolCall) => Promise<unknown>;
      return handler(parsed, call);
    },
  });
}
