// Sends a file that buyers get, in parts, as scripts/product-upload.mjs does from a command line: it may have hundreds of MB, so it is never read as a whole. After a break it goes on
// where it was: the website says how far it got, and that part of the file has to be the same here.
import { sha256Add, sha256Of } from '../../../src/core/sha256';
import { isCutOff } from './api';
import { PART_BYTES, toBase64 } from './upload';

export const MAX_PRODUCT_BYTES = 500 * 1024 * 1024;
const TRIES = 5;

type Call = <T = any>(name: string, input: Record<string, unknown>) => Promise<T>;
interface State { done: boolean; next?: number; received?: number; size?: number; sha256: string | null }

/** The name of a file as every system can store it, and as the server takes it. */
export const fileName = (name: string): string => name.replace(/[\\/:*?"<>|\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '-').replace(/^[.\s]+/, '').slice(0, 150).replace(/[.\s]+$/, '') || 'file';

/**
 * `sent`: how many bytes the website has, after each part. `pause`: the wait before the first new try in ms, which doubles each time. When the website does not answer for longer, it fails like the
 * last try, and the same call goes on later.
 */
export async function uploadProduct(call: Call, { product, version, file }: { product: string; version: string; file: File }, { sent = () => {}, signal, pause = 1000 }: { sent?: (bytes: number) => void; signal?: AbortSignal; pause?: number } = {}): Promise<void> {
  const { size } = file;
  const send = async (more: Record<string, unknown> = {}): Promise<State> => {
    for (let n = 0; ; n++) {
      signal?.throwIfAborted();
      // The same part again is no problem: the website knows it when it has it already.
      try { return await call<State>('products.versions.upload', { product, version, file: fileName(file.name), ...more }); } catch (e) {
        if (!isCutOff(e) || n >= TRIES) throw e;
      }
      await new Promise((go) => setTimeout(go, pause * 2 ** n));
    }
  };
  const hashOf = async (end: number): Promise<string> => {
    let hash = '';
    for (let at = 0; at < end; at += PART_BYTES) { signal?.throwIfAborted(); hash = sha256Add(hash, new Uint8Array(await file.slice(at, Math.min(end, at + PART_BYTES)).arrayBuffer())); }
    return hash;
  };

  const was = await send();
  if (was.done && was.size === size && sha256Of(await hashOf(size)) === was.sha256) return sent(size);
  let index = 0, at = 0, hash = '';
  if (!was.done && was.received && was.received <= size) {
    const begun = await hashOf(was.received);
    if (sha256Of(begun) === was.sha256) [index, at, hash] = [was.next!, was.received, begun];
  }
  sent(at);
  for (; at < size; index++) {
    const part = file.slice(at, at + PART_BYTES);
    hash = sha256Add(hash, new Uint8Array(await part.arrayBuffer()));
    await send({ index, data: await toBase64(part) });
    at += part.size;
    sent(at);
  }
  await send({ done: true, sha256: sha256Of(hash) });
}
