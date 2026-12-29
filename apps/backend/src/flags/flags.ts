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
  parseFlagsFile,
  parseFlagsText,
  serializeFlagsFile,
} from "./flags-file.ts";

export { FLAGS_PATH };

/**
 * What a read of `/flags.json` found: the file text, `absent` when the drive
 * has no such file, or `failed` when it could not be read (timeout or error).
 * A failed read must never be written over.
 */
export type FlagRead = { kind: "text"; text: string } | { kind: "absent" } | { kind: "failed" };

/** One drive that may hold a `/flags.json`, with the name the Admin sees for it. */
export interface FlagDrivePort {
  driveKey: string;
  name: string;
  readText(): Promise<FlagRead>;
}

export interface FlagsPorts {
  /** This phone's own album drive: where its reports go. */
  own: FlagDrivePort & { writeText(text: string): Promise<void> };
  /** Member drives and viewer drives that may hold a report (the Admin reads these; others never call `members`). */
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

/** An absent file is empty; a failed read is empty too, for the Admin's list only. */
async function readFile(port: FlagDrivePort): Promise<FlagsFile> {
  const read = await port.readText();
  return read.kind === "text" ? parseFlagsText(read.text) : parseFlagsFile(undefined);
}

/** Read-modify-write chains per drive, so concurrent reports on one phone do not lose entries. */
const writeQueues = new Map<string, Promise<unknown>>();

function serializedByKey<T>(key: string, job: () => Promise<T>): Promise<T> {
  const previous = writeQueues.get(key) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(job);
  const tail = next.catch(() => undefined);
  writeQueues.set(key, tail);
  void tail.then(() => {
    if (writeQueues.get(key) === tail) writeQueues.delete(key);
  });
  return next;
}

/** Adds one report to this phone's own `/flags.json`. Any album member may report. */
export function reportFlag(
  ports: FlagsPorts,
  input: ReportInput,
): Promise<EitherResult<{ id: string }>> {
  const driveKey = input.about.driveKey.toLowerCase();
  if (!isHexKey(driveKey)) {
    return Promise.resolve(err(PhotoError.INVALID_KEY, "A report needs a person's key"));
  }
  return serializedByKey(ports.own.driveKey, async () => {
    const read = await ports.own.readText();
    if (read.kind === "failed") {
      return err(PhotoError.FLAGS_UNREADABLE, "Could not read the reports file; try again");
    }
    const file = read.kind === "text" ? parseFlagsText(read.text) : parseFlagsFile(undefined);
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
  });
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
