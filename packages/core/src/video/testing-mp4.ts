import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { VideoFile } from "./mp4/read-exactly";

const FIXTURES = fileURLToPath(new URL("../../fixtures/video/", import.meta.url));

/** Bytes before the first child box, for boxes that hold fields as well as children. */
const FIELD_BYTES: Readonly<Record<string, number>> = { stsd: 8, avc1: 78 };

/** The box to change and its new payload. Returning undefined removes the box. */
export interface PatchOptions {
  /** Box types from the top level down, such as moov, trak, edts, elst. The first match is taken. */
  path: readonly string[];
  edit: (payload: Uint8Array) => Uint8Array | undefined;
}

/** Bytes of a file in fixtures/video. */
export function fixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(FIXTURES + name));
}

/** A video file served from memory. */
export function fileOf(bytes: Uint8Array): VideoFile {
  return {
    size: bytes.length,
    read: (...[offset, length]) => Promise.resolve(bytes.subarray(offset, offset + length)),
  };
}

/** Joins byte arrays. */
export function concat(...parts: Uint8Array[]): Uint8Array {
  return new Uint8Array(Buffer.concat(parts));
}

/** Big-endian 32-bit values, as box fields store them. */
export function words(...values: number[]): Uint8Array {
  const bytes = new Uint8Array(values.length * 4);
  const view = new DataView(bytes.buffer);
  for (const [index, value] of values.entries()) {
    view.setUint32(index * 4, value);
  }
  return bytes;
}

/** One box: 32-bit size, type, payload. */
export function box(type: string, ...parts: Uint8Array[]): Uint8Array {
  const payload = concat(...parts);
  return concat(words(payload.length + 8), Buffer.from(type, "latin1"), payload);
}

/**
 * The file with one box changed and every enclosing size corrected. Chunk offsets are not moved,
 * so the file must hold its media before its index when the length changes.
 */
export function patchBox(bytes: Uint8Array, options: PatchOptions): Uint8Array {
  const [wanted, ...rest] = options.path;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let start = 0;
  while (start < bytes.length) {
    const end = start + view.getUint32(start);
    const type = Buffer.from(bytes.subarray(start + 4, start + 8)).toString("latin1");
    if (type === wanted) {
      const payload = bytes.subarray(start + 8, end);
      const fields = rest.length === 0 ? 0 : (FIELD_BYTES[type] ?? 0);
      const changed =
        rest.length === 0
          ? options.edit(payload)
          : patchBox(payload.subarray(fields), { path: rest, edit: options.edit });
      const patched =
        changed === undefined ? [] : [box(type, payload.subarray(0, fields), changed)];
      return concat(bytes.subarray(0, start), ...patched, bytes.subarray(end));
    }
    start = end;
  }
  throw new Error(`no ${wanted} box`);
}
