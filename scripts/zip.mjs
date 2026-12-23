// Writes a zip file with what Node has built in, so no zip program is needed. The same files always give the same bytes: every
// entry has the same date. For packages of a few megabytes; no ZIP64, so at most 65,535 files and 4 GB.
import zlib from 'node:zlib';

const DATE = (1 << 5) | 1; // 1980-01-01, the first day the format knows
const UTF8 = 0x0800;
const MODE = 0o100644; // a plain file that everybody may read

/** The bytes of a zip with `files`: [{ name: 'folder/file.txt', data: Buffer }]. */
export function zip(files) {
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const { name, data } of files) {
    const path = Buffer.from(name);
    const body = zlib.deflateRawSync(data, { level: 9 });
    // The fields that the header in front of a file and its line in the directory have in common.
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0); // needs version 2.0
    common.writeUInt16LE(UTF8, 2);
    common.writeUInt16LE(8, 4); // deflate
    common.writeUInt16LE(DATE, 8);
    common.writeUInt32LE(zlib.crc32(data), 10);
    common.writeUInt32LE(body.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(path.length, 22);

    const line = Buffer.alloc(46);
    line.writeUInt32LE(0x02014b50, 0);
    line.writeUInt16LE((3 << 8) | 20, 4); // made on Unix, so the file mode below counts
    common.copy(line, 6);
    line.writeUInt32LE(MODE * 0x10000, 38);
    line.writeUInt32LE(offset, 42);
    directory.push(line, path);

    parts.push(Buffer.from([0x50, 0x4b, 3, 4]), common, path, body);
    offset += 4 + common.length + path.length + body.length;
  }
  const size = directory.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...directory, end]);
}
