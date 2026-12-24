import type { JobWriter } from "../shrink/shrink-job";

const HEADER_BYTES = 8;
const SLOT_BYTES = 8;
/** The size that Mediabunny notes for an empty media box, before it knows the real one. */
const PLACEHOLDER = 16n;

/**
 * Mediabunny keeps room for a 64-bit size in the media box. When a 32-bit size is enough it leaves
 * the placeholder behind, and the validator refuses bytes that no track accounts for.
 */
export function clearSizeSlot(writer: JobWriter): void {
  let position = 0;
  while (true) {
    const header = viewOf(writer.read(position, HEADER_BYTES));
    if (header.byteLength < HEADER_BYTES) {
      return;
    }
    const size = header.getUint32(0);
    if (size < HEADER_BYTES) {
      return;
    }
    if (typeOf(header) === "mdat") {
      break;
    }
    position += size;
  }
  const slot = viewOf(writer.read(position + HEADER_BYTES, SLOT_BYTES));
  if (slot.byteLength === SLOT_BYTES && slot.getBigUint64(0) === PLACEHOLDER) {
    writer.write(new Uint8Array(SLOT_BYTES), position + HEADER_BYTES);
  }
}

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function typeOf(header: DataView): string {
  return String.fromCharCode(...[4, 5, 6, 7].map((offset) => header.getUint8(offset)));
}
