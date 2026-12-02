export type DesktopExecutionContext = {
  ownerId: string;
  workspacePath: string;
  isHost: boolean;
  swarm?: { taskId: string; phase: "clarifying" | "running"; decisionMode: "user" | "coordinator" };
};
