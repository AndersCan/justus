import { isTimeout } from "./ports/drive-timeout";
import type { CopyResult, Drive, DriveWriter } from "./ports/drive-store";

/** How long a copy between drives waits for a next part of a file before it gives up. */
export const COPY_STALL_MS = 30_000;

/** How long the fetch of a photo that was cleared here waits for a next part when there is another way to go on. */
export const REFETCH_STALL_MS = 5_000;

export interface CopyFileOptions {
  from: Pick<Drive, "readRange">;
  to: Pick<Drive, "writeStream">;
  path: string;
  /** The longest wait for a next part of the file. */
  timeoutMs: number;
  /** Where the copy goes and what it says of itself; the same as the file when unset. */
  as?: { path: string; metadata?: Record<string, unknown> };
  /** Asked before each piece and before the file is finished. True ends the copy, which then throws. */
  shouldStop?: () => boolean;
}

/** Copies one file with its metadata (or `as`), a piece at a time. Anything but "copied" leaves nothing on `to`. */
export async function copyFile(options: CopyFileOptions): Promise<CopyResult> {
  const { from, to, path, timeoutMs } = options;
  const target = options.as?.path ?? path;
  const read = await from.readRange(path, { start: 0, end: Infinity, timeoutMs });
  if (read.kind === "missing" || read.kind === "timedOut") return read.kind;
  const file = { metadata: options.as?.metadata ?? read.metadata };
  if (read.kind === "outside") {
    await to.writeStream(target, file).end();
    return "copied";
  }
  let writer: DriveWriter | undefined;
  function throwIfStopped() {
    if (options.shouldStop?.()) throw new Error(`copy: ${path} was stopped`);
  }
  try {
    throwIfStopped();
    writer = to.writeStream(target, file);
    let copied = 0;
    for await (const chunk of read.stream) {
      throwIfStopped();
      copied += chunk.byteLength;
      await writer.write(chunk);
    }
    if (copied !== read.size) throw new Error(`copy: ${path} has ${copied} of ${read.size} bytes`);
    throwIfStopped();
    await writer.end();
    return "copied";
  } catch (thrown: unknown) {
    read.stream.destroy();
    await writer?.abort();
    if (isTimeout(thrown)) return "timedOut";
    throw thrown;
  }
}
