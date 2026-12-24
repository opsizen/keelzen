// Runner port on Node: in-process timers that never keep the process alive on their own.
import type { Runner, Timer } from '../../core/ports.js';

export class NodeRunner implements Runner {
  private readonly timers = new Set<NodeJS.Timeout>();
  private stopped = false;
  constructor(private readonly log: (msg: string) => void = (m) => console.error(m)) {}
  defer(name: string, task: () => Promise<void> | void): void {
    const t = setTimeout(() => {
      this.timers.delete(t);
      Promise.resolve().then(task).catch((e) => this.failed(`background task ${name}`, e));
    }, 0);
    t.unref();
    this.timers.add(t);
  }
  every(name: string, ms: number, task: () => Promise<void> | void): Timer {
    const t = setInterval(() => {
      Promise.resolve().then(task).catch((e) => this.failed(`timer ${name}`, e));
    }, ms);
    t.unref();
    this.timers.add(t);
    return { stop: () => { clearInterval(t); this.timers.delete(t); } };
  }
  /** Work that is still going when everything stops finds its database closed. That is no fault: it is done again when it is needed. */
  private failed(what: string, e: unknown): void {
    if (!this.stopped) this.log(`[keelzen] ${what} failed: ${(e as Error)?.message ?? e}`);
  }
  stopAll(): void {
    this.stopped = true;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }
}
