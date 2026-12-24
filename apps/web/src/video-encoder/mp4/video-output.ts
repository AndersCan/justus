import { Mp4OutputFormat, Output, StreamTarget, type StreamTargetChunk } from "mediabunny";
import type { JobWriter } from "../shrink/shrink-job";

const CHUNK_BYTES = 4 * 1024 * 1024;

/** An MP4 written piece by piece, its index first. No tags are set, so it carries none. */
export function createVideoOutput(writer: JobWriter): Output {
  const writable = new WritableStream<StreamTargetChunk>({
    write: (chunk) => writer.write(chunk.data, chunk.position),
  });
  return new Output({
    format: new Mp4OutputFormat({ fastStart: "reserve" }),
    target: new StreamTarget(writable, { chunked: true, chunkSize: CHUNK_BYTES }),
  });
}
