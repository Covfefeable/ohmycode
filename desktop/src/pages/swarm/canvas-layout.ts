type Point = { x: number; y: number };
type CanvasNode = { id: string; position: Point; measured?: { width?: number; height?: number }; width?: number; height?: number };
type Guide = { at: number; from: number; to: number };

const key = (taskId: string) => `ohmycode.swarm-layout.lr.${taskId}`;

export function readCanvasLayout(taskId: string): Record<string, Point> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key(taskId)) ?? "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, Point] => {
      const point = entry[1];
      return point && typeof point === "object" && Number.isFinite(point.x) && Number.isFinite(point.y);
    }));
  } catch {
    return {};
  }
}

export function saveCanvasLayout(taskId: string, nodes: CanvasNode[]): void {
  try {
    localStorage.setItem(key(taskId), JSON.stringify(Object.fromEntries(nodes.map((node) => [node.id, node.position]))));
  } catch {
    // Dragging remains available when local view preferences cannot be stored.
  }
}

export function alignCanvasNode(node: CanvasNode, nodes: CanvasNode[], tolerance: number): { position: Point; vertical?: Guide; horizontal?: Guide } {
  const width = node.measured?.width ?? node.width ?? 272;
  const height = node.measured?.height ?? node.height ?? 146;
  const position = { x: Math.round(node.position.x / 20) * 20, y: Math.round(node.position.y / 20) * 20 };
  let xMatch: { delta: number; at: number; peer: CanvasNode } | undefined;
  let yMatch: { delta: number; at: number; peer: CanvasNode } | undefined;
  for (const peer of nodes) {
    if (peer.id === node.id) continue;
    for (const ratio of [0, 0.5, 1]) {
      const x = peer.position.x + (peer.measured?.width ?? peer.width ?? 272) * ratio;
      const y = peer.position.y + (peer.measured?.height ?? peer.height ?? 146) * ratio;
      const dx = x - node.position.x - width * ratio;
      const dy = y - node.position.y - height * ratio;
      if (Math.abs(dx) <= tolerance && (!xMatch || Math.abs(dx) < Math.abs(xMatch.delta))) xMatch = { delta: dx, at: x, peer };
      if (Math.abs(dy) <= tolerance && (!yMatch || Math.abs(dy) < Math.abs(yMatch.delta))) yMatch = { delta: dy, at: y, peer };
    }
  }
  if (xMatch) position.x = node.position.x + xMatch.delta;
  if (yMatch) position.y = node.position.y + yMatch.delta;
  return {
    position,
    vertical: xMatch ? { at: xMatch.at, from: Math.min(position.y, xMatch.peer.position.y) - 12, to: Math.max(position.y + height, xMatch.peer.position.y + (xMatch.peer.measured?.height ?? xMatch.peer.height ?? 146)) + 12 } : undefined,
    horizontal: yMatch ? { at: yMatch.at, from: Math.min(position.x, yMatch.peer.position.x) - 12, to: Math.max(position.x + width, yMatch.peer.position.x + (yMatch.peer.measured?.width ?? yMatch.peer.width ?? 272)) + 12 } : undefined,
  };
}
