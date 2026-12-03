import { createMcpToolName, matchesMcpServer, mcpToolServerToken } from "@ohmycode/tool-contracts";
import { callMcpTool, listMcpServers } from "./mcp-manager.js";
import { downloadSkill, listSkills, loadSkillInstructions } from "./skill-manager.js";
import { apiRequest } from "../api/api-client.js";

export async function searchCapabilities(query: string): Promise<unknown> {
  return apiRequest("/api/capabilities/search", {
    method: "POST",
    body: JSON.stringify({ query }),
  });
}

export async function loadCapability(id: string): Promise<unknown> {
  if (id.startsWith("skill:")) {
    const name = id.slice(6);
    const skill = (await listSkills()).find((item) => item.name === name && item.enabled);
    if (!skill) throw new Error("skill_not_found");
    if (!skill.installed) await downloadSkill(skill.id);
    return { id, type: "skill", name, instructions: await loadSkillInstructions(skill.id) };
  }
  if (id.startsWith("mcp:")) {
    const serverId = id.slice(4);
    const server = (await listMcpServers()).find((item) => item.id === serverId && item.enabled);
    if (!server) throw new Error("mcp_server_not_found");
    return {
      id,
      type: "mcp",
      name: server.name,
      tools: server.tools.map((tool) => ({
        type: "function",
        function: {
          name: createMcpToolName(server.id, tool.name),
          description: tool.description || `${server.name}: ${tool.name}`,
          parameters: tool.inputSchema || { type: "object", properties: {} },
        },
      })),
    };
  }
  throw new Error("capability_not_found");
}

export async function executeMcpCapability(
  tool: string,
  args: Record<string, unknown>,
  allowedServerIds?: ReadonlySet<string>,
): Promise<unknown> {
  const serverToken = mcpToolServerToken(tool);
  if (!serverToken) throw new Error("invalid_mcp_tool");
  const server = (await listMcpServers()).find((item) => matchesMcpServer(item.id, serverToken) && item.enabled);
  if (!server) throw new Error("mcp_tool_not_found");
  if (allowedServerIds && !allowedServerIds.has(server.id)) {
    throw new Error("mcp_capability_not_enabled");
  }
  const original = server.tools.find((item) => createMcpToolName(server.id, item.name) === tool)?.name;
  if (!original) throw new Error("mcp_tool_not_found");
  return callMcpTool(server.id, original, args);
}
