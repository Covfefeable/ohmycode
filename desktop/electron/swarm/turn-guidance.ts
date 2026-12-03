type InputStatus = "waiting" | "received" | "not_received";

export type GuidanceHost = {
  active(threadId: string): string | undefined;
  ready(turnId: string): Promise<void>;
  post(turnId: string, inputId: string, content: string): Promise<void>;
  status(turnId: string, inputId: string): Promise<InputStatus>;
  wait(turnId: string): Promise<void>;
  isFinishedError(error: unknown): boolean;
};

/** Deliver at the current Turn's model boundary, without cancelling tools or the Turn. */
export class TurnGuidance {
  private readonly uncertainTargets = new Map<string, string>();

  constructor(private readonly host: GuidanceHost) {}

  async inject(threadId: string, inputId: string, content: string): Promise<boolean> {
    const previous = this.uncertainTargets.get(inputId);
    if (previous) {
      const status = await this.host.status(previous, inputId);
      this.uncertainTargets.delete(inputId);
      if (status !== "not_received") return true;
    }
    const turnId = this.host.active(threadId);
    if (!turnId) return false;
    await this.host.ready(turnId);
    if (this.host.active(threadId) !== turnId) return false;
    this.uncertainTargets.set(inputId, turnId);
    try {
      await this.host.post(turnId, inputId, content);
      this.uncertainTargets.delete(inputId);
      return true;
    } catch (error) {
      // A lost HTTP response must not duplicate a message that the server already accepted.
      const status = await this.host.status(turnId, inputId);
      if (status !== "not_received") {
        this.uncertainTargets.delete(inputId);
        return true;
      }
      if (this.host.isFinishedError(error)) {
        this.uncertainTargets.delete(inputId);
        await this.host.wait(turnId);
        return false;
      }
      throw error;
    }
  }
}
