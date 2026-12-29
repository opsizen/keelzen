// A file for buyers on its way to the website: in parts, read part by part, and on from where it was after a break. What the server does with the parts is in tests/shop-files.test.ts.
import { describe, expect, it, vi } from 'vitest';
import { sha256Add, sha256Of } from '../../src/core/sha256';
import { ApiError } from '../src/lib/api';
import { fileName, uploadProduct } from '../src/lib/productUpload';
import { PART_BYTES } from '../src/lib/upload';

const bytes = new Uint8Array(PART_BYTES * 2 + 1234).map((_, i) => (i * 7 + (i >> 9)) % 251);
const hash = (b: Uint8Array) => sha256Of(sha256Add('', b));
const cut = () => new ApiError({ code: 'network', message: 'no connection' });

/** A file that says how much of it was read at once. */
function pick(content: Uint8Array<ArrayBuffer> = bytes) {
  const file = new File([content], 'guide.zip'), read: number[] = [], slice = file.slice.bind(file);
  file.arrayBuffer = () => { throw new Error('read as a whole'); };
  file.slice = (from, to) => { const part = slice(from, to); read.push(part.size); return part; };
  return { file, read };
}
/** The website: it keeps the parts in order, and says what it has. `breaks`: at these calls the connection is gone. */
function website(breaks: number[] = [], had = new Uint8Array()) {
  let kept = had, stored = '', calls = 0;
  const parts: number[] = [];
  const call = async (name: string, { index, data, done, sha256 }: any): Promise<any> => {
    expect(name).toBe('products.versions.upload');
    if (breaks.includes(++calls)) throw cut();
    if (data !== undefined) {
      expect(index).toBe(kept.length / PART_BYTES);
      const part = Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), all = new Uint8Array(kept.length + part.length);
      all.set(kept);
      all.set(part, kept.length);
      kept = all;
      parts.push(index);
    }
    if (done) { expect(sha256).toBe(hash(kept)); stored = sha256; }
    return stored ? { done: true, size: kept.length, sha256: stored } : { done: false, next: Math.floor(kept.length / PART_BYTES), received: kept.length, sha256: kept.length ? hash(kept) : null };
  };
  return { call, parts, get stored() { return stored; }, get size() { return kept.length; } };
}

describe('a file for buyers', () => {
  it('goes in parts, is never read as a whole, and says how far it is', async () => {
    const { file, read } = pick(), site = website(), sent: number[] = [];
    await uploadProduct(site.call, { product: 'guide', version: '1.0', file }, { sent: (n) => sent.push(n), pause: 0 });
    expect(site.stored).toBe(hash(bytes));
    expect(site.parts).toEqual([0, 1, 2]);
    expect(Math.max(...read)).toBe(PART_BYTES);
    expect(sent).toEqual([0, PART_BYTES, PART_BYTES * 2, bytes.length]);
  });

  it('tries a part again after the connection broke, and gives up after five new tries', async () => {
    const site = website([3, 4]);
    await uploadProduct(site.call, { product: 'guide', version: '1.0', file: pick().file }, { pause: 0 });
    expect(site.stored).toBe(hash(bytes));
    const gone = vi.fn(async () => { throw cut(); });
    await expect(uploadProduct(gone, { product: 'guide', version: '1.0', file: pick().file }, { pause: 0 })).rejects.toThrow('no connection');
    expect(gone).toHaveBeenCalledTimes(6);
  });

  it('goes on with the parts that are missing, and from the start when the beginning is that of another file', async () => {
    const same = website([], bytes.slice(0, PART_BYTES));
    await uploadProduct(same.call, { product: 'guide', version: '1.0', file: pick().file }, { pause: 0 });
    expect(same.parts).toEqual([1, 2]);
    const calls: any[] = [], other = async (_: string, x: any): Promise<any> => { calls.push(x); return calls.length === 1 ? { done: false, next: 1, received: PART_BYTES, sha256: hash(new Uint8Array(PART_BYTES)) } : { done: !!x.done, sha256: null }; };
    await uploadProduct(other, { product: 'guide', version: '1.0', file: pick().file }, { pause: 0 });
    expect(calls.map((x) => x.index).filter((x) => x !== undefined)).toEqual([0, 1, 2]);
  });

  it('sends nothing that is there already, stops when somebody closes the window, and passes on a refusal at once', async () => {
    const there = website();
    await uploadProduct(there.call, { product: 'guide', version: '1.0', file: pick().file }, { pause: 0 });
    await uploadProduct(there.call, { product: 'guide', version: '1.0', file: pick().file }, { pause: 0 });
    expect(there.parts).toEqual([0, 1, 2]);
    const stop = new AbortController(), site = website();
    await expect(uploadProduct(site.call, { product: 'guide', version: '1.0', file: pick().file }, { signal: stop.signal, pause: 0, sent: (n) => { if (n) stop.abort(); } })).rejects.toThrow();
    expect(site.parts).toEqual([0]);
    const refused = vi.fn(async () => { throw new ApiError({ code: 'version_released', message: 'no' }); });
    await expect(uploadProduct(refused, { product: 'guide', version: '1.0', file: pick().file }, { pause: 0 })).rejects.toThrow('no');
    expect(refused).toHaveBeenCalledTimes(1);
  });

  it('has a name that every system can store', () => {
    expect(['guide.zip', 'a/b:c?.pdf', '..secret', ' . ', 'Anleitung für Räder.pdf'].map(fileName)).toEqual(['guide.zip', 'a-b-c-.pdf', 'secret', 'file', 'Anleitung für Räder.pdf']);
  });
});
