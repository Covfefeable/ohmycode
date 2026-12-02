export type CoordinatorPhase = "clarifying" | "running";

export class CoordinatorMailbox {
  private readonly queue: { message: string; phase: CoordinatorPhase }[] = [];
  private running = false;
  private closed = false;

  constructor(
    private readonly executeTurn: (combinedPrompt: string, phase: CoordinatorPhase) => Promise<void>,
    private readonly onError?: (error: unknown) => void,
  ) {}

  get isRunning(): boolean {
    return this.running;
  }

  close(): void {
    this.closed = true;
    this.queue.length = 0;
  }

  reopen(): void {
    this.closed = false;
  }

  enqueue(message: string, phase: CoordinatorPhase): void {
    if (this.closed) return;
    this.queue.push({ message, phase });
    void this.drain();
  }

  private async drain(): Promise<void> {
    if (this.running || this.closed || this.queue.length === 0) return;
    this.running = true;
    try {
      while (!this.closed && this.queue.length > 0) {
        const batch = this.queue.splice(0, this.queue.length);
        const phase = batch.some((item) => item.phase === "running") ? "running" : batch[0].phase;
        const prompt = batch.map((item) => item.message).join("\n\n---\n\n");
        try {
          await this.executeTurn(prompt, phase);
        } catch (error) {
          this.onError?.(error);
        }
      }
    } finally {
      this.running = false;
    }
  }
}
