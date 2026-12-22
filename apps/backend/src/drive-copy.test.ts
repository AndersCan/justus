import { describe, expect, it } from "vite-plus/test";
import type { Drive, DriveWriter, RangeRead } from "./ports/drive-store.ts";
import { copyFile } from "./drive-copy.ts";

const BYTES = 3;

interface SourceOptions {
  size?: number;
  chunks?: number;
  after?: unknown;
  missing?: boolean;
}

interface TargetLog {
  writes: number;
  ended: boolean;
  aborted: boolean;
}

interface CopyCaseOptions {
  from: Pick<Drive, "readRange">;
  to: Pick<Drive, "writeStream">;
}

function timeoutError(): Error {
  return Object.assign(new Error("timed out"), { code: "REQUEST_TIMEOUT" });
}

// A source whose stream yields `chunks` parts, then throws `after` when given.
function source(options: SourceOptions) {
  const chunks = options.chunks ?? 2;
  const stream = {
    destroyed: false,
    on: () => stream,
    destroy() {
      this.destroyed = true;
    },
    async *[Symbol.asyncIterator]() {
      for (let index = 0; index < chunks; index++) yield new Uint8Array(BYTES);
      if (options.after !== undefined) throw options.after;
    },
  };
  const read: RangeRead = options.missing
    ? { kind: "missing" }
    : {
        kind: "open",
        metadata: {},
        size: options.size ?? chunks * BYTES,
        start: 0,
        end: Infinity,
        stream,
      };
  return { stream, from: { readRange: () => Promise.resolve(read) } };
}

function target() {
  const log: TargetLog = { writes: 0, ended: false, aborted: false };
  const writer: DriveWriter = {
    write: () => {
      log.writes++;
      return Promise.resolve();
    },
    end: () => {
      log.ended = true;
      return Promise.resolve();
    },
    abort: () => {
      log.aborted = true;
      return Promise.resolve();
    },
  };
  return { log, to: { writeStream: () => writer } };
}

function copyCase(options: CopyCaseOptions) {
  return { ...options, path: "/f.bin", timeoutMs: 100 };
}

describe("copyFile", () => {
  it("copies every part and ends the target", async () => {
    const { log, to } = target();
    const result = await copyFile(copyCase({ from: source({ chunks: 2 }).from, to }));
    expect(result).toBe("copied");
    expect(log).toEqual({ writes: 2, ended: true, aborted: false });
  });

  it("a timeout mid-copy returns timedOut and leaves nothing on the target", async () => {
    const { log, to } = target();
    const src = source({ chunks: 1, after: timeoutError(), size: 2 * BYTES });
    const result = await copyFile(copyCase({ from: src.from, to }));
    expect(result).toBe("timedOut");
    expect(log).toEqual({ writes: 1, ended: false, aborted: true });
    expect(src.stream.destroyed).toBe(true);
  });

  it("an error that is not a timeout is rethrown and leaves nothing on the target", async () => {
    const { log, to } = target();
    const src = source({ chunks: 1, after: new Error("disk gone"), size: 2 * BYTES });
    await expect(copyFile(copyCase({ from: src.from, to }))).rejects.toThrow("disk gone");
    expect(log).toEqual({ writes: 1, ended: false, aborted: true });
  });

  it("a size mismatch fails the copy and leaves nothing on the target", async () => {
    const { log, to } = target();
    const src = source({ chunks: 2, size: 5 * BYTES });
    await expect(copyFile(copyCase({ from: src.from, to }))).rejects.toThrow("has 6 of 15 bytes");
    expect(log).toEqual({ writes: 2, ended: false, aborted: true });
  });

  it("a missing source returns missing and never opens the target", async () => {
    const { log, to } = target();
    const opened = { count: 0 };
    const result = await copyFile(
      copyCase({
        from: source({ missing: true }).from,
        to: { writeStream: () => (opened.count++, to.writeStream()) },
      }),
    );
    expect(result).toBe("missing");
    expect(opened.count).toBe(0);
    expect(log).toEqual({ writes: 0, ended: false, aborted: false });
  });

  it("a read that times out returns timedOut and never opens the target", async () => {
    const { log, to } = target();
    const opened = { count: 0 };
    const from = { readRange: () => Promise.resolve({ kind: "timedOut" as const }) };
    const result = await copyFile(
      copyCase({
        from,
        to: { writeStream: () => (opened.count++, to.writeStream()) },
      }),
    );
    expect(result).toBe("timedOut");
    expect(opened.count).toBe(0);
    expect(log).toEqual({ writes: 0, ended: false, aborted: false });
  });

  it("a target that cannot open rethrows and destroys the source stream", async () => {
    const src = source({ chunks: 1, size: BYTES });
    const to = {
      writeStream: () => {
        throw new Error("no space");
      },
    };
    await expect(copyFile(copyCase({ from: src.from, to }))).rejects.toThrow("no space");
    expect(src.stream.destroyed).toBe(true);
  });
});
