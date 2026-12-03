import { createMcpToolName, type ProviderToolDefinition } from "@ohmycode/tool-contracts";
import { listMcpServers } from "../capabilities/mcp-manager.js";
import { downloadSkill, listSkills, loadSkillInstructions } from "../capabilities/skill-manager.js";
import type { CapabilityScope } from "../runtime/types.js";

export async function resolveSwarmCapabilityScope(
  enabledSkillIds: string[],
  enabledMcpIds: string[],
): Promise<CapabilityScope> {
  if (enabledSkillIds.length === 0 && enabledMcpIds.length === 0) {
    return {
      enabledSkillIds: [],
      enabledMcpIds: [],
      preloadedTools: [],
      skillInstructions: "",
    };
  }

  const skillBlocks: string[] = [];
  if (enabledSkillIds.length > 0) {
    const allowedSkills = new Set(enabledSkillIds);
    const skills = (await listSkills()).filter((skill) => skill.enabled && allowedSkills.has(skill.id));
    for (const skill of skills) {
      if (!skill.installed) {
        await downloadSkill(skill.id);
      }
      const instructions = await loadSkillInstructions(skill.id);
      skillBlocks.push(`<skill name="${skill.name}">\n${instructions.trim()}\n</skill>`);
    }
  }

  const preloadedTools: ProviderToolDefinition[] = [];
  if (enabledMcpIds.length > 0) {
    const allowedMcps = new Set(enabledMcpIds);
    const servers = (await listMcpServers()).filter((server) => server.enabled && allowedMcps.has(server.id));
    for (const server of servers) {
      for (const tool of server.tools) {
        preloadedTools.push({
          type: "function",
          function: {
            name: createMcpToolName(server.id, tool.name),
            description: tool.description || `${server.name}: ${tool.name}`,
            parameters: tool.inputSchema || { type: "object", properties: {} },
          },
        });
      }
    }
  }

  return {
    enabledSkillIds,
    enabledMcpIds,
    preloadedTools,
    skillInstructions: skillBlocks.join("\n\n"),
  };
}
