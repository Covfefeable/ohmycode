import { runToolLoop, type AgentStreamEvent, type AgentTask } from "@ohmycode/agent-runtime";
import { listProjects } from "../projects/projects-service.js";
import type { LocalConversation, MessageAttachment } from "../projects/types.js";
import { DesktopToolRegistry } from "../runtime/desktop-tool-registry.js";
import type { DesktopTurnExecution } from "../runtime/desktop-execution-adapter.js";
import type { DesktopExecutionContext } from "../runtime/types.js";
import { ConversationTransport } from "./conversation-transport.js";
import { getModels } from "../settings/settings-service.js";
import { getAndroidState } from "../android/android-service.js";
import { beginWorkspaceSnapshot } from "../files/snapshot-host.js";
import { shellLaunch } from "../terminal/platform.js";
import { swarmInstructions } from "../swarm/instructions.js";

export type ConversationStreamEvent = AgentStreamEvent;
export type { AgentTask };
const threadDynamicTools = new Map<string, import("@ohmycode/tool-contracts").ProviderToolDefinition[]>();
async function conversationWorkspace(
  conversationId: string,
  executionContext?: DesktopExecutionContext,
): Promise<{ projectId: string; workspaceRoot?: string }> {
  if (executionContext) {
    return { projectId: conversationId, workspaceRoot: executionContext.workspacePath };
  }
  const project = (await listProjects()).find((item) =>
    item.conversations.some((conversation) => conversation.id === conversationId),
  );
  return { projectId: project?.id ?? conversationId, workspaceRoot: project?.path };
}

export async function streamMessage(
  conversationId: string,
  content: string,
  modelId: string | undefined,
  editMessageId: string | undefined,
  attachments: MessageAttachment[] | undefined,
  onEvent: (event: ConversationStreamEvent) => void,
  execution: DesktopTurnExecution,
  executionContext?: DesktopExecutionContext,
  turnId?: string,
  reasoningEffort?: string,
): Promise<LocalConversation> {
  if (!turnId) throw new Error("turn_id_required");
  const { projectId, workspaceRoot } = await conversationWorkspace(
    conversationId,
    executionContext,
  );
  const capabilityScope = executionContext?.capabilityScope;
  const workspaceInstructions = [
    `Host platform: ${process.platform} (${process.arch}).`,
    `Terminal shell: ${shellLaunch("").executable}.`,
    ...(workspaceRoot ? [`Workspace root: ${workspaceRoot}.`] : []),
    "Use commands supported by this shell. Do not assume POSIX syntax or support for &&.",
    swarmInstructions(executionContext),
    ...(capabilityScope?.skillInstructions ? [capabilityScope.skillInstructions] : []),
  ].join("\n");
  const transport = new ConversationTransport(execution.signal);
  const models = await getModels();
  const model = modelId
    ? models.find((item) => item.id === modelId)
    : models[0];
  const attachmentPaths = new Set((attachments ?? []).map((item) => item.path));
  await getAndroidState();
  const snapshot = workspaceRoot ? await beginWorkspaceSnapshot(conversationId, turnId, workspaceRoot) : undefined;
  const initialDynamicDefinitions = capabilityScope
    ? capabilityScope.preloadedTools
    : threadDynamicTools.get(conversationId);
  const registry = new DesktopToolRegistry({
    userRequest: content,
    conversationId,
    execution,
    executionContext,
    workspaceRoot,
    projectId,
    supportsVision: Boolean(model?.supportsVision),
    initialDynamicDefinitions,
    onDynamicDefinitionsChanged: capabilityScope
      ? undefined
      : (definitions) => threadDynamicTools.set(conversationId, definitions),
    attachmentPaths,
    onEvent,
  });
  try {
    const response = await transport.start({
      conversationId,
      content,
      modelId,
      reasoningEffort,
      editMessageId,
      attachments,
      workspaceInstructions,
      turnId,
      tools: registry.definitions(),
    });
    execution.setRemoteRunId(turnId);
    await runToolLoop({
      response,
      runId: turnId,
      workspaceInstructions,
      transport,
      tools: registry,
      toolSnapshot: () => registry.definitions(),
      execution,
      onEvent: (event) => {
        if (event.type === "input.received") for (const item of event.attachments) attachmentPaths.add(item.path);
        if (event.type === "run.started") execution.setRemoteRunId(event.runId);
        onEvent(event);
      },
    });
  } catch (error) {
    if (!execution.signal.aborted) throw error;
  } finally {
    await registry.close();
    await snapshot?.finish();
  }
  return transport.conversation(conversationId, turnId);
}
