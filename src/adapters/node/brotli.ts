// Brotli of WOFF2 files (Ports.brotli).
import { promisify } from 'node:util';
import { brotliDecompress } from 'node:zlib';

const unpack = promisify(brotliDecompress);
export const unpackBrotli = async (body: Uint8Array, max: number): Promise<Uint8Array> => unpack(body, { maxOutputLength: Math.max(1, max) });
