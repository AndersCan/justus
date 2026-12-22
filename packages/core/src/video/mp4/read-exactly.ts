/** Reads length bytes starting at offset. May reject or return fewer bytes; readExactly turns both into faults. */
export type ReadBytes = (offset: number, length: number) => Promise<Uint8Array>;

/** A file read by byte range. size is the file length in bytes. */
export interface VideoFile {
  size: number;
  read: ReadBytes;
}

/** Where and how many bytes to read. */
export interface ReadExactlyOptions {
  offset: number;
  length: number;
}

/**
 * Reads exactly length bytes at offset. Never rejects. A read that rejects or throws is "unreadable";
 * a range past the end of the file is "truncated" without reading; a short result is "truncated";
 * a long result or a value that is not a Uint8Array is "unreadable".
 */
export function readExactly(
  file: VideoFile,
  options: ReadExactlyOptions,
): Promise<Uint8Array | "unreadable" | "truncated"> {
  const isOutside =
    options.offset < 0 || options.length < 0 || options.offset + options.length > file.size;
  if (isOutside) {
    return Promise.resolve("truncated");
  }
  // The deferred call turns a synchronous throw from file.read into a rejection.
  const request = Promise.resolve().then(() => file.read(options.offset, options.length));
  return request.then(
    (value: unknown) => checkBytes(value, { length: options.length }),
    () => "unreadable",
  );
}

interface CheckBytesOptions {
  length: number;
}

function checkBytes(
  value: unknown,
  options: CheckBytesOptions,
): Uint8Array | "unreadable" | "truncated" {
  if (!(value instanceof Uint8Array)) {
    return "unreadable";
  }
  if (value.length < options.length) {
    return "truncated";
  }
  if (value.length > options.length) {
    return "unreadable";
  }
  return value;
}
