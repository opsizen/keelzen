// MP4 and WebM files: what they are by their first bytes, and the size of the picture from their headers. No runtime needed.

export const VIDEO_TYPES: Record<string, string> = { mp4: 'video/mp4', webm: 'video/webm' };
export const isVideo = (mime: string) => /^video\//.test(mime);
/** The window up to which <kz-video> shows its mobile files, as in the other phone rules of the platform's CSS. */
export const PHONE = '(max-width:767px)';

/** Parts (boxes of MP4, elements of WebM) that are looked at to find the size. Files have some dozens before it; a made-up one has millions of empty ones. */
const MAX_PARTS = 10_000;
/** Counts the parts of one file and throws when there are too many. */
const counter = () => { let left = MAX_PARTS; return () => { if (--left < 0) throw new Error('too many parts'); }; };

const text = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
/** Brands of an MP4 that browsers play. QuickTime (.mov, "qt"), sound (M4A) and pictures (HEIC) have the same container but others. */
const MP4_BRAND = /^(?:iso[m2-9a]|mp4[12]|avc1|dash|MSNV|mmp4|cmf[cs]|M4V[ HP]|f4v )$/;

/** "video/mp4" or "video/webm" from the first bytes; undefined for everything else, also for .mov and .mkv. */
export function sniffVideo(b: Uint8Array): string | undefined {
  if (text(b, 4, 4) === 'ftyp') {
    const end = Math.min(((b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!) >>> 0, b.length, 256);
    const major = text(b, 8, 4);
    if (/^(?:qt  |M4[AB] |hei|hev|mif|msf|avi)/.test(major)) return undefined;
    for (let at = 8; at + 4 <= end; at += at === 8 ? 8 : 4) if (MP4_BRAND.test(text(b, at, 4))) return VIDEO_TYPES.mp4;
    return undefined;
  }
  // EBML header; its DocType says "webm" or "matroska".
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3 && text(b, 4, 60).includes('\x42\x82\x84webm')) return VIDEO_TYPES.webm;
  return undefined;
}

/** A film that browsers do not play, like .mov, .mkv and .avi, by its first bytes. */
export const isFilm = (b: Uint8Array): boolean => !sniffVideo(b) && ((text(b, 4, 4) === 'ftyp' && !/^(?:M4[AB] |hei|hev|mif|msf|avi)/.test(text(b, 8, 4)))
  || /^(?:moov|mdat|wide)$/.test(text(b, 4, 4)) || text(b, 0, 4) === '\x1aE\xdf\xa3' || (text(b, 0, 4) === 'RIFF' && text(b, 8, 4) === 'AVI '));

/** Width and height of the picture as it is shown; null when the headers do not say. */
export function probeVideo(b: Uint8Array, mime: string): { width: number; height: number } | null {
  try {
    const size = mime === VIDEO_TYPES.mp4 ? mp4Size(b) : mime === VIDEO_TYPES.webm ? webmSize(b) : null;
    return size && size.width > 0 && size.height > 0 ? size : null;
  } catch {
    return null; // cut off or damaged: the file is stored, only without its size
  }
}

function mp4Size(b: Uint8Array): { width: number; height: number } | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), part = counter();
  const find = (from: number, to: number, type: string, use: (start: number, end: number) => { width: number; height: number } | null) => {
    for (let at = from; at + 8 <= to;) {
      part();
      let size = dv.getUint32(at), head = 8;
      if (size === 1) { size = Number(dv.getBigUint64(at + 8)); head = 16; }
      if (size === 0) size = to - at;
      if (size < head) return null;
      const found = text(b, at + 4, 4) === type ? use(at + head, Math.min(at + size, to)) : null;
      if (found) return found;
      at += size;
    }
    return null;
  };
  return find(0, b.length, 'moov', (s, e) => find(s, e, 'trak', (s2, e2) => find(s2, e2, 'tkhd', (at) => {
    const matrix = at + (b[at] === 1 ? 52 : 40);
    const [width, height] = [dv.getUint32(matrix + 36) >>> 16, dv.getUint32(matrix + 40) >>> 16];
    if (!width || !height) return null; // the track of the sound
    // Phones store an upright film lying down, with a quarter turn in the matrix.
    return dv.getInt32(matrix) === 0 && dv.getInt32(matrix + 16) === 0 ? { width: height, height: width } : { width, height };
  })));
}

function webmSize(b: Uint8Array): { width: number; height: number } | null {
  /** A number of variable length: `keep` leaves its length marker in, as the ids are written. */
  const vint = (at: number, keep: boolean): [value: number, next: number] => {
    const length = Math.clz32(b[at]!) - 23;
    if (length > 8 || at + length > b.length) throw new Error('not EBML');
    let v = keep ? b[at]! : b[at]! & (0xff >> length);
    let open = !keep && v === 0xff >> length;
    for (let i = 1; i < length; i++) { v = v * 256 + b[at + i]!; open &&= b[at + i] === 0xff; }
    return [open ? Infinity : v, at + length];
  };
  const out = { width: 0, height: 0 }, part = counter();
  const walk = (from: number, to: number): boolean => {
    for (let at = from; at < to;) {
      part();
      const [id, sizeAt] = vint(at, true);
      const [size, start] = vint(sizeAt, false);
      const end = Math.min(start + size, to);
      // Segment, Tracks, TrackEntry, Video; a Cluster is where the film itself begins.
      if ([0x18538067, 0x1654ae6b, 0xae, 0xe0].includes(id)) { if (walk(start, end)) return true; }
      else if (id === 0x1f43b675) return true;
      else if (id === 0xb0 || id === 0xba) {
        let v = 0;
        if (end - start > 8) throw new Error('not a number');
        for (let i = start; i < end; i++) v = v * 256 + b[i]!;
        out[id === 0xb0 ? 'width' : 'height'] = v;
        if (out.width && out.height) return true;
      }
      at = end;
    }
    return false;
  };
  walk(0, b.length);
  return out;
}
