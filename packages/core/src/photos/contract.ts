/**
 * The runtime contract for every payload that crosses the backend -> web
 * boundary. The schemas below are the single source of truth for validation;
 * `types.ts` keeps the documented TS types, and the `Equal` assertions at the
 * bottom fail `tsc` if a type and its schema ever diverge.
 *
 * Hand-written on purpose: a small schema helper beats a new dependency in a
 * Bare worklet. Unknown extra keys are allowed (forward compatible); a missing
 * or mistyped field is an error that names its path.
 */
import type {
  AskSummary,
  DeclinedAsk,
  DeletedAlbum,
  DownloadProgress,
  DownloadSpeed,
  FolderSummary,
  HolderMember,
  JoinRequest,
  Photo,
  PhotoChanged,
  PhotoHolders,
  PhotoMember,
  SyncMember,
  SyncStatus,
} from "./types";
import type {
  AddedOriginal,
  ClearProgress,
  ClearResult,
  OriginalState,
  StorageReport,
} from "./originals";
import type { OriginalFacts } from "./original-facts";
import { parseOriginalFacts } from "./parse-original-facts";
import { type VideoRecord, parseVideoRecord } from "../video/video-record";

export interface Schema<T> {
  /** Returns a message naming the first offending path, or null when valid. */
  check(value: unknown, path: string): string | null;
  readonly _t?: T;
}
export interface OptionalSchema<T> {
  readonly optional: true;
  readonly inner: Schema<T>;
}

const describe = (v: unknown) => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);
const prim = <T>(type: string, ok: (v: unknown) => boolean): Schema<T> => ({
  check: (v, path) => (ok(v) ? null : `${path}: expected ${type}, got ${describe(v)}`),
});

type Flat<T> = { [K in keyof T]: T[K] };
type ReqKeys<S> = { [K in keyof S]: S[K] extends OptionalSchema<any> ? never : K }[keyof S];
type OptKeys<S> = { [K in keyof S]: S[K] extends OptionalSchema<any> ? K : never }[keyof S];
type Val<F> = F extends Schema<infer T> ? T : F extends OptionalSchema<infer T> ? T : never;
export type Infer<S> = Flat<{ [K in ReqKeys<S>]: Val<S[K]> } & { [K in OptKeys<S>]?: Val<S[K]> }>;

export const s = {
  string: prim<string>("string", (v) => typeof v === "string"),
  number: prim<number>("number", (v) => typeof v === "number" && Number.isFinite(v)),
  boolean: prim<boolean>("boolean", (v) => typeof v === "boolean"),
  /** A flag that is there only when it holds. */
  true: prim<true>("true", (v) => v === true),
  oneOf<const L extends readonly string[]>(...values: L): Schema<L[number]> {
    return {
      check: (v, path) =>
        typeof v === "string" && values.includes(v)
          ? null
          : `${path}: expected one of ${values.join("|")}, got ${JSON.stringify(v)}`,
    };
  },
  array<T>(item: Schema<T>): Schema<T[]> {
    return {
      check(v, path) {
        if (!Array.isArray(v)) return `${path}: expected array, got ${describe(v)}`;
        for (let i = 0; i < v.length; i++) {
          const e = item.check(v[i], `${path}[${i}]`);
          if (e) return e;
        }
        return null;
      },
    };
  },
  optional<T>(inner: Schema<T>): OptionalSchema<T> {
    return { optional: true, inner };
  },
  object<const S extends Record<string, Schema<any> | OptionalSchema<any>>>(
    shape: S,
  ): Schema<Infer<S>> {
    return {
      check(v, path) {
        if (typeof v !== "object" || v === null || Array.isArray(v))
          return `${path}: expected object, got ${describe(v)}`;
        const rec = v as Record<string, unknown>;
        for (const [key, field] of Object.entries(shape)) {
          const sub = `${path}.${key}`;
          if ("optional" in field) {
            if (rec[key] === undefined) continue;
            const e = field.inner.check(rec[key], sub);
            if (e) return e;
          } else {
            if (rec[key] === undefined) return `${sub}: missing required field`;
            const e = field.check(rec[key], sub);
            if (e) return e;
          }
        }
        return null;
      },
    };
  },
};

export const photoMemberSchema = s.object({ key: s.string, name: s.string });

export const holderMemberSchema = s.object({
  key: s.string,
  name: s.string,
  connected: s.boolean,
  lastSeenAt: s.optional(s.number),
  identity: s.optional(s.string),
  color: s.optional(s.number),
});

const quietHolderSchema = s.object({
  key: s.string,
  name: s.string,
  connected: s.boolean,
  lastSeenAt: s.number,
  identity: s.optional(s.string),
  color: s.optional(s.number),
});

const inAlbumHoldersSchema = s.object({
  kind: s.oneOf("inAlbum"),
  here: s.boolean,
  previewHere: s.boolean,
  others: s.array(holderMemberSchema),
  quiet: s.array(quietHolderSchema),
  unsure: s.array(holderMemberSchema),
  waiting: s.array(holderMemberSchema),
  previews: s.array(holderMemberSchema),
  former: s.array(s.string),
  left: s.array(s.string),
  yourColor: s.optional(s.number),
});
const removedHoldersSchema = s.object({ kind: s.oneOf("removed"), here: s.boolean });

export const photoHoldersSchema: Schema<
  T<typeof inAlbumHoldersSchema> | T<typeof removedHoldersSchema>
> = {
  check(v, path) {
    if (typeof v !== "object" || v === null || Array.isArray(v))
      return `${path}: expected object, got ${describe(v)}`;
    const kind = (v as Record<string, unknown>).kind;
    if (kind === "inAlbum") return inAlbumHoldersSchema.check(v, path);
    if (kind === "removed") return removedHoldersSchema.check(v, path);
    return `${path}.kind: expected one of inAlbum|removed, got ${JSON.stringify(kind)}`;
  },
};

const flagReasonSchema = s.oneOf("sexual", "violence", "harassment", "spam", "other");

export const flagSchema = s.object({
  id: s.string,
  from: s.object({ driveKey: s.string, name: s.string }),
  about: s.object({ driveKey: s.string, name: s.string, photoId: s.optional(s.string) }),
  reason: flagReasonSchema,
  note: s.optional(s.string),
  at: s.number,
});

/** A video record is checked by the same reader the app uses, so a photo's record and the parsed one agree. */
const videoRecordSchema: Schema<VideoRecord> = {
  check(v, path) {
    return parseVideoRecord(v) === undefined ? `${path}: expected a video record` : null;
  },
};

/** Checked by the reader the app uses on other phones' records, as a video record is. */
const originalFactsSchema: Schema<OriginalFacts> = {
  check(v, path) {
    return parseOriginalFacts(v) === undefined ? `${path}: expected an original record` : null;
  },
};

const originalStateSchema: Schema<OriginalState> = s.oneOf(
  "fetching",
  "cleared",
  "nobodyHasIt",
  "cannotShow",
  "cannotOpen",
);

export const photoSchema = s.object({
  id: s.string,
  url: s.string,
  thumbUrl: s.optional(s.string),
  name: s.string,
  mime: s.string,
  size: s.number,
  addedAt: s.number,
  takenAt: s.optional(s.string),
  member: photoMemberSchema,
  sha256: s.optional(s.string),
  folderId: s.optional(s.string),
  mine: s.optional(s.boolean),
  fromOldPhone: s.optional(s.true),
  isOfPerson: s.optional(s.true),
  holders: s.optional(photoHoldersSchema),
  video: s.optional(videoRecordSchema),
  original: s.optional(originalFactsSchema),
  originalState: s.optional(originalStateSchema),
  mark: s.optional(s.oneOf("elsewhere", "notSeenLately", "onlyHere")),
  isOnCard: s.optional(s.true),
});

export const syncMemberSchema = s.object({
  key: s.string,
  name: s.string,
  admin: s.boolean,
  connected: s.boolean,
  lastSeenAt: s.optional(s.number),
  identity: s.optional(s.string),
  viewer: s.optional(s.boolean),
  askedToAdd: s.optional(s.number),
  askPutAway: s.optional(s.boolean),
  color: s.optional(s.number),
  isSharingOff: s.optional(s.true),
  joinedAs: s.optional(s.string),
  stillToDrop: s.optional(s.array(s.string)),
});

const inviteLinkSchema = s.object({
  madeAt: s.number,
  endsAt: s.number,
  madeBy: s.optional(s.string),
  beforeRemove: s.optional(s.boolean),
});

export const folderSummarySchema = s.object({
  id: s.string,
  name: s.string,
  kind: s.optional(s.oneOf("originals", "newer", "unread")),
  role: s.oneOf("creator", "member", "reader"),
  pending: s.optional(s.boolean),
  shareKey: s.string,
  driveKey: s.string,
  members: s.number,
  addedAt: s.number,
  invite: s.optional(
    s.object({
      code: s.string,
      owner: s.string,
      links: s.optional(s.array(inviteLinkSchema)),
    }),
  ),
  notice: s.optional(
    s.object({
      kind: s.oneOf("removed", "oldVersion"),
    }),
  ),
  askedToAdd: s.optional(s.number),
  askPutAway: s.optional(s.boolean),
  whoLeft: s.optional(s.array(s.string)),
  whoJoined: s.optional(s.array(s.string)),
  photosLeftOut: s.optional(s.array(s.string)),
  waitingFor: s.optional(s.array(s.string)),
  invitedFriends: s.optional(
    s.array(s.object({ identity: s.string, role: s.oneOf("reader", "member") })),
  ),
  declinedFriends: s.optional(s.array(s.string)),
  keepAll: s.optional(
    s.object({
      mobileData: s.boolean,
      skipsBigVideos: s.optional(s.true),
      videosFirst: s.optional(s.true),
      paused: s.optional(s.oneOf("mobileData", "noSpace")),
    }),
  ),
  helper: s.optional(
    s.object({
      identity: s.string,
      key: s.optional(s.string),
      name: s.optional(s.string),
      connected: s.boolean,
      lastSeenAt: s.optional(s.number),
      state: s.oneOf("waiting", "ready"),
      answersOnTheWay: s.number,
    }),
  ),
  hasNoHelper: s.optional(s.true),
  isSharingOff: s.optional(s.true),
  ledByLostPhone: s.optional(s.oneOf("yours", "theirs")),
  leaveHeldUntil: s.optional(s.number),
  cover: s.optional(s.string),
  identities: s.optional(s.array(s.object({ key: s.string, identity: s.string }))),
});

export const askSummarySchema = s.object({
  code: s.string,
  owner: s.string,
  albumName: s.string,
  ownerName: s.string,
  linkAlbum: s.optional(s.string),
  askedAt: s.number,
  status: s.oneOf("waiting", "declined", "linkOff"),
  accepted: s.optional(s.oneOf("gettingAlbum", "cannotOpen")),
  why: s.optional(s.oneOf("expired", "turnedOff", "replaced", "albumDeleted", "ended")),
  linkEnd: s.optional(s.number),
  closed: s.optional(s.boolean),
  declinedEarlier: s.optional(s.boolean),
  checkCode: s.optional(s.string),
  whoMustUpdate: s.optional(s.oneOf("you")),
  keepAll: s.optional(
    s.object({
      mobileData: s.boolean,
      skipsBigVideos: s.optional(s.true),
      videosFirst: s.optional(s.true),
    }),
  ),
});

export const offerSummarySchema = s.object({
  code: s.string,
  owner: s.string,
  albumName: s.string,
  ownerName: s.string,
  others: s.optional(
    s.object({
      count: s.number,
      people: s.array(s.object({ name: s.string, identity: s.optional(s.string) })),
    }),
  ),
  asked: s.optional(s.true),
});

export const deletedAlbumSchema = s.object({
  id: s.string,
  name: s.string,
  adminName: s.string,
  stillToDrop: s.optional(s.array(s.string)),
});

export const syncStatusSchema = s.object({
  folder: folderSummarySchema,
  name: s.string,
  driveKey: s.string,
  discoveryKey: s.string,
  peers: s.number,
  photos: s.number,
  members: s.array(syncMemberSchema),
  updateNeeded: s.boolean,
  peersBehind: s.array(s.string),
  savedDamage: s.optional(s.oneOf("restored", "lost")),
});

export const joinRequestSchema = s.object({
  requesterKey: s.string,
  requesterName: s.string,
  folderId: s.string,
  folderName: s.string,
  shareKey: s.string,
  requestedAt: s.number,
  viaInvite: s.optional(s.boolean),
  checkCode: s.optional(s.string),
  requesterIdentity: s.optional(s.string),
  declinedEarlier: s.optional(s.boolean),
  removedEarlier: s.optional(s.object({ name: s.string, at: s.number, by: s.optional(s.string) })),
  isSharingOff: s.optional(s.true),
  link: s.optional(inviteLinkSchema),
});

export const declinedAskSchema = s.object({
  folderId: s.string,
  requesterKey: s.string,
  requesterName: s.string,
  declinedAt: s.number,
  linkEnd: s.optional(s.number),
});

export const downloadSpeedSchema = s.object({
  folderId: s.string,
  bytesPerSecond: s.number,
  isDone: s.boolean,
});

export const downloadProgressSchema = s.object({
  folderId: s.string,
  photoId: s.string,
  bytesHere: s.number,
  bytes: s.number,
  next: s.array(s.string),
});

export const clearProgressSchema = s.object({
  folderId: s.string,
  done: s.number,
  total: s.number,
});

const markTotalSchema = s.object({ count: s.number, bytes: s.number });

export const storageReportSchema = s.object({
  totalBytes: s.number,
  freeBytes: s.number,
  albums: s.array(
    s.object({
      folderId: s.string,
      name: s.string,
      kind: s.oneOf("copies", "originals", "newer", "unread"),
      isArchived: s.boolean,
      bytes: s.number,
      marks: s.optional(
        s.object({
          elsewhere: markTotalSchema,
          notSeenLately: markTotalSchema,
          onlyHere: markTotalSchema,
        }),
      ),
    }),
  ),
  clearing: s.optional(clearProgressSchema),
  isSpaceOwed: s.optional(s.true),
  needsRestart: s.optional(s.true),
});

export const clearResultSchema = s.object({
  cleared: s.number,
  freedBytes: s.number,
  kept: s.array(s.object({ why: s.oneOf("nobodyConfirmed", "inUse"), count: s.number })),
});

export const addedOriginalSchema = s.object({ photo: photoSchema, wasHere: s.optional(s.true) });

export const photoChangedSchema = s.object({
  cause: s.oneOf(
    "add",
    "flags",
    "remove",
    "enroll",
    "request",
    "presence",
    "ask",
    "offer",
    "version",
    "holders",
    "role",
    "deleted",
    "dropped",
    "blocks",
    "pictures",
    "original",
    "friend",
    "computers",
  ),
  folderId: s.optional(s.string),
  memberKey: s.optional(s.string),
  code: s.optional(s.string),
  answer: s.optional(s.oneOf("accepted", "declined", "linkOff")),
  why: s.optional(s.oneOf("expired", "turnedOff", "replaced", "albumDeleted", "ended")),
  role: s.optional(
    s.object({
      from: s.oneOf("member", "reader", "creator"),
      to: s.oneOf("member", "reader", "creator"),
      albumName: s.string,
      adminName: s.optional(s.string),
    }),
  ),
  deleted: s.optional(
    s.object({
      albumName: s.string,
      photos: s.array(
        s.object({
          name: s.string,
          adderName: s.string,
          mine: s.boolean,
          deletedBy: s.optional(s.string),
          held: s.optional(s.boolean),
          preview: s.optional(s.true),
          video: s.optional(s.true),
        }),
      ),
    }),
  ),
  dropped: s.optional(s.object({ people: s.array(photoMemberSchema) })),
  original: s.optional(s.object({ id: s.string, state: s.optional(originalStateSchema) })),
});

/** Result schema of every `photos.*` invoke the web reads, by event name. */
/** A friend's or album member's profile picture, as a loopback URL. `keys` are their member keys, one per album. */
export const profilePictureSchema = s.object({
  identity: s.string,
  keys: s.array(s.string),
  picture: s.string,
});

export const photoResultSchemas = {
  "photos.list": s.object({
    photos: s.array(photoSchema),
    next: s.optional(s.number),
    listId: s.optional(s.string),
  }),
  "photos.add": photoSchema,
  "photos.addOriginal": addedOriginalSchema,
  "photos.addVideo": photoSchema,
  "photos.cancelAddVideo": s.object({ cancelled: s.boolean }),
  "photos.remove": s.object({ id: s.string }),
  "photos.copyTo": s.object({ copied: s.boolean }),
  "photos.copyOut": s.object({ name: s.string }),
  "photos.cancelCopyOut": s.object({ cancelled: s.boolean }),
  "photos.saveOut": s.object({ saved: s.number, folder: s.string }),
  "photos.join": syncStatusSchema,
  "photos.enroll": syncStatusSchema,
  "photos.status": syncStatusSchema,
  "photos.folders": s.object({
    folders: s.array(folderSummarySchema),
    archived: s.array(folderSummarySchema),
    deleted: s.array(deletedAlbumSchema),
    activeFolderId: s.string,
    userName: s.string,
    asks: s.array(askSummarySchema),
    offers: s.array(offerSummarySchema),
  }),
  "photos.ask": s.object({ ask: askSummarySchema }),
  "photos.createFolder": s.object({ folder: folderSummarySchema }),
  "photos.setActive": syncStatusSchema,
  "photos.setName": s.object({ name: s.string }),
  "photos.pictures": s.object({ own: s.optional(s.string), people: s.array(profilePictureSchema) }),
  "photos.setPicture": s.object({}),
  "photos.readStaged": s.object({ picture: s.string }),
  "photos.discardStaged": s.object({}),
  "photos.requests": s.object({
    requests: s.array(joinRequestSchema),
    declined: s.array(declinedAskSchema),
  }),
  "photos.makeMember": s.object({ ok: s.boolean }),
  "photos.makeViewer": s.object({ ok: s.boolean }),
  "photos.setSharing": s.object({ ok: s.boolean }),
  "photos.removeMember": s.object({ ok: s.boolean }),
  "photos.report": s.object({ id: s.string }),
  "photos.flags": s.object({ flags: s.array(flagSchema) }),
  "photos.dismissFlag": s.object({ ok: s.boolean }),
  "photos.respond": s.object({ ok: s.boolean }),
  "photos.offerAlbum": s.object({ ok: s.boolean, waiting: s.optional(s.boolean) }),
  "photos.takeBackOffer": s.object({ ok: s.boolean }),
  "photos.declineOffer": s.object({ ok: s.boolean }),
  "photos.clearDeclinedFriend": s.object({ ok: s.boolean }),
  "photos.joinOffer": s.object({ ask: askSummarySchema }),
  "photos.archiveAlbum": s.object({ ok: s.boolean }),
  "photos.restoreAlbum": s.object({ ok: s.boolean }),
  "photos.setKeepAll": s.object({ ok: s.boolean }),
  "photos.downloadFirst": s.object({ ok: s.boolean }),
  "photos.setCover": s.object({ ok: s.boolean }),
  "photos.setNetwork": s.object({ ok: s.boolean }),
  "photos.setShownFormats": s.object({ ok: s.boolean }),
  "photos.storage": storageReportSchema,
  "photos.clearSpace": clearResultSchema,
  "photos.deleteAlbum": s.object({ ok: s.boolean }),
  "photos.leaveAlbum": s.object({
    ok: s.boolean,
    lastCopies: s.optional(s.number),
    isUnchecked: s.optional(s.boolean),
  }),
  "photos.dismissAlbumNotice": s.object({ ok: s.boolean }),
  "photos.dismissWhoLeft": s.object({ ok: s.boolean }),
  "photos.askToAddPhotos": s.object({ askedAt: s.number }),
  "photos.putAskAway": s.object({ ok: s.boolean }),
  "photos.dismissWhoJoined": s.object({ ok: s.boolean }),
  "photos.dismissDeclinedAsk": s.object({ ok: s.boolean }),
  "photos.cancelAsk": s.object({ ok: s.boolean }),
  "photos.linkTurnedOff": s.object({ turnedOff: s.boolean }),
  "photos.turnOffInvite": s.object({ invite: s.object({ code: s.string, owner: s.string }) }),
  "photos.setHelper": s.object({ ok: s.boolean }),
  "photos.saveInviteLink": s.object({ ok: s.boolean }),
  "photos.endInviteLink": s.object({ ok: s.boolean }),
} as const;

/** Validates an invoke result; returns a message naming the field, or null. */
export function checkPhotoResult(name: string, value: unknown): string | null {
  const schema = (photoResultSchemas as Record<string, Schema<unknown>>)[name];
  if (!schema) return null;
  const e = schema.check(value, "result");
  return e ? `${name} contract violation: ${e}` : null;
}

/** Validates a `photos.speed` push payload. */
export function checkDownloadSpeed(value: unknown): string | null {
  const violation = downloadSpeedSchema.check(value, "args");
  return violation ? `photos.speed contract violation: ${violation}` : null;
}

/** Validates a `photos.progress` push payload. */
export function checkDownloadProgress(value: unknown): string | null {
  const violation = downloadProgressSchema.check(value, "args");
  return violation ? `photos.progress contract violation: ${violation}` : null;
}

/** Validates a `photos.clearing` push payload. */
export function checkClearProgress(value: unknown): string | null {
  const violation = clearProgressSchema.check(value, "args");
  return violation ? `photos.clearing contract violation: ${violation}` : null;
}

/** Validates a `photos.changed` push payload. */
export function checkPhotoChanged(value: unknown): string | null {
  const e = photoChangedSchema.check(value, "args");
  return e ? `photos.changed contract violation: ${e}` : null;
}

// Compile-time: each documented TS type must equal its schema's inferred type.
type Equal<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;
type T<S> = S extends Schema<infer X> ? X : never;
export type _ContractChecks = [
  Assert<Equal<T<typeof photoMemberSchema>, PhotoMember>>,
  Assert<Equal<T<typeof holderMemberSchema>, HolderMember>>,
  Assert<Equal<T<typeof photoHoldersSchema>, PhotoHolders>>,
  Assert<Equal<T<typeof photoSchema>, Photo>>,
  Assert<Equal<T<typeof syncMemberSchema>, SyncMember>>,
  Assert<Equal<T<typeof folderSummarySchema>, FolderSummary>>,
  Assert<Equal<T<typeof askSummarySchema>, AskSummary>>,
  Assert<Equal<T<typeof deletedAlbumSchema>, DeletedAlbum>>,
  Assert<Equal<T<typeof syncStatusSchema>, SyncStatus>>,
  Assert<Equal<T<typeof joinRequestSchema>, JoinRequest>>,
  Assert<Equal<T<typeof declinedAskSchema>, DeclinedAsk>>,
  Assert<Equal<T<typeof photoChangedSchema>, PhotoChanged>>,
  Assert<Equal<T<typeof downloadSpeedSchema>, DownloadSpeed>>,
  Assert<Equal<T<typeof downloadProgressSchema>, DownloadProgress>>,
  Assert<Equal<T<typeof clearProgressSchema>, ClearProgress>>,
  Assert<Equal<T<typeof storageReportSchema>, StorageReport>>,
  Assert<Equal<T<typeof clearResultSchema>, ClearResult>>,
  Assert<Equal<T<typeof addedOriginalSchema>, AddedOriginal>>,
];
