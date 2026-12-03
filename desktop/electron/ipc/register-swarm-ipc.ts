import { ipcMain, type WebContents } from "electron";
import { activeBrowser } from "../browser/browser-service.js";
import {
  answerSwarmQuestions,
  confirmSwarmPlan,
  createSwarmTask,
  deleteSwarmTask,
  getSwarmAgentFileDiff,
  getSwarmTask,
  listSwarmTasks,
  mergeSwarmAgentChanges,
  resolveSwarmDecision,
  rollbackSwarmTask,
  selectSwarmWorkspace,
  sendSwarmWorkerMessage,
  setSwarmBrowserHandlers,
  steerSwarmCoordinator,
  stopSwarmAgent,
  stopSwarmTask,
  subscribeSwarmTask,
} from "../swarm/swarm-scheduler.js";
import type { CreateSwarmTaskInput } from "../swarm/types.js";

type SubscriptionRef = { count: number; unsub: () => void };

export function registerSwarmIpc(): void {
  const senderSubs = new Map<number, Map<string, SubscriptionRef>>();

  const ensureSenderMap = (sender: WebContents): Map<string, SubscriptionRef> => {
    let map = senderSubs.get(sender.id);
    if (!map) {
      map = new Map();
      senderSubs.set(sender.id, map);
      sender.once("destroyed", () => {
        const current = senderSubs.get(sender.id);
        senderSubs.delete(sender.id);
        if (!current) return;
        for (const ref of current.values()) ref.unsub();
        current.clear();
      });
    }
    return map;
  };

  setSwarmBrowserHandlers({
    openSession: async (conversationId) => {
      await activeBrowser().command(conversationId, { action: "new", url: "about:blank" });
    },
    closeSession: (conversationId) => {
      try {
        activeBrowser().closeSession(conversationId);
      } catch {
        // Ignore when browser window is not yet created or already closed.
      }
    },
  });

  ipcMain.handle("swarm:list", () => listSwarmTasks());
  ipcMain.handle("swarm:get", (_e, taskId: string) => getSwarmTask(taskId));
  ipcMain.handle("swarm:create", (_e, input: CreateSwarmTaskInput) => createSwarmTask(input));
  ipcMain.handle("swarm:delete", (_e, taskId: string) => deleteSwarmTask(taskId));
  ipcMain.handle("swarm:selectWorkspace", () => selectSwarmWorkspace());
  ipcMain.handle("swarm:answer", (_e, taskId: string, answers: Record<string, unknown>) => answerSwarmQuestions(taskId, answers));
  ipcMain.handle("swarm:steer", (_e, taskId: string, message: string) => steerSwarmCoordinator(taskId, message));
  ipcMain.handle("swarm:resolveDecision", (_e, taskId: string, resolution: Record<string, unknown>) => resolveSwarmDecision(taskId, resolution));
  ipcMain.handle("swarm:confirm", (_e, taskId: string) => confirmSwarmPlan(taskId));
  ipcMain.handle("swarm:sendWorkerMessage", (_e, taskId: string, agentId: string, message: string) => sendSwarmWorkerMessage(taskId, agentId, message));
  ipcMain.handle("swarm:stopAgent", (_e, taskId: string, agentId: string) => stopSwarmAgent(taskId, agentId));
  ipcMain.handle("swarm:merge", (_e, taskId: string, agentId: string) => mergeSwarmAgentChanges(taskId, agentId));
  ipcMain.handle("swarm:fileDiff", (_e, taskId: string, agentId: string, file: string) => getSwarmAgentFileDiff(taskId, agentId, file));
  ipcMain.handle("swarm:rollback", (_e, taskId: string) => rollbackSwarmTask(taskId));
  ipcMain.handle("swarm:stop", (_e, taskId: string) => stopSwarmTask(taskId));

  ipcMain.handle("swarm:subscribe", (event, taskId: string) => {
    const map = ensureSenderMap(event.sender);
    const existing = map.get(taskId);
    if (existing) {
      existing.count += 1;
      return;
    }
    const channel = `swarm:event:${taskId}`;
    const unsub = subscribeSwarmTask(taskId, (payload) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send(channel, payload);
      }
    });
    map.set(taskId, { count: 1, unsub });
  });

  ipcMain.handle("swarm:unsubscribe", (event, taskId: string) => {
    const map = senderSubs.get(event.sender.id);
    const existing = map?.get(taskId);
    if (!existing) return;
    existing.count -= 1;
    if (existing.count <= 0) {
      existing.unsub();
      map?.delete(taskId);
    }
  });
}
