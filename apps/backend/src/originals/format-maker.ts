import type { Drive } from "../ports/drive-store.ts";
import type { Files } from "../ports/files.ts";
import { errText } from "../p2p-log.ts";
import { MAKER_TIME_MS } from "./ask-for-format-machine.ts";
import type { HostConvert } from "./convert-port.ts";
import type { MadeFile } from "./format-asker.ts";
import { createConvertPhoto, type NotMade } from "./format-convert.ts";
import { createCrashNote } from "./format-crash-note.ts";
import { createFormatLimits } from "./format-limits.ts";
import type { FormatAsk, FormatMade, FormatNo } from "./format-messages.ts";
import { createTurns } from "./format-turns.ts";
import { type MadeFiles, photoKeyOf } from "./made-files.ts";
import type { OriginalRef } from "./open-original.ts";

export interface FormatMakerDeps {
  fs: Files;
  /** Where the original is spooled and the JPEG lands, in the app's cache. */
  workFolder: string;
  /**
   * Path of the note that names the photo being converted, on disk before the phone starts. Not in the app's cache,
   * and with the app's version in its name: then an update tries again.
   */
  crashNote: string;
  convert: HostConvert;
  /**
   * Whether the sender gets this album's drives, as a Viewer does too, and this phone may add photos to it: a
   * Viewer's phone converts for itself only.
   */
  mayAsk(sender: string, ask: FormatAsk): Promise<boolean>;
  /** The photo, when it is in the album and whole here. When it rejects the answer is `later`. */
  photoFor(ask: FormatAsk): Promise<OriginalRef | undefined>;
  /** Whether this many bytes fit and leave the phone the free space it needs. */
  hasRoom(bytes: number): boolean;
  /** This phone's own drive of the photo's album, which a Viewer's phone has too. Undefined when the album is gone. */
  ownDriveOf(photo: OriginalRef): Promise<Drive | undefined>;
  /** The same one as the asker's. */
  madeFiles: MadeFiles;
  send(sender: string, answer: FormatMade | FormatNo): void;
  now(): number;
}

export interface FormatMaker {
  /** Answers an ask from a proven sender. Never waits for another phone's bytes. */
  received(sender: string, message: FormatAsk): void;
  /** The same work for this phone's own page. */
  makeHere(photo: OriginalRef): Promise<MadeFile | "cannot" | "later">;
  /** `empty` of the converted files. Returns the bytes freed. */
  emptyCache(): Promise<number>;
  /** What `emptyCache` frees. */
  cacheBytes(): number;
}

interface JobOptions {
  /** For this phone's own page: it goes before all that waits, and nobody gives it up. */
  isOwn: boolean;
}

interface Job {
  outcome: Promise<MadeFile | NotMade>;
  /** When somebody last asked for it: after `MAKER_TIME_MS` they gave up. This phone's own page never does. */
  wantedAt: number;
}

/**
 * Converts originals this phone holds. One at a time, at most 52 megapixels, 60 an hour for one person; anything not
 * allowed gets the same `no`. Over a limit, or when looking up the photo failed, the answer is `later`. A photo that
 * twice was being converted when the app ended is `cannot`; after three such photos others get `later`. The cache holds 200 MB, the longest
 * unused goes first, never one sent in the last 10 s.
 */
export function createFormatMaker(deps: FormatMakerDeps): FormatMaker {
  const { madeFiles, now } = deps;
  const note = createCrashNote({ fs: deps.fs, file: deps.crashNote });
  const convertPhoto = createConvertPhoto({ ...deps, note });
  const limits = createFormatLimits({ now });
  const turns = createTurns();
  const jobs = new Map<string, Job>();

  async function convertAndKeep(photo: OriginalRef, job: Job): Promise<MadeFile | NotMade> {
    const made = await convertPhoto(photo);
    if (typeof made === "string") return made;
    const isForPage = job.wantedAt === Infinity;
    await madeFiles.keep(photo, { file: made, isOwn: true, isForPage });
    return made;
  }

  function startJob(photo: OriginalRef, options: JobOptions): Job {
    const key = photoKeyOf(photo);
    function work(): Promise<MadeFile | NotMade> {
      const isGivenUp = now() - job.wantedAt >= MAKER_TIME_MS;
      return isGivenUp ? Promise.resolve("later") : convertAndKeep(photo, job);
    }
    function notMade(error: unknown): NotMade {
      console.error(`[justus] a photo was not converted: ${errText(error)}`);
      return "later";
    }
    const outcome = turns
      .take(() => work(), { isFirst: options.isOwn })
      .catch(notMade)
      .finally(() => jobs.delete(key));
    const job: Job = { outcome, wantedAt: options.isOwn ? Infinity : now() };
    jobs.set(key, job);
    return job;
  }

  async function makeFor(sender: string, photo: OriginalRef): Promise<MadeFile | NotMade> {
    const kept = await madeFiles.find(photo, { isOwn: true });
    if (kept !== undefined) return kept;
    const running = jobs.get(photoKeyOf(photo));
    if (running !== undefined) {
      running.wantedAt = Math.max(running.wantedAt, now());
      return running.outcome;
    }
    if (note.isForOwnPageOnly()) return "later";
    return limits.start(sender) ? startJob(photo, { isOwn: false }).outcome : "later";
  }

  async function answerTo(sender: string, message: FormatAsk): Promise<FormatMade | FormatNo> {
    const { ask } = message;
    // Before anything that waits: `mayAsk` can take a minute, and every ask that waits takes memory.
    if (!limits.open(sender)) return { kind: "formatNo", ask, why: "later" };
    try {
      if (!(await deps.mayAsk(sender, message))) return { kind: "formatNo", ask, why: "no" };
      if (!limits.lookUp(sender)) return { kind: "formatNo", ask, why: "later" };
      const photo = await deps.photoFor(message);
      const made = photo === undefined ? "no" : await makeFor(sender, photo);
      if (typeof made === "string") return { kind: "formatNo", ask, why: made };
      madeFiles.offered(made);
      return { kind: "formatMade", ask, path: made.path, bytes: made.bytes };
    } finally {
      limits.close(sender);
    }
  }

  return {
    received(sender, message) {
      answerTo(sender, message)
        .catch((error: unknown): FormatNo => {
          console.error(`[justus] an ask for a JPEG failed: ${errText(error)}`);
          return { kind: "formatNo", ask: message.ask, why: "later" };
        })
        .then((answer) => deps.send(sender, answer))
        .catch((error: unknown) => console.error(`[justus] no answer sent: ${errText(error)}`));
    },
    async makeHere(photo) {
      const kept = await madeFiles.find(photo);
      if (kept !== undefined) return kept;
      const running = jobs.get(photoKeyOf(photo));
      if (running === undefined) return startJob(photo, { isOwn: true }).outcome;
      // It keeps its place: at most a few wait before it.
      running.wantedAt = Infinity;
      const made = await running.outcome;
      // It can have been kept for the other phone just before.
      return typeof made === "string" ? made : ((await madeFiles.find(photo)) ?? made);
    },
    emptyCache: () => madeFiles.empty(),
    cacheBytes: () => madeFiles.bytes(),
  };
}
