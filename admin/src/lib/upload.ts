// Uploads of the media screen and the picture chooser: a small file goes in one media.upload request, a bigger one in parts with media.uploadChunk,
// because every server has a cap on the request body (a low one on Cloudflare Workers).

import { fileNameFor } from '../../../src/core/util.js'; // with .js: a test of the server reads this file too, and Node's rules ask for it

export const MAX_MEDIA_BYTES = 15 * 1024 * 1024;

/** Most bytes sent in one request; also the largest part media.uploadChunk takes. */
export const PART_BYTES = 4 * 1024 * 1024;

type Call = <T = any>(name: string, input: Record<string, unknown>) => Promise<T>;

export async function toBase64(data: Blob): Promise<string> {
  const bytes = new Uint8Array(await data.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Store a file under a media path; resolves to the stored media item. `more`: with `overwrite` it takes the place of the file that is there,
 *  whose description is gone unless `alt` brings it along. */
export async function uploadFile<T = unknown>(call: Call, file: Blob, path: string, more: { overwrite?: boolean; alt?: Record<string, string> } = {}): Promise<T> {
  if (file.size <= PART_BYTES) return call<T>('media.upload', { data: await toBase64(file), path, ...more });
  let upload: string | undefined;
  for (let index = 0; ; index++) {
    const end = (index + 1) * PART_BYTES;
    const done = end >= file.size;
    const r = await call('media.uploadChunk', { ...(upload ? { upload } : {}), index, data: await toBase64(file.slice(end - PART_BYTES, end)), ...(done ? { done, path, ...more } : {}) });
    if (done) return r as T;
    upload = (r as { upload: string }).upload;
  }
}

/** Store a file under its own name; when the name is taken, under "name-2", "name-3"… A name without Latin letters gives the next number, "file-12.jpg". */
export async function uploadNew<T = unknown>(call: Call, file: File): Promise<T> {
  const there = new Set<string>();
  let numbered = false, from = 1;
  const named = () => fileNameFor(file.name, (path) => { numbered = true; return there.has(path); }, { from });
  const own = named();
  let path = own;
  if (numbered) {
    const all = await call<{ total: number; media: { path: string }[] }>('media.list', { limit: 1000 });
    for (const m of all.media) there.add(m.path);
    from = all.total + 1;
    path = named();
  }
  for (let n = 2; ; n++) {
    try {
      return await uploadFile<T>(call, file, path);
    } catch (e) {
      if ((e as { code?: string }).code !== 'media_exists' || n > 50) throw e;
    }
    there.add(path);
    path = numbered ? named() : own.replace(/\.[^.]*$/, `-${n}$&`);
  }
}
