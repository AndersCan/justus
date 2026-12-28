/** Far fewer than the arguments one call can take. */
const PIECE_BYTES = 4096;

/** Bytes as text, one character per byte. Not TextDecoder: Bare has none. */
export function latinText(bytes: Uint8Array): string {
  let text = "";
  for (let at = 0; at < bytes.length; at += PIECE_BYTES) {
    text += String.fromCharCode(...bytes.subarray(at, at + PIECE_BYTES));
  }
  return text;
}

export interface StartsWithTextOptions {
  text: string;
}

export function startsWithText(bytes: Uint8Array, options: StartsWithTextOptions): boolean {
  const { text } = options;
  return latinText(bytes.subarray(0, text.length)) === text;
}
