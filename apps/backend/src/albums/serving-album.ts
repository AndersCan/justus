/** What this phone knows of an album, put together for the rule on who gets its drives. */
import {
  type JoinLog,
  DRIVE_PATH_MEMBERS,
  DRIVE_PATH_VIEWERS,
  readRecord,
} from "../membership/join";
import { parseRegistry, parseViewers } from "../membership/records";
import type { Drive } from "../ports/drive-store";
import type { MembershipNote } from "./membership-note";
import { DRIVE_PATH_REMOVED, removedPeopleIn, type RemovedPerson } from "./removed-people";
import type { ServingAlbum } from "./serving";

/** The lists on the Admin's drive. A list that could not be read is undefined. */
export type ServingLists = {
  /** Drive keys of the Collaborators and Viewers. */
  members: string[] | undefined;
  viewers: string[] | undefined;
  removed: RemovedPerson[] | undefined;
};

/** For an album whose lists cannot be read any more: nothing is left to wait for. */
export const NO_LISTS: ServingLists = {
  members: undefined,
  viewers: undefined,
  removed: undefined,
};

/** The drives of the people listed, as one text to compare two readings by. */
export function peopleListed(lists: ServingLists | undefined): string {
  return [...(lists?.members ?? []), ...(lists?.viewers ?? [])].toSorted().join();
}

interface ReadListsOptions {
  log: JoinLog;
  timeoutMs: number;
  /** The lists as read before: what cannot be read now stays as it was. */
  before: ServingLists | undefined;
}

/** Never throws, and ends within `timeoutMs` also when no phone online has the lists. */
export async function readServingLists(
  drive: Drive,
  options: ReadListsOptions,
): Promise<ServingLists> {
  const { log, timeoutMs, before } = options;
  const paths = [DRIVE_PATH_MEMBERS, DRIVE_PATH_VIEWERS, DRIVE_PATH_REMOVED];
  const [members = null, viewers = null, removed = null] = await Promise.all(
    paths.map((path) => readRecord(drive, { path, log, timeoutMs })),
  );
  return {
    members: members === null ? before?.members : Object.keys(parseRegistry(members).members),
    viewers: viewers === null ? before?.viewers : Object.keys(parseViewers(viewers).viewers),
    removed: removed === null ? before?.removed : removedPeopleIn(removed),
  };
}

/** The parts of an album's saved record that name its drives and people. */
export type ServingRecord = {
  id: string;
  role: string;
  shareKey: string;
  driveKey?: string;
  invite?: { owner?: string };
  keyring?: string;
  adminChain?: string[];
  earlierAdmins?: string[];
  pastKeys?: string[];
  earlier?: { key: string }[];
  formerSelf?: string[];
  unreadDrives?: string[];
  answers?: Record<string, "accepted" | "declined">;
  removals?: Record<string, unknown>;
  moving?: Record<string, { key: string }>;
  movingUnknown?: Record<string, { key: string }>;
  notes?: Record<string, MembershipNote>;
};

export interface ServingAlbumOptions {
  isOurs: boolean;
  /** Undefined until the lists were looked for once. */
  lists: ServingLists | undefined;
  /** Drives open for this album. */
  openDrives: string[];
  /** The Admin's drive and this phone's own, once the album is open. */
  adminDrive: string | undefined;
  selfDrive: string | undefined;
  identityOf(driveKey: string): string | undefined;
}

function drivesOf(record: ServingRecord, options: ServingAlbumOptions): Set<string> {
  const { lists, openDrives, adminDrive, selfDrive } = options;
  const named = [
    record.shareKey,
    record.driveKey,
    record.keyring,
    adminDrive,
    selfDrive,
    ...(record.adminChain ?? []),
    ...(record.earlierAdmins ?? []),
    ...(record.pastKeys ?? []),
    ...(record.earlier ?? []).map(({ key }) => key),
    ...(record.formerSelf ?? []),
    ...(record.unreadDrives ?? []),
    ...Object.values(record.moving ?? {}).map(({ key }) => key),
    ...Object.values(record.movingUnknown ?? {}).map(({ key }) => key),
    ...(lists?.members ?? []),
    ...(lists?.viewers ?? []),
    ...openDrives,
  ];
  return new Set(named.filter((key): key is string => key !== undefined && key !== ""));
}

function removedOf(record: ServingRecord, options: ServingAlbumOptions) {
  const { lists, identityOf } = options;
  const removed = new Map<string, number | undefined>();
  if (record.role === "creator") {
    for (const identity of Object.keys(record.removals ?? {})) removed.set(identity, undefined);
  }
  for (const person of lists?.removed ?? []) {
    const identity = person.identity ?? identityOf(person.key);
    if (identity !== undefined) removed.set(identity, person.counter);
  }
  return removed;
}

function acceptedBy(record: ServingRecord): string[] {
  if (record.role !== "creator") return [];
  const { answers = {} } = record;
  return Object.keys(answers).filter((identity) => answers[identity] === "accepted");
}

export function servingAlbumOf(record: ServingRecord, options: ServingAlbumOptions): ServingAlbum {
  const { lists, adminDrive, selfDrive, identityOf } = options;
  const isAdmin = record.role === "creator";
  const holders = new Set<string>();
  const unknownHolders = new Set<string>();
  const waiting = Object.values(record.movingUnknown ?? {}).map(({ key }) => key);
  const listed = [adminDrive, ...(lists?.members ?? []), ...(lists?.viewers ?? []), ...waiting];
  for (const key of listed) {
    if (key === undefined || key === selfDrive) continue;
    const identity = identityOf(key);
    if (identity === undefined) unknownHolders.add(key);
    else holders.add(identity);
  }
  return {
    id: record.id,
    drives: drivesOf(record, options),
    unknownHolders,
    // Only somebody the Admin added by their drive's key: everybody else brings a note.
    openToUnknown: isAdmin ? unknownHolders : new Set(),
    serving: {
      isOurs: options.isOurs,
      areListsRead: lists !== undefined,
      admin: record.invite?.owner,
      notes: record.notes ?? {},
      removed: removedOf(record, options),
      holders,
      arriving: new Set([...acceptedBy(record), ...Object.keys(record.moving ?? {})]),
    },
  };
}
