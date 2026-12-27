import type { Clock } from "@mantaq/core";
import type { Drive } from "../ports/drive-store.ts";
import type { MadeFile } from "./format-asker.ts";
import { isGoodJpeg, readerOfDrive } from "./format-check.ts";
import type { FormatMade } from "./format-messages.ts";
import type { OriginalRef } from "./open-original.ts";

export interface TakeMadeOptions extends FormatMade {
  /** Whose phone made it. */
  identity: string;
  /** Asked again and again; the fetch ends once it is false. */
  isWanted(): boolean;
}

/** `refused`: the file may not be shown as the photo. `lost`: it did not arrive, which says nothing about it. */
export type TakeMade = (
  photo: OriginalRef,
  made: TakeMadeOptions,
) => Promise<MadeFile | "refused" | "lost">;

export interface TakeMadeDeps {
  clock: Clock;
  /** That person's drive of the photo's album, open here. */
  driveOf(photo: OriginalRef, options: { identity: string }): Promise<Drive | undefined>;
}

/** The longest wait for a next part. */
const SILENCE_MS = 10_000;
/** The message can be here before the drive knows of the file. */
const LOOK_AGAIN_MS = 500;

/** Fetches the JPEG another phone made from its drive and checks it. A file that is not taken leaves no bytes. */
export function createTakeMade(deps: TakeMadeDeps): TakeMade {
  const { clock } = deps;

  function pause(): Promise<void> {
    return new Promise((resolve) => {
      clock.setTimeout(LOOK_AGAIN_MS, { cb: resolve });
    });
  }

  async function openMade(drive: Drive, made: TakeMadeOptions) {
    const range = { start: 0, end: made.bytes - 1, timeoutMs: SILENCE_MS };
    while (made.isWanted()) {
      const found = await drive.readRange(made.path, range);
      if (found.kind === "open" || found.kind === "outside") return found;
      await pause();
    }
    return undefined;
  }

  async function fetchMade(drive: Drive, made: TakeMadeOptions): Promise<"here" | NotTaken> {
    const found = await openMade(drive, made);
    if (found === undefined) return "lost";
    if (found.kind === "outside") return "refused";
    const { stream, size } = found;
    try {
      if (size !== made.bytes) return "refused";
      let received = 0;
      for await (const piece of stream) {
        if (!made.isWanted()) return "lost";
        received += piece.byteLength;
      }
      return received === size ? "here" : "lost";
    } finally {
      stream.destroy();
    }
  }

  async function takeFrom(drive: Drive, options: TakeFromOptions): Promise<"here" | NotTaken> {
    const { photo, made } = options;
    const { path, bytes: size } = made;
    const fetched = await fetchMade(drive, made);
    if (fetched !== "here") return fetched;
    const isGood = await isGoodJpeg(readerOfDrive(drive, { path }), {
      size,
      original: photo.facts,
    });
    if (isGood) return "here";
    // A file that is no longer whole here could not be read, so nothing is known about it.
    return (await drive.has(path)) ? "refused" : "lost";
  }

  return async (photo, made) => {
    const { path, bytes, identity } = made;
    const drive = await deps.driveOf(photo, { identity }).catch(() => undefined);
    if (drive === undefined) return "lost";
    const taken = await takeFrom(drive, { photo, made }).catch((): NotTaken => "lost");
    if (taken === "here") return { drive, path, bytes };
    await drive.clear(path).catch(() => {});
    return taken;
  };
}

type NotTaken = "refused" | "lost";

interface TakeFromOptions {
  photo: OriginalRef;
  made: TakeMadeOptions;
}
