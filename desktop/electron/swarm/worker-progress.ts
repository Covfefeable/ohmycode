import type { TurnSnapshot } from "@ohmycode/protocol";
import type { SwarmAgentRecord, SwarmAgentTelemetry } from "./types.js";

/** Counters describe the latest Runtime Turn, not guessed model-request rounds. */
export function workerProgress(agent: SwarmAgentRecord, snapshot: TurnSnapshot | null, telemetry?: SwarmAgentTelemetry, now = Date.now()) {
  const items = new Map<string, { kind: string; status: string; tool?: string }>();
  for (const event of snapshot?.events ?? []) {
    if (event.type === "item.started" || event.type === "item.completed") items.set(event.item.id, event.item);
  }
  const tools = [...items.values()].filter((item) => item.kind === "tool");
  const startedAt = telemetry?.startedAt ?? agent.createdAt;
  const end = agent.completedAt ? Date.parse(agent.completedAt) : now;
  return {
    turnId: snapshot?.turnId ?? null,
    elapsedMs: Math.max(0, end - Date.parse(startedAt)),
    itemCount: snapshot ? items.size : null,
    toolCallCount: snapshot ? tools.length : null,
    activeTools: tools.filter((item) => item.status === "in_progress").map((item) => item.tool),
    activeTarget: telemetry?.activeTarget ?? null,
    lastActivityAt: telemetry?.lastActivityAt ?? null,
    recentTools: telemetry?.recentTools ?? [],
  };
}
