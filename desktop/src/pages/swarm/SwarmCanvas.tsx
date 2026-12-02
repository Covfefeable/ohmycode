import { useMemo, useState } from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import dagre from "@dagrejs/dagre";
import { FileDiff, Globe, X } from "lucide-react";
import { Button } from "../../shared/ui/button";
import { IconButton } from "../../shared/ui/icon-button";
import styles from "./SwarmCanvas.module.css";

export type SwarmCanvasAgent = {
  id: string;
  parentAgentId: string | null;
  role: string;
  prompt: string;
  isCoordinator: boolean;
  needsBrowser: boolean;
  status: "idle" | "running" | "waiting" | "completed" | "failed" | "cancelled";
  changedFiles: { path: string; operation: "added" | "modified" | "deleted" }[];
  merged: boolean;
  summary: string | null;
  activeTool?: string;
};

type AgentNodeData = { agent: SwarmCanvasAgent };

function SwarmAgentNode({ data, selected }: NodeProps<Node<AgentNodeData>>) {
  const { agent } = data;
  return (
    <div className={`${styles.nodeCard} ${selected ? styles.selected : ""}`}>
      {!agent.isCoordinator && <Handle type="target" position={Position.Top} />}
      <div className={styles.nodeHeader}>
        <div className={styles.nodeTitle}>
          <span className={`${styles.statusDot} ${styles[agent.status]}`} />
          <span>{agent.role}</span>
        </div>
        <span className={styles.badge}>{agent.status}</span>
      </div>
      <p className={styles.nodePrompt}>{agent.prompt}</p>
      <div className={styles.nodeFooter}>
        {agent.activeTool && <span className={styles.badge}>{agent.activeTool}</span>}
        {agent.needsBrowser && <span className={styles.badge}><Globe size={11} />Browser</span>}
        {agent.changedFiles.length > 0 && (
          <span className={styles.badge}>
            <FileDiff size={11} />
            {agent.changedFiles.length} {agent.merged ? "merged" : "files"}
          </span>
        )}
      </div>
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
}

const NODE_TYPES = { swarmAgent: SwarmAgentNode };

function layoutGraph(agents: SwarmCanvasAgent[]): { nodes: Node<AgentNodeData>[]; edges: Edge[] } {
  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({ rankdir: "TB", nodesep: 48, ranksep: 72 });

  for (const agent of agents) g.setNode(agent.id, { width: 248, height: 118 });

  const edges: Edge[] = [];
  for (const agent of agents) {
    if (!agent.parentAgentId) continue;
    g.setEdge(agent.parentAgentId, agent.id);
    edges.push({
      id: `${agent.parentAgentId}->${agent.id}`,
      source: agent.parentAgentId,
      target: agent.id,
      animated: agent.status === "running",
      type: "smoothstep",
    });
  }
  dagre.layout(g);

  const nodes: Node<AgentNodeData>[] = agents.map((agent) => {
    const pos = g.node(agent.id);
    return {
      id: agent.id,
      type: "swarmAgent",
      position: { x: (pos?.x ?? 0) - 124, y: (pos?.y ?? 0) - 59 },
      data: { agent },
      draggable: false,
      connectable: false,
    };
  });
  return { nodes, edges };
}

type SwarmCanvasProps = {
  agents: SwarmCanvasAgent[];
  onMergeAgent?: (agentId: string) => void;
  onInspectBrowser?: (agentId: string) => void;
};

export function SwarmCanvas({ agents, onMergeAgent, onInspectBrowser }: SwarmCanvasProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const { nodes, edges } = useMemo(() => layoutGraph(agents), [agents]);
  const selectedAgent = agents.find((a) => a.id === selectedId) ?? null;

  return (
    <div className={styles.canvasShell}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable
        fitView
        onNodeClick={(_event, node) => setSelectedId(node.id)}
        onPaneClick={() => setSelectedId(null)}
      >
        <Background variant={BackgroundVariant.Dots} gap={18} size={1} />
        <Controls showInteractive={false} />
      </ReactFlow>

      {selectedAgent && (
        <aside className={styles.inspector}>
          <header className={styles.inspectorHeader}>
            <h3>{selectedAgent.role}</h3>
            <IconButton size="compact" aria-label="Close" onClick={() => setSelectedId(null)}>
              <X size={14} />
            </IconButton>
          </header>
          <div className={styles.inspectorBody}>
            <div>
              <p className={styles.sectionLabel}>任务说明</p>
              <p className={styles.summaryBox}>{selectedAgent.prompt}</p>
            </div>
            {selectedAgent.summary && (
              <div>
                <p className={styles.sectionLabel}>执行结果</p>
                <p className={styles.summaryBox}>{selectedAgent.summary}</p>
              </div>
            )}
            {selectedAgent.changedFiles.length > 0 && (
              <div>
                <p className={styles.sectionLabel}>沙箱改动 ({selectedAgent.changedFiles.length})</p>
                <div className={styles.fileList}>
                  {selectedAgent.changedFiles.map((file) => (
                    <div key={file.path} className={styles.fileRow}>
                      <span>{file.path}</span>
                      <span>{file.operation[0].toUpperCase()}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
          <footer className={styles.inspectorFooter}>
            {selectedAgent.needsBrowser && onInspectBrowser && (
              <Button variant="secondary" onClick={() => onInspectBrowser(selectedAgent.id)}>
                查看浏览器
              </Button>
            )}
            {!selectedAgent.merged && selectedAgent.changedFiles.length > 0 && onMergeAgent && (
              <Button variant="primary" onClick={() => onMergeAgent(selectedAgent.id)}>
                合并到主工作区
              </Button>
            )}
          </footer>
        </aside>
      )}
    </div>
  );
}
