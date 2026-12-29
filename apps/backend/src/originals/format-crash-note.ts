import { readJsonFile, writeJsonFile } from "../json-file.ts";
import { isTextJSON } from "../membership/records.ts";
import type { Files } from "../ports/files.ts";
import { errText } from "../p2p-log.ts";

export interface CrashNoteDeps {
  fs: Files;
  /** Full path of the note. */
  file: string;
}

/** So often the app may end while it converts a photo before that is the photo's fault: people close apps too. */
const MAX_ENDS = 2;
/** So many photos that ended the app that often are no chance: the converter has a fault, or somebody sends such photos. */
const MAX_CRASHING_PHOTOS = 3;

/** Remembers which photo was being converted when the app ended, so that one that crashes it is not tried for ever. */
export interface CrashNote {
  hasCrashed(photo: string): boolean;
  /** Too many photos ended the app: convert only what this phone's own page asks for, until the app is updated. */
  isForOwnPageOnly(): boolean;
  /** On disk when this returns. Throws when it could not be written: then do not convert. */
  begin(photo: string): void;
  /** The app lived. A note that cannot be taken back counts as one end of the app. */
  end(options: { isMade: boolean }): void;
}

export function createCrashNote(deps: CrashNoteDeps): CrashNote {
  const { fs, file } = deps;
  const dir = file.slice(0, file.lastIndexOf("/"));
  const { converting: found, ends } = readNote(readJsonFile(fs, file, "the conversion note"));
  if (found !== undefined) ends.set(found, (ends.get(found) ?? 0) + 1);
  let converting: string | undefined;

  function write(): void {
    writeJsonFile(fs, dir, file, { converting, ends: [...ends] });
  }

  return {
    hasCrashed: (photo) => (ends.get(photo) ?? 0) >= MAX_ENDS,
    isForOwnPageOnly() {
      const crashing = [...ends.values()].filter((count) => count >= MAX_ENDS);
      return crashing.length >= MAX_CRASHING_PHOTOS;
    },
    begin(photo) {
      converting = photo;
      write();
    },
    end({ isMade }) {
      if (isMade && converting !== undefined) ends.delete(converting);
      converting = undefined;
      try {
        write();
      } catch (error: unknown) {
        console.error(`[justus] the conversion note was not taken back: ${errText(error)}`);
      }
    },
  };
}

interface Note {
  converting?: string;
  /** How often the app ended while it converted a photo. */
  ends: Map<string, number>;
}

function readNote(saved: unknown): Note {
  if (!isTextJSON(saved)) return { ends: new Map() };
  const listed: unknown[] = Array.isArray(saved.ends) ? saved.ends : [];
  const ends = new Map(listed.flatMap(readEnds));
  return typeof saved.converting === "string" ? { converting: saved.converting, ends } : { ends };
}

function readEnds(saved: unknown): [string, number][] {
  if (!Array.isArray(saved)) return [];
  const [photo, count]: unknown[] = saved;
  return typeof photo === "string" && typeof count === "number" ? [[photo, count]] : [];
}
