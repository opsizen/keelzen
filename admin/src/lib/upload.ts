// Uploads of the media screen and the picture chooser: a small file goes in one media.upload request, a bigger one in parts with media.uploadChunk,
// because every server has a cap on the request body (a low one on Cloudflare Workers).

export const MAX_MEDIA_BYTES = 15 * 1024 * 1024;
/** The name of a file as the last part of a media path, at most 80 characters with its ending. */
export const cleanName = (n: string) => {
  const name = n.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|-+$/g, '');
  const ending = /\.[a-z0-9]{1,5}$/.exec(name)?.[0] ?? '';
  return name.slice(0, name.length - ending.length).slice(0, 80 - ending.length) + ending || 'file';
};

/** Most bytes sent in one request; also the largest part media.uploadChunk takes. */
export const PART_BYTES = 4 * 1024 * 1024;

type Call = <T = any>(name: string, input: Record<string, unknown>) => Promise<T>;

export async function toBase64(data: Blob): Promise<string> {
  const bytes = new Uint8Array(await data.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Store a file under a media path; resolves to the stored media item. */
export async function uploadFile<T = unknown>(call: Call, file: Blob, path: string): Promise<T> {
  if (file.size <= PART_BYTES) return call<T>('media.upload', { data: await toBase64(file), path });
  let upload: string | undefined;
  for (let index = 0; ; index++) {
    const end = (index + 1) * PART_BYTES;
    const done = end >= file.size;
    const r = await call('media.uploadChunk', { ...(upload ? { upload } : {}), index, data: await toBase64(file.slice(end - PART_BYTES, end)), ...(done ? { done, path } : {}) });
    if (done) return r as T;
    upload = (r as { upload: string }).upload;
  }
}

/** Store a file under its own name; when the name is taken, under "name-2", "name-3"… */
export async function uploadNew<T = unknown>(call: Call, file: File): Promise<T> {
  const name = cleanName(file.name);
  for (let n = 1; ; n++) {
    try {
      return await uploadFile<T>(call, file, n === 1 ? name : name.replace(/(\.[^.]*)?$/, `-${n}$1`));
    } catch (e) {
      if ((e as { code?: string }).code !== 'media_exists' || n >= 50) throw e;
    }
  }
}
