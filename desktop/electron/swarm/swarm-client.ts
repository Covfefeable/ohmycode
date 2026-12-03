import { apiRequest } from "../api/api-client.js";
import type {
  SwarmAgentRecord,
  SwarmAgentTelemetry,
  SwarmStreamEvent,
  SwarmTaskRecord,
} from "./types.js";

type TaskChannel = {
  listeners: Set<(event: SwarmStreamEvent) => void>;
  telemetry: Map<string, SwarmAgentTelemetry>;
};

const channels = new Map<string, TaskChannel>();
let onTaskLoadedHook: ((task: SwarmTaskRecord) => Promise<SwarmTaskRecord>) | null = null;

function ensureChannel(taskId: string): TaskChannel {
  let channel = channels.get(taskId);
  if (!channel) {
    channel = { listeners: new Set(), telemetry: new Map() };
    channels.set(taskId, channel);
  }
  return channel;
}

export function setSwarmTaskLoadedHook(hook: (task: SwarmTaskRecord) => Promise<SwarmTaskRecord>): void {
  onTaskLoadedHook = hook;
}

export function getTaskTelemetryStore(taskId: string): Map<string, SwarmAgentTelemetry> {
  return ensureChannel(taskId).telemetry;
}

export function emitSwarmEvent(taskId: string, event: SwarmStreamEvent): void {
  const channel = channels.get(taskId);
  if (!channel) return;
  for (const listener of channel.listeners) {
    listener(event);
  }
}

export const listSwarmTasks = (): Promise<SwarmTaskRecord[]> => apiRequest("/api/swarm/tasks");

export async function getSwarmTask(taskId: string): Promise<SwarmTaskRecord> {
  const task = await apiRequest<SwarmTaskRecord>(`/api/swarm/tasks/${taskId}`);
  return onTaskLoadedHook ? onTaskLoadedHook(task) : task;
}

export async function deleteSwarmTask(taskId: string): Promise<void> {
  await apiRequest(`/api/swarm/tasks/${taskId}`, { method: "DELETE" });
  channels.delete(taskId);
}

export async function callTask(
  taskId: string,
  suffix: string,
  body?: Record<string, unknown>,
): Promise<SwarmTaskRecord> {
  const task = await apiRequest<SwarmTaskRecord>(`/api/swarm/tasks/${taskId}${suffix}`, {
    method: "POST",
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  emitSwarmEvent(taskId, { type: "task.updated", task });
  return task;
}

export async function emitAgentPatch(
  taskId: string,
  agentId: string,
  payload: Record<string, unknown>,
): Promise<SwarmAgentRecord | null> {
  try {
    const updated = await apiRequest<SwarmAgentRecord>(`/api/swarm/agents/${agentId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
    emitSwarmEvent(taskId, { type: "agent.updated", agent: updated });
    return updated;
  } catch {
    return null;
  }
}

export function recordTaskInbox(
  taskId: string,
  source: "user" | "worker",
  content: string,
  agentId?: string,
): Promise<SwarmTaskRecord> {
  return callTask(taskId, "/inbox", {
    source,
    content,
    ...(agentId ? { agentId } : {}),
  });
}

export function subscribeSwarmTask(
  taskId: string,
  listener: (event: SwarmStreamEvent) => void,
): () => void {
  const channel = ensureChannel(taskId);
  channel.listeners.add(listener);

  for (const [agentId, telemetry] of channel.telemetry) {
    listener({ type: "agent.telemetry", taskId, agentId, telemetry });
  }

  // Replay persisted task snapshot + event log and run orphan recovery for late/restarted subscribers.
  void getSwarmTask(taskId)
    .then((task) => {
      if (channel.listeners.has(listener)) {
        listener({ type: "task.updated", task });
      }
    })
    .catch(() => undefined);

  return () => {
    channel.listeners.delete(listener);
  };
}
