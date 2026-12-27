/** Bytes as text, one character per byte. Not TextDecoder: Bare has none. */
export function latinText(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return text;
}

export interface StartsWithTextOptions {
  text: string;
}

export function startsWithText(bytes: Uint8Array, options: StartsWithTextOptions): boolean {
  const { text } = options;
  return latinText(bytes.subarray(0, text.length)) === text;
}
