import type { PickedVideo, ShrinkVideoArgs } from "@justus/core";

export interface JobWriter {
  write(data: Uint8Array, position: number): void;
  /** What was written before. Fewer bytes at the end of the file. */
  read(position: number, length: number): Uint8Array;
  /** Drops everything from this position on. */
  truncate(size: number): void;
  close(): void;
}

export interface ShrinkJob {
  file: Blob;
  item: PickedVideo;
  args: ShrinkVideoArgs;
  writer: JobWriter;
  /** The finished file, still on disk. */
  readOutput(): Promise<Blob>;
  signal: AbortSignal;
  /** From 0 to 1. */
  onProgress(fraction: number): void;
  /** The size of each piece of picture or sound, as soon as it is made: the file gets them much later. */
  onPiece(bytes: number): void;
}

export interface ShrinkDevice {
  createCanvas(width: number, height: number): OffscreenCanvas;
  canEncodeAudio(): Promise<boolean>;
}

export interface FinishedJob {
  encoder: string;
  poster: Blob;
}
