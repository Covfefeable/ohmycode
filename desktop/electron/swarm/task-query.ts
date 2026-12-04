import { apiRequest } from "../api/api-client.js";
import type { SwarmTaskRecord } from "./types.js";

/** Read persisted state without triggering scheduler recovery or changing agent status. */
export function getSwarmTaskSnapshot(taskId: string): Promise<SwarmTaskRecord> {
  return apiRequest(`/api/swarm/tasks/${taskId}`);
}
