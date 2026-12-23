// Runner port in a Durable Object. A timer would keep the object awake and be lost when it sleeps, so repeating work is only
// remembered by name here; the object's alarm runs the work that must happen (see object.ts). Idle sites are never closed:
// the site shares the object's one database.
import type { Runner, Timer } from '../../core/ports.js';

export class ObjectRunner implements Runner {
  private readonly repeating = new Map<string, () => Promise<void> | void>();
  /** `settled` runs after every deferred task (the object sets its alarm there). */
  constructor(private readonly waitUntil: (p: Promise<unknown>) => void, private readonly log: (msg: string) => void, private readonly settled: () => Promise<void>) {}

  defer(name: string, task: () => Promise<void> | void): void {
    this.waitUntil(new Promise<void>((resolve) => setTimeout(resolve, 0)).then(task)
      .catch((e) => this.log(`background task ${name} failed: ${(e as Error)?.message ?? e}`))
      .then(this.settled));
  }
  every(name: string, _ms: number, task: () => Promise<void> | void): Timer {
    this.repeating.set(name, task);
    return { stop: () => { this.repeating.delete(name); } };
  }
  /** Run a repeating task once, now. */
  async runOnce(name: string): Promise<void> {
    try {
      await this.repeating.get(name)?.();
    } catch (e) {
      this.log(`timer ${name} failed: ${(e as Error)?.message ?? e}`);
    }
  }
}
