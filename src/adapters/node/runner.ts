// Runner port on Node: in-process timers that never keep the process alive on their own.
import type { Runner, Timer } from '../../core/ports.js';

export class NodeRunner implements Runner {
  private readonly timers = new Set<NodeJS.Timeout>();
  constructor(private readonly log: (msg: string) => void = (m) => console.error(m)) {}
  defer(name: string, task: () => Promise<void> | void): void {
    const t = setTimeout(() => {
      this.timers.delete(t);
      Promise.resolve().then(task).catch((e) => this.log(`[keelzen] background task ${name} failed: ${(e as Error)?.message ?? e}`));
    }, 0);
    t.unref();
    this.timers.add(t);
  }
  every(name: string, ms: number, task: () => Promise<void> | void): Timer {
    const t = setInterval(() => {
      Promise.resolve().then(task).catch((e) => this.log(`[keelzen] timer ${name} failed: ${(e as Error)?.message ?? e}`));
    }, ms);
    t.unref();
    this.timers.add(t);
    return { stop: () => { clearInterval(t); this.timers.delete(t); } };
  }
  stopAll(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }
}
