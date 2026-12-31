import type { VideoProfileName } from "../video/profiles";
import type { NetworkStatus } from "../network/events";
import type {
  AddedOriginal,
  AddOriginalArgs,
  ClearProgress,
  ClearRequest,
  ClearResult,
  LastCopiesShown,
  LeaveResult,
  ShownFormat,
  StorageReport,
} from "./originals";
import { invokeEvent, type EventSpec, type InvokeEnvelope } from "@ekrooh/bare/core";
import type {
  ProfilePictures,
  AskSummary,
  DeclinedAsk,
  DeletedAlbum,
  FolderSummary,
  JoinRequest,
  ShownAsk,
  KeepAllChoice,
  KeepAllSetting,
  OfferSummary,
  Photo,
  ChangedRole,
  PhotoChanged,
  DownloadProgress,
  DownloadSpeed,
  Role,
  SyncStatus,
  Flag,
  FlagReason,
} from "./types";

/** What `photos.add` takes besides the display copy at `path`. A host that
 * made the shared copies itself passes them here (see `PickedMedia`). */
export type AddExtras = {
  /** The thumbnail, staged next to the display copy. */
  thumb?: string;
  /** The untouched original: read for its hash and date taken, never shared. */
  original?: string;
  /** EXIF date taken, when the host read it (it can read HEIC; we can't). */
  takenAt?: string;
};

type AddArgs = { path?: string; name?: string; folderId?: string } & AddExtras;

/** `id` is a photo this phone added to the album `fromFolderId`. */
export type CopyToArgs = {
  id: string;
  fromFolderId: string;
  toFolderId: string;
  /** Names this copy for `cancelAddVideo`; new for each try. Without one the copy cannot be stopped. */
  jobId?: string;
};

export type CopyOutArgs = {
  id: string;
  /**
   * Whose photo it is: the photo's `member.key`. Without it: this phone's own.
   * Somebody else's only goes out of an Originals album, and never a video.
   */
  memberKey?: string;
  folderId: string;
  /** Names one share: the files of a share are in one folder, and a new share clears the ones before it. */
  batch: string;
};

/** The files of one share, for a computer: `names` as `photos.copyOut` answered. */
export type SaveOutArgs = { batch: string; names: string[] };

/** `folder` is where the files are now, as a person would find it. */
export type SavedOut = { saved: number; folder: string };

/** A video the host has shrunk. `name`, `sha256`, `size` and `takenAt` describe the file the person picked. */
export type AddVideoArgs = {
  /** The shrunk MP4 and its JPEG poster, both in the app's cache folder; deleted when the add ends. */
  path: string;
  poster: string;
  quality: VideoProfileName;
  name: string;
  sha256: string;
  size: number;
  takenAt?: string;
  folderId?: string;
  /** Names the add for `cancelAddVideo`. */
  jobId?: string;
  /** For the log only: codec of the picked file, and what shrank it. */
  codec?: string;
  encoder?: string;
};

/** Checking and storing up to 4 GB. */
const PHOTOS_ADD_VIDEO_TIMEOUT_MS = 60 * 60_000;
/**
 * Calls that add to an album, change it or write to its drive stand in line behind a video being written there.
 * A shorter limit would tell the person that the change failed, and the backend would still make it afterwards.
 */
const PHOTOS_BEHIND_VIDEO_TIMEOUT_MS = PHOTOS_ADD_VIDEO_TIMEOUT_MS;
/** list/status read every member's drive listing — network pulls can be slow. */
const PHOTOS_LIST_TIMEOUT_MS = 30_000;
/** Calls that touch local drives and do not wait for a video — still, don't be stingy. */
const PHOTOS_SHORT_TIMEOUT_MS = 15_000;
/** offerAlbum waits up to 30 s for the friend's phone to answer. */
export const PHOTOS_OFFER_TIMEOUT_MS = 45_000;

/** Where a `photos.list` page starts, and which saved list a later page comes from. */
export type ListOptions = { from?: number; listId?: string };

/** `all`: every album's photos instead of the active album's. */
export type ListArgs = ListOptions & { all?: boolean };

/** `isOn` false: the person saves and shares only their own photos of the album, and their phone blocks screenshots there. */
export type SetSharingArgs = { folderId: string; memberKey: string; isOn: boolean };

/** `cover` as `FolderSummary.cover`; without it no photo is the Cover photo any more. */
export type SetCoverArgs = { folderId: string; cover?: string };

/** One page of photos. `next` is where the next page starts and `listId` the list it comes from; both unset on the last page. */
export type ListResult = { photos: Photo[]; next?: number; listId?: string };

/** `isOn: false` stops the fetching; what is already on this phone stays. */
export type KeepAllChange = KeepAllSetting & { folderId: string; isOn: boolean };

/** The photo or video of an album kept in full that is to come before all others. */
export type DownloadFirstArgs = { folderId: string; photoId: string };

/** `kind` is written into the album once and never changes. Without it the album holds smaller copies. */
export type CreateFolderArgs = { name: string; kind?: "originals" };

export const photoSpecs = {
  list: {
    pluginId: "justus.photos",
    name: "photos.list",
    // Newest first; a phone with many photos answers in pages so each fits the 64 KB invoke header.
    args: {} as ListArgs,
    result: {} as ListResult,
  },
  add: {
    pluginId: "justus.photos",
    name: "photos.add",
    // Either `path` (a file the host picked, already on disk) or `name`
    // (the original file name when the bytes travel in-band as the invoke
    // payload). The plugin picks whichever the caller provided. `folderId`
    // targets an album; without it the photo goes to the active album.
    args: {} as AddArgs,
    result: {} as Photo,
  },
  addOriginal: {
    pluginId: "justus.photos",
    name: "photos.addOriginal",
    args: {} as AddOriginalArgs,
    result: {} as AddedOriginal,
  },
  addVideo: {
    pluginId: "justus.photos",
    name: "photos.addVideo",
    args: {} as AddVideoArgs,
    result: {} as Photo,
  },
  cancelAddVideo: {
    pluginId: "justus.photos",
    name: "photos.cancelAddVideo",
    args: {} as { jobId: string },
    // Also removes a video that landed just before. false: there was nothing to stop or to remove.
    result: {} as { cancelled: boolean },
  },
  remove: {
    pluginId: "justus.photos",
    name: "photos.remove",
    args: {} as { id: string; folderId?: string },
    result: {} as { id: string },
  },
  copyTo: {
    pluginId: "justus.photos",
    name: "photos.copyTo",
    args: {} as CopyToArgs,
    // false: the other album has this photo already.
    result: {} as { copied: boolean },
  },
  copyOut: {
    pluginId: "justus.photos",
    name: "photos.copyOut",
    args: {} as CopyOutArgs,
    // The file's name in the share's folder, for `share.send_files`, `share.save_files` and `photos.saveOut`.
    result: {} as { name: string },
  },
  cancelCopyOut: {
    pluginId: "justus.photos",
    name: "photos.cancelCopyOut",
    // Stops the photo of this share that is being fetched or written, and clears the files of the share.
    args: {} as { batch: string },
    result: {} as { cancelled: boolean },
  },
  saveOut: {
    pluginId: "justus.photos",
    name: "photos.saveOut",
    // Computers only: moves the files of a share to Downloads. A phone uses `share.save_files`.
    args: {} as SaveOutArgs,
    result: {} as SavedOut,
  },
  join: {
    pluginId: "justus.photos",
    name: "photos.join",
    /** `name` is the album name from the invite: shown until the Admin's own
     * record replicates in. */
    args: {} as { key: string; name?: string },
    result: {} as SyncStatus,
  },
  enroll: {
    pluginId: "justus.photos",
    name: "photos.enroll",
    args: {} as { key: string; name: string },
    result: {} as SyncStatus,
  },
  status: {
    pluginId: "justus.photos",
    name: "photos.status",
    args: {} as Record<string, never>,
    result: {} as SyncStatus,
  },
  folders: {
    pluginId: "justus.photos",
    name: "photos.folders",
    args: {} as Record<string, never>,
    result: {} as {
      folders: FolderSummary[];
      /** Albums archived on this phone; they keep syncing. */
      archived: FolderSummary[];
      /** Albums the Admin deleted, until dismissed. */
      deleted: DeletedAlbum[];
      activeFolderId: string;
      /** This phone's own name, "" before it has one. It is here so the page has it without waiting for an album's drives. */
      userName: string;
      asks: AskSummary[];
      offers: OfferSummary[];
    },
  },
  ask: {
    pluginId: "justus.photos",
    name: "photos.ask",
    args: {} as {
      code: string;
      owner: string;
      linkEnd?: number;
      /** The peer protocol of the phone that made the link, when the link names one. */
      linkProtocol?: number;
      /** The album's name as the link gave it. Kept on this phone only. */
      linkAlbum?: string;
      /** What to download of the album once it is accepted. `false` clears an earlier choice; missing keeps it. */
      keepAll?: KeepAllChoice;
    },
    result: {} as { ask: AskSummary },
  },
  createFolder: {
    pluginId: "justus.photos",
    name: "photos.createFolder",
    args: {} as CreateFolderArgs,
    result: {} as { folder: FolderSummary },
  },
  setActive: {
    pluginId: "justus.photos",
    name: "photos.setActive",
    args: {} as { folderId: string },
    result: {} as SyncStatus,
  },
  setName: {
    pluginId: "justus.photos",
    name: "photos.setName",
    args: {} as { name: string },
    result: {} as { name: string },
  },
  /** Profile pictures of friends and of people in a shared album, plus this phone's own.
   * A loopback URL each: a message to the page holds 65,535 bytes. Kept outside any album. */
  pictures: {
    pluginId: "justus.photos",
    name: "photos.pictures",
    args: {} as Record<string, never>,
    result: {} as ProfilePictures,
  },
  /** Sets this phone's profile picture, a JPEG data URL. Leave `picture` out to remove it.
   * Goes to friends and to people in a shared album; not kept in an album. */
  setPicture: {
    pluginId: "justus.photos",
    name: "photos.setPicture",
    args: {} as { picture?: string },
    result: {} as Record<string, never>,
  },
  /** A loopback URL for a photo the phone just picked (staged at `path`), for cropping.
   * Not kept in an album. */
  readStaged: {
    pluginId: "justus.photos",
    name: "photos.readStaged",
    args: {} as { path: string },
    result: {} as { picture: string },
  },
  /** Deletes photos the phone's picker staged (at most three paths), once the page is done
   * looking at them. Only files inside the import roots are touched. */
  discardStaged: {
    pluginId: "justus.photos",
    name: "photos.discardStaged",
    args: {} as { paths: string[] },
    result: {} as Record<string, never>,
  },
  requests: {
    pluginId: "justus.photos",
    name: "photos.requests",
    args: {} as Record<string, never>,
    result: {} as { requests: JoinRequest[]; declined: DeclinedAsk[] },
  },
  makeMember: {
    pluginId: "justus.photos",
    name: "photos.makeMember",
    args: {} as { folderId: string; memberKey: string },
    result: {} as { ok: boolean },
  },
  makeViewer: {
    pluginId: "justus.photos",
    name: "photos.makeViewer",
    args: {} as { folderId: string; memberKey: string },
    result: {} as { ok: boolean },
  },
  setSharing: {
    pluginId: "justus.photos",
    name: "photos.setSharing",
    args: {} as SetSharingArgs,
    result: {} as { ok: boolean },
  },
  removeMember: {
    pluginId: "justus.photos",
    name: "photos.removeMember",
    args: {} as { folderId: string; memberKey: string },
    result: {} as { ok: boolean },
  },
  report: {
    pluginId: "justus.photos",
    name: "photos.report",
    args: {} as {
      folderId: string;
      about: { driveKey: string; photoId?: string };
      reason: FlagReason;
      note?: string;
    },
    result: {} as { id: string },
  },
  flags: {
    pluginId: "justus.photos",
    name: "photos.flags",
    args: {} as { folderId: string },
    result: {} as { flags: Flag[] },
  },
  dismissFlag: {
    pluginId: "justus.photos",
    name: "photos.dismissFlag",
    args: {} as { folderId: string; id: string },
    result: {} as { ok: boolean },
  },
  respond: {
    pluginId: "justus.photos",
    name: "photos.respond",
    args: {} as {
      folderId: string;
      requesterKey: string;
      approve: boolean;
      role?: Role;
      askedBy?: string;
      isSharingOff?: boolean;
      asked?: ShownAsk;
    },
    result: {} as { ok: boolean },
  },
  turnOffInvite: {
    pluginId: "justus.photos",
    name: "photos.turnOffInvite",
    args: {} as { folderId: string },
    result: {} as { invite: { code: string; owner: string } },
  },
  setHelper: {
    pluginId: "justus.photos",
    name: "photos.setHelper",
    args: {} as { identity: string | null },
    result: {} as { ok: boolean },
  },
  saveInviteLink: {
    pluginId: "justus.photos",
    name: "photos.saveInviteLink",
    args: {} as { folderId: string; expiresAt: number },
    result: {} as { ok: boolean },
  },
  endInviteLink: {
    pluginId: "justus.photos",
    name: "photos.endInviteLink",
    args: {} as { folderId: string; endsAt: number },
    result: {} as { ok: boolean },
  },
  offerAlbum: {
    pluginId: "justus.photos",
    name: "photos.offerAlbum",
    args: {} as { folderId: string; identity: string; role?: ChangedRole },
    result: {} as { ok: boolean; waiting?: boolean },
  },
  takeBackOffer: {
    pluginId: "justus.photos",
    name: "photos.takeBackOffer",
    args: {} as { folderId: string; identity: string },
    result: {} as { ok: boolean },
  },
  declineOffer: {
    pluginId: "justus.photos",
    name: "photos.declineOffer",
    args: {} as { code: string; owner: string },
    result: {} as { ok: boolean },
  },
  clearDeclinedFriend: {
    pluginId: "justus.photos",
    name: "photos.clearDeclinedFriend",
    args: {} as { folderId: string; identity: string },
    result: {} as { ok: boolean },
  },
  joinOffer: {
    pluginId: "justus.photos",
    name: "photos.joinOffer",
    args: {} as { code: string; owner: string },
    result: {} as { ask: AskSummary },
  },
  archiveAlbum: {
    pluginId: "justus.photos",
    name: "photos.archiveAlbum",
    args: {} as { folderId: string },
    result: {} as { ok: boolean },
  },
  restoreAlbum: {
    pluginId: "justus.photos",
    name: "photos.restoreAlbum",
    args: {} as { folderId: string },
    result: {} as { ok: boolean },
  },
  setKeepAll: {
    pluginId: "justus.photos",
    name: "photos.setKeepAll",
    args: {} as KeepAllChange,
    result: {} as { ok: boolean },
  },
  downloadFirst: {
    pluginId: "justus.photos",
    name: "photos.downloadFirst",
    args: {} as DownloadFirstArgs,
    result: {} as { ok: boolean },
  },
  setCover: {
    pluginId: "justus.photos",
    name: "photos.setCover",
    args: {} as SetCoverArgs,
    result: {} as { ok: boolean },
  },
  setNetwork: {
    pluginId: "justus.photos",
    name: "photos.setNetwork",
    args: {} as NetworkStatus,
    result: {} as { ok: boolean },
  },
  deleteAlbum: {
    pluginId: "justus.photos",
    name: "photos.deleteAlbum",
    args: {} as { folderId: string },
    result: {} as { ok: boolean },
  },
  leaveAlbum: {
    pluginId: "justus.photos",
    name: "photos.leaveAlbum",
    args: {} as { folderId: string } & LastCopiesShown,
    result: {} as LeaveResult,
  },
  dismissAlbumNotice: {
    pluginId: "justus.photos",
    name: "photos.dismissAlbumNotice",
    args: {} as { folderId: string },
    result: {} as { ok: boolean },
  },
  dismissWhoLeft: {
    pluginId: "justus.photos",
    name: "photos.dismissWhoLeft",
    args: {} as { folderId: string },
    result: {} as { ok: boolean },
  },
  askToAddPhotos: {
    pluginId: "justus.photos",
    name: "photos.askToAddPhotos",
    args: {} as { folderId: string },
    result: {} as { askedAt: number },
  },
  putAskAway: {
    pluginId: "justus.photos",
    name: "photos.putAskAway",
    args: {} as { folderId: string; memberKey: string; askedAt: number },
    result: {} as { ok: boolean },
  },
  dismissWhoJoined: {
    pluginId: "justus.photos",
    name: "photos.dismissWhoJoined",
    args: {} as { folderId: string },
    result: {} as { ok: boolean },
  },
  dismissDeclinedAsk: {
    pluginId: "justus.photos",
    name: "photos.dismissDeclinedAsk",
    args: {} as { code: string },
    result: {} as { ok: boolean },
  },
  cancelAsk: {
    pluginId: "justus.photos",
    name: "photos.cancelAsk",
    args: {} as { code: string },
    result: {} as { ok: boolean },
  },
  linkTurnedOff: {
    pluginId: "justus.photos",
    name: "photos.linkTurnedOff",
    args: {} as { code: string; owner: string },
    result: {} as { turnedOff: boolean },
  },
  /** The formats this phone's page can draw. Sent once per start, before any original is opened. */
  setShownFormats: {
    pluginId: "justus.photos",
    name: "photos.setShownFormats",
    args: {} as { formats: ShownFormat[] },
    result: {} as { ok: boolean },
  },
  storage: {
    pluginId: "justus.photos",
    name: "photos.storage",
    args: {} as Record<string, never>,
    result: {} as StorageReport,
  },
  /** Answers when all of it is done; `photos.clearing` tells how far it is. */
  clearSpace: {
    pluginId: "justus.photos",
    name: "photos.clearSpace",
    args: {} as ClearRequest,
    result: {} as ClearResult,
  },
  changed: {
    pluginId: "justus.photos",
    name: "photos.changed",
    args: {} as PhotoChanged,
    result: {} as never,
  },
  speed: {
    pluginId: "justus.photos",
    name: "photos.speed",
    args: {} as DownloadSpeed,
    result: {} as never,
  },
  progress: {
    pluginId: "justus.photos",
    name: "photos.progress",
    args: {} as DownloadProgress,
    result: {} as never,
  },
  clearing: {
    pluginId: "justus.photos",
    name: "photos.clearing",
    args: {} as ClearProgress,
    result: {} as never,
  },
} as const satisfies Record<string, EventSpec<any, any>>;

export const photoEvents = {
  photos: {
    list(
      all?: boolean,
      options: ListOptions = {},
    ): InvokeEnvelope<"photos.list", ListArgs, ListResult> {
      const args: ListArgs = {};
      if (all) args.all = all;
      if (options.from) args.from = options.from;
      if (options.listId !== undefined) args.listId = options.listId;
      return invokeEvent(photoSpecs.list, args, null, PHOTOS_LIST_TIMEOUT_MS);
    },
    add(
      path: string,
      name?: string,
      folderId?: string,
      extras: AddExtras = {},
    ): InvokeEnvelope<"photos.add", AddArgs, Photo> {
      return invokeEvent(
        photoSpecs.add,
        { path, ...(name ? { name } : {}), ...(folderId ? { folderId } : {}), ...extras },
        null,
        PHOTOS_BEHIND_VIDEO_TIMEOUT_MS,
      );
    },
    /** Adds a picked photo to an Originals album, byte for byte. */
    addOriginal(
      args: AddOriginalArgs,
    ): InvokeEnvelope<"photos.addOriginal", AddOriginalArgs, AddedOriginal> {
      return invokeEvent(photoSpecs.addOriginal, args, null, PHOTOS_BEHIND_VIDEO_TIMEOUT_MS);
    },
    addVideo(args: AddVideoArgs): InvokeEnvelope<"photos.addVideo", AddVideoArgs, Photo> {
      return invokeEvent(photoSpecs.addVideo, args, null, PHOTOS_ADD_VIDEO_TIMEOUT_MS);
    },
    cancelAddVideo(
      jobId: string,
    ): InvokeEnvelope<"photos.cancelAddVideo", { jobId: string }, { cancelled: boolean }> {
      return invokeEvent(photoSpecs.cancelAddVideo, { jobId }, null, PHOTOS_SHORT_TIMEOUT_MS);
    },
    remove(
      id: string,
      folderId?: string,
    ): InvokeEnvelope<"photos.remove", { id: string; folderId?: string }, { id: string }> {
      return invokeEvent(
        photoSpecs.remove,
        folderId ? { id, folderId } : { id },
        null,
        PHOTOS_BEHIND_VIDEO_TIMEOUT_MS,
      );
    },
    /** Copies one of this phone's own photos to another album; anyone else's is refused. */
    copyTo(args: CopyToArgs): InvokeEnvelope<"photos.copyTo", CopyToArgs, { copied: boolean }> {
      return invokeEvent(photoSpecs.copyTo, args, null, PHOTOS_BEHIND_VIDEO_TIMEOUT_MS);
    },
    /** Writes a photo as a file other apps can be given. An original that is not here is fetched first. */
    copyOut(args: CopyOutArgs): InvokeEnvelope<"photos.copyOut", CopyOutArgs, { name: string }> {
      return invokeEvent(photoSpecs.copyOut, args, null, PHOTOS_BEHIND_VIDEO_TIMEOUT_MS);
    },
    cancelCopyOut(
      batch: string,
    ): InvokeEnvelope<"photos.cancelCopyOut", { batch: string }, { cancelled: boolean }> {
      return invokeEvent(photoSpecs.cancelCopyOut, { batch }, null, PHOTOS_SHORT_TIMEOUT_MS);
    },
    saveOut(args: SaveOutArgs): InvokeEnvelope<"photos.saveOut", SaveOutArgs, SavedOut> {
      return invokeEvent(photoSpecs.saveOut, args, null, PHOTOS_BEHIND_VIDEO_TIMEOUT_MS);
    },
    enroll(
      key: string,
      name: string,
    ): InvokeEnvelope<"photos.enroll", { key: string; name: string }, SyncStatus> {
      return invokeEvent(photoSpecs.enroll, { key, name }, null, PHOTOS_BEHIND_VIDEO_TIMEOUT_MS);
    },
    status(): InvokeEnvelope<"photos.status", Record<string, never>, SyncStatus> {
      return invokeEvent(photoSpecs.status, {}, null, PHOTOS_LIST_TIMEOUT_MS);
    },
    folders(): InvokeEnvelope<
      "photos.folders",
      Record<string, never>,
      {
        folders: FolderSummary[];
        archived: FolderSummary[];
        deleted: DeletedAlbum[];
        activeFolderId: string;
        /** This phone's own name, "" before it has one. It is here so the page has it without waiting for an album's drives. */
        userName: string;
        asks: AskSummary[];
        offers: OfferSummary[];
      }
    > {
      return invokeEvent(photoSpecs.folders, {}, null, PHOTOS_LIST_TIMEOUT_MS);
    },
    ask(
      code: string,
      owner: string,
      link: {
        linkEnd?: number;
        linkProtocol?: number;
        linkAlbum?: string;
        keepAll?: KeepAllChoice;
      } = {},
    ): InvokeEnvelope<
      "photos.ask",
      {
        code: string;
        owner: string;
        linkEnd?: number;
        linkProtocol?: number;
        linkAlbum?: string;
        keepAll?: KeepAllChoice;
      },
      { ask: AskSummary }
    > {
      return invokeEvent(photoSpecs.ask, { code, owner, ...link }, null, PHOTOS_SHORT_TIMEOUT_MS);
    },
    createFolder(
      name: string,
      kind?: "originals",
    ): InvokeEnvelope<"photos.createFolder", CreateFolderArgs, { folder: FolderSummary }> {
      const args: CreateFolderArgs = kind === undefined ? { name } : { name, kind };
      return invokeEvent(photoSpecs.createFolder, args, null, PHOTOS_SHORT_TIMEOUT_MS);
    },
    setActive(
      folderId: string,
    ): InvokeEnvelope<"photos.setActive", { folderId: string }, SyncStatus> {
      return invokeEvent(photoSpecs.setActive, { folderId }, null, PHOTOS_SHORT_TIMEOUT_MS);
    },
    setName(name: string): InvokeEnvelope<"photos.setName", { name: string }, { name: string }> {
      return invokeEvent(photoSpecs.setName, { name }, null, PHOTOS_BEHIND_VIDEO_TIMEOUT_MS);
    },
    pictures(): InvokeEnvelope<
      "photos.pictures",
      Record<string, never>,
      { own?: string; people: { identity: string; keys: string[]; picture: string }[] }
    > {
      return invokeEvent(photoSpecs.pictures, {}, null, PHOTOS_SHORT_TIMEOUT_MS);
    },
    setPicture(
      picture?: string,
    ): InvokeEnvelope<"photos.setPicture", { picture?: string }, { picture?: string }> {
      const args = picture === undefined ? {} : { picture };
      return invokeEvent(photoSpecs.setPicture, args, null, PHOTOS_BEHIND_VIDEO_TIMEOUT_MS);
    },
    readStaged(
      path: string,
    ): InvokeEnvelope<"photos.readStaged", { path: string }, { picture: string }> {
      return invokeEvent(photoSpecs.readStaged, { path }, null, PHOTOS_BEHIND_VIDEO_TIMEOUT_MS);
    },
    discardStaged(
      paths: string[],
    ): InvokeEnvelope<"photos.discardStaged", { paths: string[] }, Record<string, never>> {
      return invokeEvent(photoSpecs.discardStaged, { paths }, null, PHOTOS_SHORT_TIMEOUT_MS);
    },
    requests(): InvokeEnvelope<
      "photos.requests",
      Record<string, never>,
      { requests: JoinRequest[]; declined: DeclinedAsk[] }
    > {
      return invokeEvent(photoSpecs.requests, {}, null, PHOTOS_LIST_TIMEOUT_MS);
    },
    makeMember(
      folderId: string,
      memberKey: string,
    ): InvokeEnvelope<
      "photos.makeMember",
      { folderId: string; memberKey: string },
      { ok: boolean }
    > {
      return invokeEvent(
        photoSpecs.makeMember,
        { folderId, memberKey },
        null,
        PHOTOS_BEHIND_VIDEO_TIMEOUT_MS,
      );
    },
    makeViewer(
      folderId: string,
      memberKey: string,
    ): InvokeEnvelope<
      "photos.makeViewer",
      { folderId: string; memberKey: string },
      { ok: boolean }
    > {
      return invokeEvent(
        photoSpecs.makeViewer,
        { folderId, memberKey },
        null,
        PHOTOS_BEHIND_VIDEO_TIMEOUT_MS,
      );
    },
    setSharing(
      args: SetSharingArgs,
    ): InvokeEnvelope<"photos.setSharing", SetSharingArgs, { ok: boolean }> {
      return invokeEvent(photoSpecs.setSharing, args, null, PHOTOS_BEHIND_VIDEO_TIMEOUT_MS);
    },
    removeMember(
      folderId: string,
      memberKey: string,
    ): InvokeEnvelope<
      "photos.removeMember",
      { folderId: string; memberKey: string },
      { ok: boolean }
    > {
      return invokeEvent(
        photoSpecs.removeMember,
        { folderId, memberKey },
        null,
        PHOTOS_BEHIND_VIDEO_TIMEOUT_MS,
      );
    },
    report(
      folderId: string,
      about: { driveKey: string; photoId?: string },
      reason: FlagReason,
      note?: string,
    ): InvokeEnvelope<
      "photos.report",
      {
        folderId: string;
        about: { driveKey: string; photoId?: string };
        reason: FlagReason;
        note?: string;
      },
      { id: string }
    > {
      return invokeEvent(
        photoSpecs.report,
        { folderId, about, reason, ...(note === undefined ? {} : { note }) },
        null,
        PHOTOS_BEHIND_VIDEO_TIMEOUT_MS,
      );
    },
    flags(
      folderId: string,
    ): InvokeEnvelope<"photos.flags", { folderId: string }, { flags: Flag[] }> {
      return invokeEvent(photoSpecs.flags, { folderId }, null, PHOTOS_SHORT_TIMEOUT_MS);
    },
    dismissFlag(
      folderId: string,
      id: string,
    ): InvokeEnvelope<"photos.dismissFlag", { folderId: string; id: string }, { ok: boolean }> {
      return invokeEvent(photoSpecs.dismissFlag, { folderId, id }, null, PHOTOS_SHORT_TIMEOUT_MS);
    },
    respond(
      folderId: string,
      requesterKey: string,
      approve: boolean,
      role?: Role,
      askedBy?: string,
      isSharingOff?: boolean,
      asked?: ShownAsk,
    ): InvokeEnvelope<
      "photos.respond",
      {
        folderId: string;
        requesterKey: string;
        approve: boolean;
        role?: Role;
        askedBy?: string;
        isSharingOff?: boolean;
        asked?: ShownAsk;
      },
      { ok: boolean }
    > {
      return invokeEvent(
        photoSpecs.respond,
        {
          folderId,
          requesterKey,
          approve,
          ...(role === undefined ? {} : { role }),
          ...(askedBy === undefined ? {} : { askedBy }),
          ...(isSharingOff === undefined ? {} : { isSharingOff }),
          ...(asked === undefined ? {} : { asked }),
        },
        null,
        PHOTOS_BEHIND_VIDEO_TIMEOUT_MS,
      );
    },
    turnOffInvite(
      folderId: string,
    ): InvokeEnvelope<
      "photos.turnOffInvite",
      { folderId: string },
      { invite: { code: string; owner: string } }
    > {
      return invokeEvent(photoSpecs.turnOffInvite, { folderId }, null, PHOTOS_SHORT_TIMEOUT_MS);
    },
    /** Names the device that stands in while this phone is off; `null` for none. */
    setHelper(
      identity: string | null,
    ): InvokeEnvelope<"photos.setHelper", { identity: string | null }, { ok: boolean }> {
      return invokeEvent(photoSpecs.setHelper, { identity }, null, PHOTOS_SHORT_TIMEOUT_MS);
    },
    endInviteLink(
      folderId: string,
      endsAt: number,
    ): InvokeEnvelope<
      "photos.endInviteLink",
      { folderId: string; endsAt: number },
      { ok: boolean }
    > {
      return invokeEvent(
        photoSpecs.endInviteLink,
        { folderId, endsAt },
        null,
        PHOTOS_SHORT_TIMEOUT_MS,
      );
    },
    saveInviteLink(
      folderId: string,
      expiresAt: number,
    ): InvokeEnvelope<
      "photos.saveInviteLink",
      { folderId: string; expiresAt: number },
      { ok: boolean }
    > {
      return invokeEvent(
        photoSpecs.saveInviteLink,
        { folderId, expiresAt },
        null,
        PHOTOS_SHORT_TIMEOUT_MS,
      );
    },
    offerAlbum(
      folderId: string,
      identity: string,
      role?: ChangedRole,
    ): InvokeEnvelope<
      "photos.offerAlbum",
      { folderId: string; identity: string; role?: ChangedRole },
      { ok: boolean; waiting?: boolean }
    > {
      return invokeEvent(
        photoSpecs.offerAlbum,
        role === undefined ? { folderId, identity } : { folderId, identity, role },
        null,
        PHOTOS_OFFER_TIMEOUT_MS,
      );
    },
    declineOffer(
      code: string,
      owner: string,
    ): InvokeEnvelope<"photos.declineOffer", { code: string; owner: string }, { ok: boolean }> {
      return invokeEvent(photoSpecs.declineOffer, { code, owner }, null, PHOTOS_SHORT_TIMEOUT_MS);
    },
    clearDeclinedFriend(
      folderId: string,
      identity: string,
    ): InvokeEnvelope<
      "photos.clearDeclinedFriend",
      { folderId: string; identity: string },
      { ok: boolean }
    > {
      return invokeEvent(
        photoSpecs.clearDeclinedFriend,
        { folderId, identity },
        null,
        PHOTOS_SHORT_TIMEOUT_MS,
      );
    },
    takeBackOffer(
      folderId: string,
      identity: string,
    ): InvokeEnvelope<
      "photos.takeBackOffer",
      { folderId: string; identity: string },
      { ok: boolean }
    > {
      return invokeEvent(
        photoSpecs.takeBackOffer,
        { folderId, identity },
        null,
        PHOTOS_SHORT_TIMEOUT_MS,
      );
    },
    joinOffer(
      code: string,
      owner: string,
    ): InvokeEnvelope<"photos.joinOffer", { code: string; owner: string }, { ask: AskSummary }> {
      return invokeEvent(photoSpecs.joinOffer, { code, owner }, null, PHOTOS_SHORT_TIMEOUT_MS);
    },
    archiveAlbum(
      folderId: string,
    ): InvokeEnvelope<"photos.archiveAlbum", { folderId: string }, { ok: boolean }> {
      return invokeEvent(photoSpecs.archiveAlbum, { folderId }, null, PHOTOS_SHORT_TIMEOUT_MS);
    },
    restoreAlbum(
      folderId: string,
    ): InvokeEnvelope<"photos.restoreAlbum", { folderId: string }, { ok: boolean }> {
      return invokeEvent(photoSpecs.restoreAlbum, { folderId }, null, PHOTOS_SHORT_TIMEOUT_MS);
    },
    /** Turns "keep everything on this phone" on or off for one album. */
    setKeepAll(
      change: KeepAllChange,
    ): InvokeEnvelope<"photos.setKeepAll", KeepAllChange, { ok: boolean }> {
      return invokeEvent(photoSpecs.setKeepAll, change, null, PHOTOS_SHORT_TIMEOUT_MS);
    },
    /** Puts one file first in the queue of an album this phone keeps in full, until the app closes. */
    downloadFirst(
      args: DownloadFirstArgs,
    ): InvokeEnvelope<"photos.downloadFirst", DownloadFirstArgs, { ok: boolean }> {
      return invokeEvent(photoSpecs.downloadFirst, args, null, PHOTOS_SHORT_TIMEOUT_MS);
    },
    /** Admin: marks the photo on the album's card, or takes the mark off. */
    setCover(args: SetCoverArgs): InvokeEnvelope<"photos.setCover", SetCoverArgs, { ok: boolean }> {
      return invokeEvent(photoSpecs.setCover, args, null, PHOTOS_BEHIND_VIDEO_TIMEOUT_MS);
    },
    /** Tells the backend, which cannot see it, whether the phone is on mobile data. */
    setNetwork(
      status: NetworkStatus,
    ): InvokeEnvelope<"photos.setNetwork", NetworkStatus, { ok: boolean }> {
      return invokeEvent(photoSpecs.setNetwork, status, null, PHOTOS_SHORT_TIMEOUT_MS);
    },
    setShownFormats(
      formats: ShownFormat[],
    ): InvokeEnvelope<"photos.setShownFormats", { formats: ShownFormat[] }, { ok: boolean }> {
      return invokeEvent(photoSpecs.setShownFormats, { formats }, null, PHOTOS_SHORT_TIMEOUT_MS);
    },
    storage(): InvokeEnvelope<"photos.storage", Record<string, never>, StorageReport> {
      return invokeEvent(photoSpecs.storage, {}, null, PHOTOS_LIST_TIMEOUT_MS);
    },
    clearSpace(
      request: ClearRequest,
    ): InvokeEnvelope<"photos.clearSpace", ClearRequest, ClearResult> {
      return invokeEvent(photoSpecs.clearSpace, request, null, PHOTOS_BEHIND_VIDEO_TIMEOUT_MS);
    },
    deleteAlbum(
      folderId: string,
    ): InvokeEnvelope<"photos.deleteAlbum", { folderId: string }, { ok: boolean }> {
      return invokeEvent(
        photoSpecs.deleteAlbum,
        { folderId },
        null,
        PHOTOS_BEHIND_VIDEO_TIMEOUT_MS,
      );
    },
    leaveAlbum(
      folderId: string,
      shown: LastCopiesShown = {},
    ): InvokeEnvelope<"photos.leaveAlbum", { folderId: string } & LastCopiesShown, LeaveResult> {
      return invokeEvent(
        photoSpecs.leaveAlbum,
        { folderId, ...shown },
        null,
        PHOTOS_BEHIND_VIDEO_TIMEOUT_MS,
      );
    },
    dismissAlbumNotice(
      folderId: string,
    ): InvokeEnvelope<"photos.dismissAlbumNotice", { folderId: string }, { ok: boolean }> {
      return invokeEvent(
        photoSpecs.dismissAlbumNotice,
        { folderId },
        null,
        PHOTOS_SHORT_TIMEOUT_MS,
      );
    },
    dismissWhoJoined(
      folderId: string,
    ): InvokeEnvelope<"photos.dismissWhoJoined", { folderId: string }, { ok: boolean }> {
      return invokeEvent(photoSpecs.dismissWhoJoined, { folderId }, null, PHOTOS_SHORT_TIMEOUT_MS);
    },
    dismissWhoLeft(
      folderId: string,
    ): InvokeEnvelope<"photos.dismissWhoLeft", { folderId: string }, { ok: boolean }> {
      return invokeEvent(photoSpecs.dismissWhoLeft, { folderId }, null, PHOTOS_SHORT_TIMEOUT_MS);
    },
    askToAddPhotos(
      folderId: string,
    ): InvokeEnvelope<"photos.askToAddPhotos", { folderId: string }, { askedAt: number }> {
      return invokeEvent(
        photoSpecs.askToAddPhotos,
        { folderId },
        null,
        PHOTOS_BEHIND_VIDEO_TIMEOUT_MS,
      );
    },
    putAskAway(
      folderId: string,
      memberKey: string,
      askedAt: number,
    ): InvokeEnvelope<
      "photos.putAskAway",
      { folderId: string; memberKey: string; askedAt: number },
      { ok: boolean }
    > {
      return invokeEvent(
        photoSpecs.putAskAway,
        { folderId, memberKey, askedAt },
        null,
        PHOTOS_BEHIND_VIDEO_TIMEOUT_MS,
      );
    },
    dismissDeclinedAsk(
      code: string,
    ): InvokeEnvelope<"photos.dismissDeclinedAsk", { code: string }, { ok: boolean }> {
      return invokeEvent(photoSpecs.dismissDeclinedAsk, { code }, null, PHOTOS_SHORT_TIMEOUT_MS);
    },
    cancelAsk(code: string): InvokeEnvelope<"photos.cancelAsk", { code: string }, { ok: boolean }> {
      return invokeEvent(photoSpecs.cancelAsk, { code }, null, PHOTOS_SHORT_TIMEOUT_MS);
    },
    linkTurnedOff(
      code: string,
      owner: string,
    ): InvokeEnvelope<
      "photos.linkTurnedOff",
      { code: string; owner: string },
      { turnedOff: boolean }
    > {
      return invokeEvent(photoSpecs.linkTurnedOff, { code, owner }, null, PHOTOS_SHORT_TIMEOUT_MS);
    },
  },
} as const;
