// Synchronous SHA-256 (FIPS 180-4) in plain TypeScript: content addressing of snapshot objects and token hashes
// must be synchronous and must run on every runtime (Node, Workers), so no node:crypto and no async crypto.subtle.
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const enc = new TextEncoder();

const START = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];

/** Takes the first `total` bytes of `view`, whole blocks of 64, into the hash `h`. */
function blocks(h: Uint32Array, view: DataView, total: number): void {
  const w = new Uint32Array(64);
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15]!, b = w[i - 2]!;
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let a = h[0]!, b = h[1]!, c = h[2]!, d = h[3]!, e = h[4]!, f = h[5]!, g = h[6]!, hh = h[7]!; // one by one: a destructuring takes twice the time of all the rest
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K[i]! + w[i]!) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0]! + a) >>> 0; h[1] = (h[1]! + b) >>> 0; h[2] = (h[2]! + c) >>> 0; h[3] = (h[3]! + d) >>> 0;
    h[4] = (h[4]! + e) >>> 0; h[5] = (h[5]! + f) >>> 0; h[6] = (h[6]! + g) >>> 0; h[7] = (h[7]! + hh) >>> 0;
  }
}

/** The end: `rest` are the bytes since the last whole block, `len` counts all of them. */
function finish(h: Uint32Array, rest: Uint8Array, len: number): Uint8Array {
  const total = Math.ceil((rest.length + 9) / 64) * 64, buf = new Uint8Array(total), view = new DataView(buf.buffer);
  buf.set(rest);
  buf[rest.length] = 0x80;
  const bits = len * 8;
  view.setUint32(total - 8, Math.floor(bits / 0x100000000));
  view.setUint32(total - 4, bits >>> 0);
  blocks(h, view, total);
  const out = new Uint8Array(32), ov = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) ov.setUint32(i * 4, h[i]!);
  return out;
}

export function sha256Bytes(input: string | Uint8Array): Uint8Array {
  const msg = typeof input === 'string' ? enc.encode(input) : input;
  return finish(Uint32Array.from(START), msg, msg.length);
}

/**
 * The same digest from part to part, for a file that is never whole in memory. `state` says how far it got, as a text to store beside the parts: the hash so far, the
 * number of bytes, and the bytes that fill no block of 64 yet. '' is the beginning.
 */
export function sha256Add(state: string, part: Uint8Array): string {
  const { h, len, rest } = stateOf(state), open = rest.length + part.length, whole = open - (open % 64);
  // Only what stands between two parts is put together; everything else is read where it is.
  const head = rest.length && whole ? 64 - rest.length : 0;
  if (head) {
    const block = new Uint8Array(64);
    block.set(rest);
    block.set(part.subarray(0, head), rest.length);
    blocks(h, new DataView(block.buffer), 64);
  }
  const inPart = whole ? whole - (head ? 64 : 0) : 0;
  if (inPart) blocks(h, new DataView(part.buffer, part.byteOffset + head, inPart), inPart);
  const left = whole ? part.subarray(head + inPart) : new Uint8Array([...rest, ...part]);
  return `${Array.from(h, (x) => x.toString(16).padStart(8, '0')).join('')}.${len + part.length}.${toHex(left)}`;
}
/** The digest of everything that `state` has seen. It can go on afterwards. */
export function sha256Of(state: string): string {
  const { h, len, rest } = stateOf(state);
  return toHex(finish(h, rest, len));
}
function stateOf(state: string): { h: Uint32Array; len: number; rest: Uint8Array } {
  const [h = '', len = '0', rest = ''] = state.split('.');
  return { h: Uint32Array.from(h ? h.match(/.{8}/g)!.map((x) => parseInt(x, 16)) : START), len: Number(len), rest: Uint8Array.from(rest.match(/../g) ?? [], (x) => parseInt(x, 16)) };
}

export const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
export const sha256Hex = (input: string | Uint8Array) => toHex(sha256Bytes(input));
/** The same digest from the runtime's own Web Crypto: fast and without a second copy, for media files, where waiting is fine. */
export const sha256HexNative = async (input: Uint8Array) => toHex(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', input as Uint8Array<ArrayBuffer>)));

/** HMAC-SHA-256 (RFC 2104) as hex: signed values such as the preview cookie. */
export function hmacSha256Hex(key: string | Uint8Array, message: string | Uint8Array): string {
  let k = typeof key === 'string' ? enc.encode(key) : key;
  if (k.length > 64) k = sha256Bytes(k);
  const msg = typeof message === 'string' ? enc.encode(message) : message;
  const inner = new Uint8Array(64 + msg.length);
  const outer = new Uint8Array(64 + 32);
  for (let i = 0; i < 64; i++) {
    const b = k[i] ?? 0;
    inner[i] = b ^ 0x36;
    outer[i] = b ^ 0x5c;
  }
  inner.set(msg, 64);
  outer.set(sha256Bytes(inner), 64);
  return toHex(sha256Bytes(outer));
}

/** Compare two strings in time independent of where they differ. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
