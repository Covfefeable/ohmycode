import type { RuntimeEvent } from "@ohmycode/protocol";
import { subscribeTurn } from "../runtime/desktop-runtime-host.js";
import type { SwarmAgentTelemetry, SwarmStreamEvent } from "./types.js";

const DELTA_COALESCE_MS = 100;

function compactToolResult(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(compactToolResult);
  if (!value || typeof value !== "object") return undefined;
  const result = value as Record<string, unknown>;
  return { isError: result.isError === true, error: typeof result.error === "string" ? result.error.slice(0, 200) : undefined, exitCode: result.exitCode };
}

function extractToolTarget(input: unknown): string | null {
  if (!input || typeof input !== "object") return null;
  const rec = input as Record<string, unknown>;
  for (const key of ["path", "role", "url", "command", "query", "agentId"]) {
    if (typeof rec[key] === "string" && rec[key]) {
      return rec[key].slice(0, 64);
    }
  }
  return null;
}

export function createInitialTelemetry(previous?: SwarmAgentTelemetry): SwarmAgentTelemetry {
  return {
    startedAt: new Date().toISOString(),
    recentActivity: previous?.recentActivity ?? [],
    activeTool: null,
    activeTarget: null,
    reasoningSnippet: previous?.reasoningSnippet ?? "",
    recentTools: previous?.recentTools ? [...previous.recentTools] : [],
    usedTokens: previous?.usedTokens ?? 0,
  };
}

export function clearActiveToolTelemetry(
  store: Map<string, SwarmAgentTelemetry>,
  taskId: string,
  agentId: string,
  emit: (taskId: string, event: SwarmStreamEvent) => void,
): void {
  const prev = store.get(agentId);
  if (!prev) return;
  const next: SwarmAgentTelemetry = { ...prev, activeTool: null, activeTarget: null };
  store.set(agentId, next);
  emit(taskId, { type: "agent.telemetry", taskId, agentId, telemetry: next });
}

export function bindTurnTelemetry(
  store: Map<string, SwarmAgentTelemetry>,
  taskId: string,
  agentId: string,
  turnId: string,
  emit: (taskId: string, event: SwarmStreamEvent) => void,
): () => void {
  let current = createInitialTelemetry(store.get(agentId));
  store.set(agentId, current);
  emit(taskId, { type: "agent.telemetry", taskId, agentId, telemetry: current });

  const reasoningIds = new Set<string>();
  let reasoningBuffer = "";
  let throttleTimer: ReturnType<typeof setTimeout> | null = null;
  let dirty = false;

  const flush = () => {
    if (throttleTimer !== null) {
      clearTimeout(throttleTimer);
      throttleTimer = null;
    }
    dirty = false;
    store.set(agentId, current);
    emit(taskId, { type: "agent.telemetry", taskId, agentId, telemetry: current });
  };

  const scheduleFlush = () => {
    dirty = true;
    if (throttleTimer !== null) return;
    throttleTimer = setTimeout(flush, DELTA_COALESCE_MS);
  };

  const unsub = subscribeTurn(turnId, (event: RuntimeEvent) => {
    current = { ...current, lastActivityAt: new Date().toISOString() };
    if ((event.type === "item.started" || event.type === "item.completed") && (event.item.kind === "tool" || event.item.kind === "agent_message")) {
      const items = [...(current.recentActivity ?? [])];
      const index = items.findIndex((item) => item.id === event.item.id);
      const item = { ...event.item, input: undefined, output: compactToolResult(event.item.output), content: event.item.content?.slice(0, 400) };
      if (index >= 0) items[index] = item;
      else items.push(item);
      current = { ...current, recentActivity: items.slice(-24) };
    } else if (event.type === "item.delta") {
      current = { ...current, recentActivity: current.recentActivity?.map((item) => item.id === event.itemId ? { ...item, content: `${item.content ?? ""}${event.delta}`.slice(0, 400) } : item) };
    }
    scheduleFlush();
    if (event.type === "item.started") {
      if (event.item.kind === "reasoning") {
        reasoningIds.add(event.item.id);
      } else if (event.item.kind === "tool" && event.item.tool) {
        const recentTools = [...current.recentTools, event.item.tool].slice(-5);
        current = {
          ...current,
          activeTool: event.item.tool,
          activeTarget: extractToolTarget(event.item.input),
          recentTools,
        };
        flush();
      }
    } else if (event.type === "item.delta" && reasoningIds.has(event.itemId)) {
      reasoningBuffer = `${reasoningBuffer}${event.delta}`.slice(-160);
      const compact = reasoningBuffer.replace(/\s+/g, " ").trim();
      if (compact && compact !== current.reasoningSnippet) {
        current = { ...current, reasoningSnippet: compact };
        scheduleFlush();
      }
    } else if (event.type === "item.completed" && event.item.kind === "tool") {
      current = { ...current, activeTool: null, activeTarget: null };
      flush();
    } else if (event.type === "context.updated") {
      current = { ...current, usedTokens: event.usedTokens };
      scheduleFlush();
    }
  });

  return () => {
    unsub();
    if (dirty) flush();
    else if (throttleTimer !== null) clearTimeout(throttleTimer);
  };
}
