import { isTerminalTaskStatus, type SwarmAgentRecord, type SwarmTaskRecord } from "./types.js";

export function orphanedAgents(
  task: SwarmTaskRecord,
  locallyOwned: boolean,
  hasActiveTurn: (conversationId: string) => boolean,
): SwarmAgentRecord[] {
  if (locallyOwned || isTerminalTaskStatus(task.status)) return [];
  return task.agents.filter((agent) => agent.status === "running" &&
    (!agent.conversationId || !hasActiveTurn(agent.conversationId)));
}
