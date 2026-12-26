/**
 * Tracks in-flight inference so a restart can finish or settle it before the process exits.
 */
export class GatewayDrain {
  private isDraining = false;
  private readonly active = new Set<AbortController>();

  get draining(): boolean {
    return this.isDraining;
  }

  get activeCount(): number {
    return this.active.size;
  }

  /** Registers in-flight work. Call `end()` once its budget has been reconciled. */
  begin(): { signal: AbortSignal; end: () => void } {
    const controller = new AbortController();
    this.active.add(controller);
    return {
      signal: controller.signal,
      end: () => {
        this.active.delete(controller);
      },
    };
  }

  /**
   * Refuses new inference, lets active work finish for `graceMs`, aborts what remains,
   * then waits up to `settleMs` for it to be billed. Returns how many were left unsettled.
   */
  async drain(options: { graceMs: number; settleMs: number }): Promise<number> {
    this.isDraining = true;
    await this.waitUntilIdle(options.graceMs);
    for (const controller of this.active) controller.abort();
    await this.waitUntilIdle(options.settleMs);
    return this.active.size;
  }

  private async waitUntilIdle(timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (this.active.size > 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
}
