/** What a `Range` header asks of a file: all of it, the bytes `start` to `end` inclusive, or bytes it does not have. */
export type AskedRange =
  | { kind: "whole" }
  | { kind: "part"; start: number; end: number }
  | { kind: "outside" };

export interface AskedRangeOptions {
  /** Length of the file. */
  size: number;
}

const ONE_RANGE = /^bytes=[ \t]*(\d*)-(\d*)[ \t]*$/i;

/** A header that is malformed, in another unit or for several parts is ignored, as RFC 9110 14.2 allows: the answer is the whole file. */
export function askedRange(header: string | undefined, options: AskedRangeOptions): AskedRange {
  const { size } = options;
  const match = ONE_RANGE.exec(header ?? "");
  if (!match) return { kind: "whole" };
  const [, first = "", last = ""] = match;
  if (first === "" && last === "") return { kind: "whole" };
  if (first === "") {
    const length = Math.min(Number(last), size);
    if (length === 0) return { kind: "outside" };
    return { kind: "part", start: size - length, end: size - 1 };
  }
  const start = Number(first);
  if (last !== "" && Number(last) < start) return { kind: "whole" };
  if (start >= size) return { kind: "outside" };
  const end = last === "" ? size - 1 : Math.min(Number(last), size - 1);
  return { kind: "part", start, end };
}
