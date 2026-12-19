/**
 * Report, list and dismiss flags. The steps take ports (drive reads and writes,
 * the dismissed set, id and clock) so the store only wires its drives in and
 * this stays testable without a swarm.
 */
import { err, ok } from "@ekrooh/bare/core";
import type { Flag, FlagReason } from "@justus/core";
import { isHexKey } from "../membership/records.ts";
import { type EitherResult, PhotoError } from "../photo-error.ts";
import {
  addFlag,
  collectFlags,
  FLAGS_PATH,
  type FlagsFile,
  type FlagSourceFile,
  parseFlagsText,
  serializeFlagsFile,
} from "./flags-file.ts";

export { FLAGS_PATH };

/** One drive that may hold a `/flags.json`, with the name the Admin sees for it. */
export interface FlagDrivePort {
  driveKey: string;
  name: string;
  /** The file text, or undefined when the drive has none (or cannot be read). */
  readText(): Promise<string | undefined>;
}

export interface FlagsPorts {
  /** This phone's own album drive: where its reports go. */
  own: FlagDrivePort & { writeText(text: string): Promise<void> };
  /** Member drives (the Admin reads these; others never call `members`). */
  members(): Promise<FlagDrivePort[]>;
  isAdmin: boolean;
  dismissed(): readonly string[];
  saveDismissed(ids: string[]): Promise<void>;
  newId(): string;
  now(): number;
}

export interface DismissFlagOptions {
  id: string;
}

export interface ReportInput {
  about: { driveKey: string; photoId?: string };
  reason: FlagReason;
  note?: string;
}

/** A drive with no readable file yields `undefined`, which parses to an empty file. */
function readFile(port: FlagDrivePort): Promise<FlagsFile> {
  return port.readText().then(parseFlagsText);
}

/** Adds one report to this phone's own `/flags.json`. Any album member may report. */
export async function reportFlag(
  ports: FlagsPorts,
  input: ReportInput,
): Promise<EitherResult<{ id: string }>> {
  const driveKey = input.about.driveKey.toLowerCase();
  if (!isHexKey(driveKey)) return err(PhotoError.INVALID_KEY, "A report needs a person's key");
  const file = await readFile(ports.own);
  const id = ports.newId();
  const next = addFlag({
    file,
    id,
    about: {
      driveKey,
      ...(input.about.photoId === undefined ? {} : { photoId: input.about.photoId }),
    },
    reason: input.reason,
    note: input.note,
    at: ports.now(),
  });
  await ports.own.writeText(serializeFlagsFile(next));
  return ok({ id });
}

/** The Admin's open reports: every member's file (and the Admin's own), minus dismissed ids. */
export async function listFlags(ports: FlagsPorts): Promise<EitherResult<{ flags: Flag[] }>> {
  if (!ports.isAdmin) return err(PhotoError.NOT_CREATOR, "Only the Admin can see reports");
  const drives = [ports.own, ...(await ports.members())];
  const files: FlagSourceFile[] = await Promise.all(
    drives.map(async (drive) => ({
      from: { driveKey: drive.driveKey, name: drive.name },
      file: await readFile(drive),
    })),
  );
  const names = new Map(drives.map((d) => [d.driveKey, d.name]));
  const flags = collectFlags({
    files,
    dismissed: new Set(ports.dismissed()),
    nameOf: (driveKey) => names.get(driveKey) ?? "",
  });
  return ok({ flags });
}

/** The Admin hides one report from the list from now on. */
export async function dismissFlag(
  ports: FlagsPorts,
  options: DismissFlagOptions,
): Promise<EitherResult<{ ok: boolean }>> {
  if (!ports.isAdmin) return err(PhotoError.NOT_CREATOR, "Only the Admin can dismiss reports");
  const ids = new Set(ports.dismissed());
  ids.add(options.id);
  await ports.saveDismissed([...ids]);
  return ok({ ok: true });
}
