import type { Files } from "../../src/ports/files.ts";

interface FailingReadsOptions {
  times: number;
}

/** `files` whose first `times` whole-file reads fail, as a bad disk does; the rest work. */
export function failingReads(files: Files, options: FailingReadsOptions): Files {
  let left = options.times;
  const readFileSync = ((...args: Parameters<Files["readFileSync"]>) => {
    if (left > 0) {
      left -= 1;
      throw new Error("EIO: i/o error, read");
    }
    return files.readFileSync(...args);
  }) as Files["readFileSync"];
  return { ...files, readFileSync };
}
