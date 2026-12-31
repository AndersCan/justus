/**
 * One fake of the members ports that every members test shares. Each port call
 * is logged in order as `name` or `name:<arg>` (see each port below); answers
 * come from the `world` fields, which a test sets before calling. The album
 * drive is the checked in-memory drive, with one path that can be made to fail.
 */
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../fakes/fake-world.ts";
import type { Leaving, NoteFormerOptions } from "../../src/members/take-off-lists.ts";
import type {
  LoadMemberDriveOptions,
  RecordAnswerOptions,
} from "../../src/members/answer-request.ts";
import type { RegistryFile, ViewersFile } from "../../src/membership/records.ts";
import type { Drive } from "../../src/ports/drive-store.ts";
import type { FoundJoinRequest } from "../../src/membership/join.ts";
import type { RemoveMemberPorts } from "../../src/members/remove-member.ts";
import type { RespondPorts } from "../../src/members/respond.ts";

export const KEY = "a".repeat(64);
export const OTHER_KEY = "b".repeat(64);
export const IDENTITY = "c".repeat(64);
export const LEARNED = "d".repeat(64);
export const DRIVE_IDENTITY = "e".repeat(64);

export interface FakeWorld {
  /** Every port call, in order. */
  calls: string[];
  /** Writes to the album drive fail for this path (for example "/members.json"). */
  failPutOn: string | undefined;
  viewers: ViewersFile["viewers"];
  registry: RegistryFile;
  found: FoundJoinRequest[];
  requesters: Record<string, { identity: string | undefined; viaInvite: boolean }>;
  seat: { color: number };
  /** The identity each requester's drive proves, by drive key. */
  proven: Record<string, string | undefined>;
  /** Identities blocked on this phone. */
  blocked: string[];
  /** What `identityOf` resolves to. */
  identity: string | undefined;
  leaving: Leaving | undefined;
  /** Every ask is one of a removed person who did not ask again. */
  refusesReturns?: boolean;
  /** Whose link ask has a saved Yes. */
  accepted: string[];
  /** Every ask names a drive of another album. */
  isOfAnotherAlbum?: boolean;
  /** What `finishRemove` resolves to. */
  moveFailure: string | undefined;
  selfKeys: string[];
  owed: string[];
}

export interface FoundRequestOptions {
  requesterKey: string;
  identity: string;
  /** Asked through the album's invite link. */
  viaInvite: boolean;
  /** Their name on the request; "Nils" when left out. */
  name?: string;
}

/** A request found on `identity`'s drive for drive key `requesterKey`, made at 5. */
export function foundRequest(options: FoundRequestOptions): FoundJoinRequest {
  const request: FoundJoinRequest["request"] = {
    requesterKey: options.requesterKey,
    requesterName: options.name ?? "Nils",
    folderId: "album-1",
    folderName: "Trip",
    shareKey: "f".repeat(64),
    requestedAt: 5,
  };
  return { request, identity: options.identity, viaInvite: options.viaInvite };
}

/** The album drive, empty; a write to `world.failPutOn` rejects with "disk full", as a full disk does. */
async function albumDrive(world: FakeWorld): Promise<Drive> {
  const hub = createFakeHub();
  const drive = await createFakeDriveStore({ hub, node: addFakeNode(hub) }).openOwn();
  function put(...args: Parameters<Drive["put"]>): ReturnType<Drive["put"]> {
    if (args[0] === world.failPutOn) return Promise.reject(new Error("disk full"));
    return drive.put(...args);
  }
  return { ...drive, put };
}

function newWorld(): FakeWorld {
  return {
    calls: [],
    failPutOn: undefined,
    viewers: {},
    registry: { version: 1, members: {} },
    found: [],
    requesters: {},
    proven: {},
    blocked: [],
    accepted: [],
    seat: { color: 7 },
    identity: undefined,
    leaving: undefined,
    moveFailure: undefined,
    selfKeys: [],
    owed: [],
  };
}

/** `name` alone, or `name:<part>:<part>` with an undefined part written "none". */
function entry(name: string, ...parts: Array<string | undefined>): string {
  return [name, ...parts.map((part) => part ?? "none")].join(":");
}

/** A fresh world and ports over it; the ports log every call to `world.calls`. */
export async function fakePorts(): Promise<{
  world: FakeWorld;
  ports: RespondPorts & RemoveMemberPorts;
}> {
  const world = newWorld();
  function log(name: string, ...parts: Array<string | undefined>): void {
    world.calls.push(entry(name, ...parts));
  }
  function answer<T>(value: T, name: string, ...parts: Array<string | undefined>): Promise<T> {
    log(name, ...parts);
    return Promise.resolve(value);
  }
  const ports: RespondPorts & RemoveMemberPorts = {
    folderDrive: await albumDrive(world),
    log: () => {},
    viewers: () => world.viewers,
    keepViewers: (viewers) => {
      const keys = Object.keys(viewers).join(",");
      log("keepViewers", keys);
      world.viewers = viewers;
    },
    recordAnswer: (identity, options: RecordAnswerOptions) => {
      log("recordAnswer", identity, options.answer);
      return () => log("undoAnswer", identity);
    },
    rememberDeclinedAsk: (asked) => log("rememberDeclinedAsk", asked.identity),
    rememberDeniedAsk: (denied) => log("rememberDeniedAsk", denied.request.requesterKey),
    forgetDeniedAsk: (key) => log("forgetDeniedAsk", key),
    denyForSession: (key) => log("denyForSession", key),
    seatFor: (identity) => {
      log("seatFor", identity);
      return world.seat;
    },
    identityOfRequester: (key) => Promise.resolve(world.proven[key]),
    loadMemberDrive: (key, options: LoadMemberDriveOptions) =>
      answer(undefined, "loadMemberDrive", key, options.name),
    forgetFormer: (identity) => answer(undefined, "forgetFormer", identity),
    changed: (change) => log("changed", JSON.stringify(change)),
    deliverAnswers: (identity) => log("deliverAnswers", identity),
    readRequests: () => answer(world.found, "readRequests"),
    readRegistry: () => answer(world.registry, "readRegistry"),
    requester: (key) => world.requesters[key] ?? { identity: undefined, viaInvite: false },
    isRefusedReturn: () => world.refusesReturns ?? false,
    isAccepted: (identity) => world.accepted.includes(identity),
    isInAnotherAlbum: () => world.isOfAnotherAlbum ?? false,
    isBlocked: (identity) => world.blocked.includes(identity),
    dropSavedAccept: (identity) => log("dropSavedAccept", identity),
    markMoveOwed: (key, removal) => log("markMoveOwed", key, removal.identity, removal.name),
    clearMoveOwed: (key) => log("clearMoveOwed", key),
    clearAnswer: (identity) => log("clearAnswer", identity),
    leaving: (key) => answer(world.leaving, "leaving", key),
    identityOf: (key) => answer(world.identity, "identityOf", key),
    noteFormer: (leaving, options: NoteFormerOptions) =>
      answer(undefined, "noteFormer", leaving?.name, options.identity),
    finishRemove: (key) => answer(world.moveFailure, "finishRemove", key),
    refreshMembers: () => answer(undefined, "refreshMembers"),
    refreshViewers: () => answer(world.viewers, "refreshViewers"),
    isSelf: (key) => world.selfKeys.includes(key),
    moveOwed: (key) => world.owed.includes(key),
  };
  return { world, ports };
}

export interface ReadJsonOptions {
  /** A path on the drive, such as "/members.json". */
  path: string;
}

/** The JSON at `options.path` on the album drive, or undefined when there is none. */
export async function readJson(drive: Drive, options: ReadJsonOptions): Promise<unknown> {
  const text = await drive.readSmall(options.path, 1_000_000);
  return text === undefined ? undefined : JSON.parse(text);
}
