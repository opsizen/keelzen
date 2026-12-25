// Makes the sizes of pictures with sharp: in the process of the server for whoever waits for one (a site icon, an export), and for sizes that
// nobody waits for in a process of its own, for which this file is the program too. That one takes one picture at a time, on one thread and with
// what nobody else wants of the processor, stands still while the server answers a request, and ends when nothing is left to do, which gives its
// memory back. A picture that is too much for the machine ends it, not the website.
import { fork, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import type { Images } from '../../core/ports.js';

export type Sharp = typeof import('sharp').default;
type Size = Parameters<Images['resize']>[1];
type Answer = { made: Uint8Array } | { why: string };

/** Each picture is its own pipeline reading from a buffer: libvips' operation cache only holds memory here. */
export async function loadSharp(): Promise<Sharp> {
  const { default: sharp } = await import('sharp');
  sharp.cache(false);
  return sharp;
}

export async function encode(sharp: Sharp, body: Uint8Array, { width, format, quality, icon }: Size): Promise<Uint8Array> {
  let density: number | undefined;
  if (icon && new TextDecoder().decode(body.subarray(0, 256)).trimStart().startsWith('<')) {
    // Rasterize SVG at about twice the target size (72 dpi = intrinsic size; a big viewBox at high dpi exceeds pixel limits).
    const m = await sharp(body).metadata();
    density = Math.min(2400, Math.max(1, (72 * width * 2) / Math.max(m.width ?? width, m.height ?? width, 1)));
  }
  const small = sharp(body, { density }).rotate().resize(icon ? { width, height: width, fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } } : { width, withoutEnlargement: true });
  // Effort 3 takes twice as long for 2 % fewer bytes; effort 1 saves a third of the time, and one sees it.
  const out = format === 'avif' ? small.avif({ quality: quality ?? 52, effort: 2 })
    : format === 'webp' ? small.webp({ quality: quality ?? 78 })
      : format === 'png' ? small.png() : small.jpeg({ quality: quality ?? 80, mozjpeg: true });
  return new Uint8Array(await out.toBuffer());
}

const program = fileURLToPath(import.meta.url);

/** Those that run now. They end with the server, also when an error ends it: one that stands still at that moment would stay for ever. */
const running = new Set<ChildProcess>();
process.on('exit', () => { for (const child of running) child.kill('SIGKILL'); });

/** The process of its own, as the server sees it. */
export class Encoder {
  private child?: ChildProcess;
  private pending?: (a: Answer) => void;
  private last: Promise<unknown> = Promise.resolve();
  private idle?: NodeJS.Timeout;
  private answering = 0;
  private stopped = false;
  /** This machine starts no second process for the server, as some shared hosts do. */
  refused = false;

  /** Rejects with what sharp says of the picture, or when the process ended over it. */
  resize(body: Uint8Array, size: Size): Promise<Uint8Array> {
    const made = this.last.then(() => this.ask(body, size));
    this.last = made.catch(() => undefined);
    return made;
  }

  /**
   * A request comes in; call what this returns when it has its answer. Until then the process stands still, so that a page has the processor for
   * itself, also where the host counts the time of all processes together. A request that takes longer than ten seconds waits for something else.
   */
  hold(): () => void {
    if (!this.answering++) this.signal('SIGSTOP');
    let over = false;
    const end = () => {
      clearTimeout(late);
      if (!over && !--this.answering) this.signal('SIGCONT');
      over = true;
    };
    const late = setTimeout(end, 10_000).unref();
    return end;
  }

  /** The server ends: nothing more is made, and nobody hears of what was in work. */
  stop(): void {
    this.stopped = true;
    this.dismiss();
  }

  private dismiss(): void {
    clearTimeout(this.idle);
    const { child } = this;
    this.child = undefined;
    child?.kill('SIGKILL');
  }

  /** Windows knows neither signal; the low priority has to do there. */
  private signal(name: 'SIGSTOP' | 'SIGCONT'): void {
    if (process.platform !== 'win32') this.child?.kill(name);
  }

  private async ask(body: Uint8Array, size: Size): Promise<Uint8Array> {
    if (this.stopped) return new Promise(() => undefined);
    clearTimeout(this.idle);
    const child = this.child ?? this.start();
    const answer = await new Promise<Answer>((resolve) => {
      this.pending = resolve;
      child.send({ body, size }, (e) => { if (e) resolve({ why: e.message }); });
    });
    this.pending = undefined;
    this.idle = setTimeout(() => this.dismiss(), 20_000).unref();
    if ('why' in answer) throw new Error(answer.why);
    return answer.made;
  }

  private start(): ChildProcess {
    let child: ChildProcess;
    try {
      // The C library of most Linux systems keeps the big buffers of each picture for later, twice the memory after some pictures and more after many.
      child = fork(program, { serialization: 'advanced', stdio: ['ignore', 'ignore', 'inherit', 'ipc'], env: { ...process.env, MALLOC_MMAP_THRESHOLD_: '131072' } });
    } catch (e) {
      this.refused = true;
      throw e;
    }
    const gone = (why: string) => {
      if (this.child !== child) return;
      this.child = undefined;
      this.pending?.({ why });
    };
    child.on('message', (a: Answer) => this.pending?.(a));
    child.once('error', (e) => { this.refused ||= child.pid === undefined; gone(e.message); });
    child.once('exit', (code, signal) => { running.delete(child); gone(`the process that makes sizes ended (${signal ?? code})`); });
    // It never keeps the server from ending.
    child.unref();
    child.channel?.unref();
    this.child = child;
    running.add(child);
    if (this.answering) this.signal('SIGSTOP');
    return child;
  }
}

if (process.argv[1] === program && process.send) {
  const quietly = (fn: () => void) => { try { fn(); } catch { /* the system does not let it, or does not know it */ } };
  quietly(() => os.setPriority(os.constants.priority.PRIORITY_LOW));
  // When memory runs out, Linux ends this process first.
  quietly(() => fs.writeFileSync('/proc/self/oom_score_adj', '1000'));
  const sharp = loadSharp().then((s) => { s.concurrency(1); return s; });
  process.on('disconnect', () => process.exit());
  process.on('message', async ({ body, size }: { body: Uint8Array; size: Size }) => {
    const answer: Answer = await sharp.then((s) => encode(s, body, size)).then((made) => ({ made }), (e) => ({ why: String((e as Error)?.message ?? e) }));
    process.send!(answer, undefined, undefined, () => undefined);
  });
}
