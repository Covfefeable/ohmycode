import { ipcMain } from "electron";
import {
  answerSwarmQuestions,
  confirmSwarmPlan,
  createSwarmTask,
  deleteSwarmTask,
  getSwarmAgentFileDiff,
  getSwarmTask,
  listSwarmTasks,
  mergeSwarmAgentChanges,
  rollbackSwarmTask,
  selectSwarmWorkspace,
  stopSwarmTask,
  subscribeSwarmTask,
} from "../swarm/swarm-scheduler.js";
import type { CreateSwarmTaskInput } from "../swarm/types.js";

export function registerSwarmIpc(): void {
  ipcMain.handle("swarm:list", () => listSwarmTasks());
  ipcMain.handle("swarm:get", (_e, taskId: string) => getSwarmTask(taskId));
  ipcMain.handle("swarm:create", (_e, input: CreateSwarmTaskInput) => createSwarmTask(input));
  ipcMain.handle("swarm:delete", (_e, taskId: string) => deleteSwarmTask(taskId));
  ipcMain.handle("swarm:selectWorkspace", () => selectSwarmWorkspace());
  ipcMain.handle("swarm:answer", (_e, taskId: string, answers: Record<string, unknown>) => answerSwarmQuestions(taskId, answers));
  ipcMain.handle("swarm:confirm", (_e, taskId: string) => confirmSwarmPlan(taskId));
  ipcMain.handle("swarm:merge", (_e, taskId: string, agentId: string) => mergeSwarmAgentChanges(taskId, agentId));
  ipcMain.handle("swarm:fileDiff", (_e, taskId: string, agentId: string, file: string) => getSwarmAgentFileDiff(taskId, agentId, file));
  ipcMain.handle("swarm:rollback", (_e, taskId: string) => rollbackSwarmTask(taskId));
  ipcMain.handle("swarm:stop", (_e, taskId: string) => stopSwarmTask(taskId));
  ipcMain.handle("swarm:subscribe", (event, taskId: string) => {
    const unsub = subscribeSwarmTask(taskId, (payload) => {
      if (!event.sender.isDestroyed()) event.sender.send("swarm:event", payload);
    });
    event.sender.once("destroyed", unsub);
    return true;
  });
}
