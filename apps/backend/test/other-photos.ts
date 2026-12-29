/** Files that other apps draw and Justus only passes on: as much of each as tells what it is. */

export function gifFile(): Buffer {
  return Buffer.from("GIF89a and its picture");
}

interface BrandOptions {
  main: string;
  others?: string[];
}

/** An ftyp box with these brands, and some bytes after it. */
export function fileOfBrands(options: BrandOptions): Buffer {
  const { main, others = [] } = options;
  const size = Buffer.alloc(4);
  size.writeUInt32BE(16 + others.length * 4);
  const brands = others.join("");
  return Buffer.concat([size, Buffer.from(`ftyp${main}\0\0\0\0${brands}`), Buffer.alloc(40)]);
}

interface TiffOptions {
  tags: number[];
  isLittle?: boolean;
  /** Where the list of tags starts. */
  listAt?: number;
}

export function tiffFile(options: TiffOptions): Buffer {
  const { tags, isLittle = true, listAt = 8 } = options;
  const bytes = Buffer.alloc(listAt + 2 + tags.length * 12);
  function put(value: number, { at }: { at: number }) {
    if (isLittle) bytes.writeUInt16LE(value, at);
    else bytes.writeUInt16BE(value, at);
  }
  bytes.write(isLittle ? "II" : "MM", 0);
  put(42, { at: 2 });
  if (isLittle) bytes.writeUInt32LE(listAt, 4);
  else bytes.writeUInt32BE(listAt, 4);
  put(tags.length, { at: listAt });
  for (const [index, tag] of tags.entries()) put(tag, { at: listAt + 2 + index * 12 });
  return bytes;
}
