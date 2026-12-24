// Range requests (RFC 9110 §14) for media: Safari plays no video without them, and a player that is moved forward asks for a part.
import type { ByteRange } from '../core/ports.js';

/**
 * What a Range header asks of a file of `size` bytes: one part; "none" when no byte of the file is in it, or its end is before its start (416); undefined for the
 * whole file: no header, another unit, several parts or something unreadable, which a server may all answer with 200.
 */
export function rangeOf(header: string | undefined, size: number): ByteRange | 'none' | undefined {
  const m = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header ?? '');
  if (!m || (!m[1] && !m[2])) return undefined;
  const last = size - 1;
  if (!m[1]) return Number(m[2]) && size ? { start: Math.max(0, size - Number(m[2])), end: last } : 'none';
  const start = Number(m[1]);
  return start > last || (m[2] && Number(m[2]) < start) ? 'none' : { start, end: m[2] ? Math.min(Number(m[2]), last) : last };
}

/** Whether a 206 has the whole file in it, as the answer to "bytes=0-", with which browsers begin a video. */
export const isWhole = (contentRange: string | null): boolean => {
  const m = /^bytes 0-(\d+)\/(\d+)$/.exec(contentRange ?? '');
  return !!m && Number(m[1]) + 1 === Number(m[2]);
};
