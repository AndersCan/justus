import { readJsonFile, writeJsonFile } from "../json-file.ts";
import { isTextJSON } from "../membership/records.ts";
import type { Files } from "../ports/files.ts";

export interface CrashNoteDeps {
  fs: Files;
  /** Full path of the note. */
  file: string;
}

/** Remembers which photo was being converted when the app died, so that it is never tried again. */
export interface CrashNote {
  hasCrashed(photo: string): boolean;
  /** On disk when this returns. Throws when it could not be written: then do not convert. */
  begin(photo: string): void;
  end(): void;
}

export function createCrashNote(deps: CrashNoteDeps): CrashNote {
  const { fs, file } = deps;
  const dir = file.slice(0, file.lastIndexOf("/"));
  const { converting, crashed } = readNote(readJsonFile(fs, file, "the conversion note"));
  if (converting !== undefined) crashed.add(converting);
  return {
    hasCrashed: (photo) => crashed.has(photo),
    begin: (photo) => writeJsonFile(fs, dir, file, { converting: photo, crashed: [...crashed] }),
    end: () => writeJsonFile(fs, dir, file, { crashed: [...crashed] }),
  };
}

interface Note {
  converting?: string;
  crashed: Set<string>;
}

function readNote(saved: unknown): Note {
  if (!isTextJSON(saved)) return { crashed: new Set() };
  const listed: unknown[] = Array.isArray(saved.crashed) ? saved.crashed : [];
  const crashed = new Set(listed.filter((photo) => typeof photo === "string"));
  return typeof saved.converting === "string"
    ? { converting: saved.converting, crashed }
    : { crashed };
}
