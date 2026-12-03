import { randomUUID } from "node:crypto";

export type CoordinatorPhase = "clarifying" | "running";

type QueuedItem = { id: string; message: string; phase: CoordinatorPhase };

const RETRY_DELAYS_MS = [150, 500, 1500, 3000];

function isRetryableTurnError(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  return text.includes("turn_already_running") || text.includes("network") || text.includes("fetch");
}

export class CoordinatorMailbox {
  private readonly queue: QueuedItem[] = [];
  private running = false;
  private closed = false;
  private pendingBatch: QueuedItem[] | null = null;

  constructor(
    private readonly executeTurn: (combinedPrompt: string, phase: CoordinatorPhase, inputId: string) => Promise<void>,
    private readonly onError?: (error: unknown) => void,
    private readonly retryDelays: readonly number[] = RETRY_DELAYS_MS,
  ) {}

  get isRunning(): boolean {
    return this.running;
  }

  get pendingCount(): number {
    return this.queue.length;
  }

  close(): void {
    this.closed = true;
    this.queue.length = 0;
    this.pendingBatch = null;
  }

  reopen(): void {
    this.closed = false;
  }

  enqueue(message: string, phase: CoordinatorPhase): void {
    if (this.closed) return;
    this.queue.push({ id: randomUUID(), message, phase });
    void this.drain();
  }

  private async drain(): Promise<void> {
    if (this.running || this.closed || this.queue.length === 0) return;
    this.running = true;
    try {
      while (!this.closed && this.queue.length > 0) {
        const batch = this.pendingBatch ?? this.queue.slice();
        this.pendingBatch = batch;
        const batchCount = batch.length;
        const phase = batch.some((item) => item.phase === "running") ? "running" : batch[0].phase;
        const prompt = batch.map((item) => item.message).join("\n\n---\n\n");

        let delivered = false;
        let lastError: unknown;
        for (let attempt = 0; attempt <= this.retryDelays.length; attempt += 1) {
          if (this.closed) return;
          try {
            await this.executeTurn(prompt, phase, batch[0].id);
            delivered = true;
            break;
          } catch (error) {
            lastError = error;
            if (!isRetryableTurnError(error) || attempt === this.retryDelays.length) break;
            const waitMs = this.retryDelays[attempt];
            await new Promise((resolve) => globalThis.setTimeout(resolve, waitMs));
          }
        }

        // Shift only on success; preserve items on failure so they remain observable and retryable.
        if (delivered) {
          this.queue.splice(0, batchCount);
          this.pendingBatch = null;
        } else {
          if (lastError !== undefined) this.onError?.(lastError);
          break;
        }
      }
    } finally {
      this.running = false;
    }
  }
}
