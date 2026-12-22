import type { CopyResult, Drive } from "./ports/drive-store";

export interface CopyFileOptions {
  from: Pick<Drive, "readRange">;
  to: Pick<Drive, "writeStream">;
  path: string;
  /** The longest wait for a next part of the file. */
  timeoutMs: number;
}

function isTimeout(thrown: unknown): boolean {
  return (thrown as { code?: unknown } | null)?.code === "REQUEST_TIMEOUT";
}

/** Copies one file with its metadata, a piece at a time. Anything but "copied" leaves nothing on `to`. */
export async function copyFile(options: CopyFileOptions): Promise<CopyResult> {
  const { from, to, path, timeoutMs } = options;
  const read = await from.readRange(path, { start: 0, end: Infinity, timeoutMs });
  if (read.kind === "missing" || read.kind === "timedOut") return read.kind;
  const writer = to.writeStream(path, { metadata: read.metadata });
  if (read.kind === "outside") {
    await writer.end();
    return "copied";
  }
  try {
    let copied = 0;
    for await (const chunk of read.stream) {
      copied += chunk.byteLength;
      await writer.write(chunk);
    }
    if (copied !== read.size) throw new Error(`copy: ${path} has ${copied} of ${read.size} bytes`);
    await writer.end();
    return "copied";
  } catch (thrown: unknown) {
    read.stream.destroy();
    await writer.abort();
    if (isTimeout(thrown)) return "timedOut";
    throw thrown;
  }
}
