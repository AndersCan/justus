import {
  createPluginBus,
  createProtocolMessenger,
  MessageType,
  type InvokeEnvelope,
} from "@ekrooh/bare/core";
import {
  peerEvents,
  photoEvents,
  logEvents,
  type FriendLink,
  friendEvents,
  blockEvents,
  type ComputerCode,
  computerEvents,
  newPhoneEvents,
  seenEvents,
  prefsEvents,
  sharedInEvents,
  type SeenRecord,
  type DevicePrefChange,
  justusLockEvents,
  justusShareEvents,
  justusMediaEvents,
  type AddExtras,
  type AddedOriginal,
  type AddOriginalArgs,
  type ClearRequest,
  type LastCopiesShown,
  type ShownFormat,
  type FlagReason,
  type LogLevel,
  type AddVideoArgs,
  type PickMediaArgs,
  type CopyOutArgs,
  type SaveOutArgs,
  type CopyToArgs,
  type BlockScreenshotsArgs,
  type StatusBarArgs,
  type SendFilesArgs,
  type SetCoverArgs,
  type DownloadFirstArgs,
  type SetSharingArgs,
  type KeepAllChange,
  type NetworkStatus,
  networkEvents,
  type KeepAllChoice,
  type ShownAsk,
} from "@justus/core";
import { guardResult } from "./contract-guard";
import { guardBus, kidModeRefusal } from "./kid-mode/guard-bus";
import { isRefusingChanges } from "./kid-mode/refusing";
import { listAllPhotos } from "./photo-list/list-all-photos";
import { getTransport } from "./transport";
import { workletBase } from "./utils/peer";
import { encodeOriginal, encodePhoto } from "./utils/encode-photo";
import { failedCalls, invokeRecorded } from "./utils/failed-calls";

export const transport = getTransport();

export const messenger = createProtocolMessenger((request, payload) => {
  transport.send(MessageType.ENVELOPE, request, payload);
});

// Subscribed here, not in main.ts: the dev server evaluates main.ts after the
// first requests (friends, join requests) went out, and a reply that lands
// before a listener exists is lost, so those calls time out.
transport.subscribe((message) => messenger.handleIncoming(message.header));

/** Nothing in the page may reach the backend or the phone another way: this bus holds Kid mode's guard. */
export const bus = guardBus(createPluginBus(messenger), { isKidMode: isRefusingChanges });

/** `bus.invoke` with every `justus.photos` result checked against the shared
 * backend/web contract (see `contract-guard.ts`), and every failure remembered
 * so its error screen can show the call (see `utils/failed-calls.ts`). */
async function invoke<R>(envelope: InvokeEnvelope<string, Record<string, unknown>, R>) {
  return invokeRecorded({
    failed: failedCalls,
    envelope,
    run: async (call) => guardResult(call, await bus.invoke(call)),
  });
}

/** The Viewer whose ask to add photos is put away, and the exact ask on screen. */
export interface AskOptions {
  /** The album's owner key from the link. */
  owner: string;
  /** What the link carried: its end time, its protocol and its album name. */
  link?: { linkEnd?: number; linkProtocol?: number; linkAlbum?: string };
  /** What to download of the album once accepted; missing keeps an earlier choice. */
  keepAll?: KeepAllChoice;
}

export interface PutAskAwayOptions {
  memberKey: string;
  askedAt: number;
}

/** The plugin-invoke shell the mantaq actors drive. Every call returns the
 * framework's `Either` tuple `[error, result]`. */
/** A report on one album, named by its id. */
interface DismissFlagOptions {
  folderId: string;
  id: string;
}

/** What the upload route refuses an original with, as the code `addOriginal` refuses the same with. */
const REFUSED_UPLOAD_CODES: Partial<Record<string, string>> = {
  noSpace: "justus.photos/original-no-space",
  tooLarge: "justus.photos/original-too-large",
};

export interface NewPhoneAnswer {
  phone: string;
  isMine: boolean;
}

export const gateway = {
  /** Every album's photos, newest first. */
  list: () => listAllPhotos((position) => invoke(photoEvents.photos.list(true, position))),
  add: (path: string, name?: string, folderId?: string, extras?: AddExtras) =>
    invoke(photoEvents.photos.add(path, name, folderId, extras)),
  /** Encodes a browser-picked file into the copies an album shares and posts
   * them to the worklet's `POST /photos` route (same-origin in the WebView,
   * Vite-proxied in dev): the thumbnail, then the display copy, in one body.
   * The original stays in the page. Same `Either` shape as an invoke; the
   * route answers with the stored (or deduped) photo's id. */
  upload: async (
    file: File,
    folderId?: string,
  ): Promise<[Error | null, { id?: string } | null]> => {
    if (isRefusingChanges()) return kidModeRefusal("photos.upload");
    try {
      const photo = await encodePhoto(file);
      const query = new URLSearchParams({
        filename: photo.filename,
        name: file.name,
        thumb: String(photo.thumb.size),
        ...(folderId ? { folder: folderId } : {}),
        ...(photo.sha256 ? { sha256: photo.sha256 } : {}),
        ...(photo.takenAt ? { takenAt: photo.takenAt } : {}),
      });
      const response = await fetch(`${workletBase()}/photos?${query}`, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: new Blob([photo.thumb, photo.display]),
      });
      const body = (await response.json().catch(() => null)) as {
        id?: string;
        error?: string;
      } | null;
      if (!response.ok) return [new Error(body?.error ?? `HTTP ${response.status}`), null];
      return [null, { id: body?.id }];
    } catch (e) {
      return [e instanceof Error ? e : new Error(String(e)), null];
    }
  },
  /** Adds a file the phone staged to an Originals album, byte for byte. */
  addOriginal: (args: AddOriginalArgs) => invoke(photoEvents.photos.addOriginal(args)),
  /** Adds a browser-picked file to an Originals album, byte for byte. `POST /photos/original` stages the grid
   * picture, when this browser can draw the photo, and then the file; the staged files are then added. */
  uploadOriginal: async (
    file: File,
    folderId: string,
  ): Promise<[Error | null, AddedOriginal | null]> => {
    if (isRefusingChanges()) return kidModeRefusal("photos.upload");
    try {
      const { thumb, takenAt } = await encodeOriginal(file);
      const query = new URLSearchParams(thumb ? { thumb: String(thumb.size) } : {});
      const response = await fetch(`${workletBase()}/photos/original?${query}`, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: new Blob(thumb ? [thumb, file] : [file]),
      });
      const staged = (await response.json().catch(() => null)) as {
        path?: string;
        thumb?: string;
        why?: string;
      } | null;
      if (!staged?.path) {
        const why = staged?.why ?? `HTTP ${response.status}`;
        return [Object.assign(new Error(why), { code: REFUSED_UPLOAD_CODES[why] }), null];
      }
      const { path, thumb: thumbPath } = staged;
      return await gateway.addOriginal({
        path,
        folderId,
        name: file.name,
        thumb: thumbPath,
        takenAt,
      });
    } catch (e) {
      return [e instanceof Error ? e : new Error(String(e)), null];
    }
  },
  addVideo: (args: AddVideoArgs) => invoke(photoEvents.photos.addVideo(args)),
  cancelAddVideo: (jobId: string) => invoke(photoEvents.photos.cancelAddVideo(jobId)),
  remove: (id: string, folderId?: string) => invoke(photoEvents.photos.remove(id, folderId)),
  copyTo: (args: CopyToArgs) => invoke(photoEvents.photos.copyTo(args)),
  copyOut: (args: CopyOutArgs) => invoke(photoEvents.photos.copyOut(args)),
  cancelCopyOut: (batch: string) => invoke(photoEvents.photos.cancelCopyOut(batch)),
  /** Computers only; a phone saves with `share.saveFiles`. */
  saveOut: (args: SaveOutArgs) => invoke(photoEvents.photos.saveOut(args)),
  enroll: (key: string, name: string) => invoke(photoEvents.photos.enroll(key, name)),
  status: () => invoke(photoEvents.photos.status()),
  folders: () => invoke(photoEvents.photos.folders()),
  /** Asks the album's Admin to let this phone in, from a link's code, owner and name hints. */
  ask: (code: string, options: AskOptions) =>
    invoke(
      photoEvents.photos.ask(code, options.owner, {
        ...options.link,
        ...(options.keepAll === undefined ? {} : { keepAll: options.keepAll }),
      }),
    ),
  /** Whether the link's owner turned it off, read from the owner's phone within a few seconds. */
  linkTurnedOff: (code: string, owner: string) =>
    invoke(photoEvents.photos.linkTurnedOff(code, owner)),
  createFolder: (name: string, kind?: "originals") =>
    invoke(photoEvents.photos.createFolder(name, kind)),
  setActive: (folderId: string) => invoke(photoEvents.photos.setActive(folderId)),
  setName: (name: string) => invoke(photoEvents.photos.setName(name)),
  /** This phone's and its friends' profile pictures, as loopback URLs. */
  pictures: () => invoke(photoEvents.photos.pictures()),
  /** Sets this phone's profile picture (a JPEG data URL); no picture removes it. */
  setPicture: (picture?: string) => invoke(photoEvents.photos.setPicture(picture)),
  /** A loopback URL for a photo just picked on the phone, for the crop sheet. */
  readStaged: (path: string) => invoke(photoEvents.photos.readStaged(path)),
  /** Deletes photos the phone's picker staged, once the page has looked at them. */
  discardStaged: (paths: string[]) => invoke(photoEvents.photos.discardStaged(paths)),
  requests: () => invoke(photoEvents.photos.requests()),
  respond: (
    folderId: string,
    requesterKey: string,
    approve: boolean,
    role?: "reader" | "member",
    askedBy?: string,
    isSharingOff?: boolean,
    asked?: ShownAsk,
  ) =>
    invoke(
      photoEvents.photos.respond(
        folderId,
        requesterKey,
        approve,
        role,
        askedBy,
        isSharingOff,
        asked,
      ),
    ),
  turnOffInvite: (folderId: string) => invoke(photoEvents.photos.turnOffInvite(folderId)),
  /** Names the device that takes requests and hands on answers while this phone is off; `null` for none. */
  setHelper: (identity: string | null) => invoke(photoEvents.photos.setHelper(identity)),
  endInviteLink: (folderId: string, endsAt: number) =>
    invoke(photoEvents.photos.endInviteLink(folderId, endsAt)),
  saveInviteLink: (folderId: string, expiresAt: number) =>
    invoke(photoEvents.photos.saveInviteLink(folderId, expiresAt)),
  /** Admin only: takes back the invite sent to one saved friend. */
  takeBackOffer: (folderId: string, identity: string) =>
    invoke(photoEvents.photos.takeBackOffer(folderId, identity)),
  /** Turns down a friend's invite on this phone; the Admin's phone is told. */
  declineOffer: (code: string, owner: string) =>
    invoke(photoEvents.photos.declineOffer(code, owner)),
  /** Admin only: takes one friend off the album's declined list. */
  clearDeclinedFriend: (folderId: string, identity: string) =>
    invoke(photoEvents.photos.clearDeclinedFriend(folderId, identity)),
  /** Asks a saved friend's phone, by key alone, to offer them the album; they join as a Viewer (`reader`) or Collaborator (`member`). Fails with FRIEND_REFUSED or FRIEND_UNREACHABLE. */
  offerAlbum: (folderId: string, identity: string, role: "reader" | "member") =>
    invoke(photoEvents.photos.offerAlbum(folderId, identity, role)),
  /** Joins the album a friend's invite offers; the Admin's phone lets this phone in without an Accept step. */
  joinOffer: (code: string, owner: string) => invoke(photoEvents.photos.joinOffer(code, owner)),
  /** Hides an album on this phone only; it keeps syncing. */
  archiveAlbum: (folderId: string) => invoke(photoEvents.photos.archiveAlbum(folderId)),
  restoreAlbum: (folderId: string) => invoke(photoEvents.photos.restoreAlbum(folderId)),
  /** Turns "keep everything on this phone" on or off for one album; `mobileData` also allows mobile data. */
  setKeepAll: (change: KeepAllChange) => invoke(photoEvents.photos.setKeepAll(change)),
  downloadFirst: (args: DownloadFirstArgs) => invoke(photoEvents.photos.downloadFirst(args)),
  setCover: (args: SetCoverArgs) => invoke(photoEvents.photos.setCover(args)),
  /** Tells the backend whether this phone is on mobile data right now. */
  setNetwork: (status: NetworkStatus) => invoke(photoEvents.photos.setNetwork(status)),
  /** Tells the backend which formats this page can draw; it asks for a JPEG of any other. */
  setShownFormats: (formats: ShownFormat[]) => invoke(photoEvents.photos.setShownFormats(formats)),
  /** What Justus keeps on this phone. */
  storage: () => invoke(photoEvents.photos.storage()),
  /** Takes originals off this phone that another phone says it has. */
  clearSpace: (request: ClearRequest) => invoke(photoEvents.photos.clearSpace(request)),
  /** Takes the album and the photos this phone added off the phone; the Admin cannot leave. */
  leaveAlbum: (folderId: string, shown?: LastCopiesShown) =>
    invoke(photoEvents.photos.leaveAlbum(folderId, shown)),
  /** Admin only: removes the album and every photo in it from every member's phone. */
  deleteAlbum: (folderId: string) => invoke(photoEvents.photos.deleteAlbum(folderId)),
  dismissWhoLeft: (folderId: string) => invoke(photoEvents.photos.dismissWhoLeft(folderId)),
  askToAddPhotos: (folderId: string) => invoke(photoEvents.photos.askToAddPhotos(folderId)),
  dismissWhoJoined: (folderId: string) => invoke(photoEvents.photos.dismissWhoJoined(folderId)),
  dismissAlbumNotice: (folderId: string) => invoke(photoEvents.photos.dismissAlbumNotice(folderId)),
  /** Takes a declined request off this phone. */
  dismissDeclinedAsk: (code: string) => invoke(photoEvents.photos.dismissDeclinedAsk(code)),
  cancelAsk: (code: string) => invoke(photoEvents.photos.cancelAsk(code)),
  makeMember: (folderId: string, memberKey: string) =>
    invoke(photoEvents.photos.makeMember(folderId, memberKey)),
  /** Admin only: puts a Viewer's ask to add photos away; `askedAt` names the exact ask on screen. */
  putAskAway: (folderId: string, ask: PutAskAwayOptions) =>
    invoke(photoEvents.photos.putAskAway(folderId, ask.memberKey, ask.askedAt)),
  /** Admin only: turns a Collaborator into a Viewer; the photos they added stay. */
  makeViewer: (folderId: string, memberKey: string) =>
    invoke(photoEvents.photos.makeViewer(folderId, memberKey)),
  /** Admin only: whether the person may save and share what others added. */
  setSharing: (args: SetSharingArgs) => invoke(photoEvents.photos.setSharing(args)),
  removeMember: (folderId: string, memberKey: string) =>
    invoke(photoEvents.photos.removeMember(folderId, memberKey)),
  flags: (folderId: string) => invoke(photoEvents.photos.flags(folderId)),
  dismissFlag: (options: DismissFlagOptions) =>
    invoke(photoEvents.photos.dismissFlag(options.folderId, options.id)),
  report: (args: {
    folderId: string;
    about: { driveKey: string; photoId?: string };
    reason: FlagReason;
    note?: string;
  }) => invoke(photoEvents.photos.report(args.folderId, args.about, args.reason, args.note)),
  /** Native-host pick (`justus.media`): staged file paths. */
  media: {
    pickMedia: (args: PickMediaArgs) => invoke(justusMediaEvents.media.pickMedia(args)),
  },
  share: {
    send: (text: string) => invoke(justusShareEvents.share.send(text)),
    sendLogs: (name: string) => invoke(justusShareEvents.share.sendLogs(name)),
    sendFiles: (files: SendFilesArgs) => invoke(justusShareEvents.share.sendFiles(files)),
    saveFiles: (files: SendFilesArgs) => invoke(justusShareEvents.share.saveFiles(files)),
    /** The phone apps only. */
    blockScreenshots: (args: BlockScreenshotsArgs) =>
      invoke(justusShareEvents.share.blockScreenshots(args)),
    /** The Android app only. */
    statusBar: (args: StatusBarArgs) => invoke(justusShareEvents.share.statusBar(args)),
  },
  lock: {
    status: () => invoke(justusLockEvents.lock.status()),
    setEnabled: (enabled: boolean) => invoke(justusLockEvents.lock.setEnabled(enabled)),
    /** Shows the phone's own unlock and changes nothing. */
    confirm: () => invoke(justusLockEvents.lock.confirm()),
  },
  /** Native phones only: whether the connection is one the phone pays for by use. */
  network: {
    read: () => invoke(networkEvents.read()),
  },
  logs: {
    view: (opts?: { tail?: number; level?: LogLevel; sources?: string[] }) =>
      invoke(logEvents.view(opts)),
    save: (opts?: { level?: LogLevel; sources?: string[] }) => invoke(logEvents.save(opts)),
    clear: () => invoke(logEvents.clear()),
  },
  friends: {
    list: () => invoke(friendEvents.list()),
    add: (identity: string, name: string) => invoke(friendEvents.add(identity, name)),
    rename: (identity: string, name: string) => invoke(friendEvents.rename(identity, name)),
    remove: (identity: string) => invoke(friendEvents.remove(identity)),
    words: (identity: string) => invoke(friendEvents.words(identity)),
    ownWords: () => invoke(friendEvents.ownWords()),
    link: () => invoke(friendEvents.link()),
    linkHolders: () => invoke(friendEvents.linkHolders()),
    renewLink: () => invoke(friendEvents.renewLink()),
    acceptLink: (link: FriendLink) => invoke(friendEvents.acceptLink(link)),
    acceptedLinks: () => invoke(friendEvents.acceptedLinks()),
    forgetAccept: (secret: string) => invoke(friendEvents.forgetAccept(secret)),
    newcomers: () => invoke(friendEvents.newcomers()),
    met: () => invoke(friendEvents.met()),
    newcomerSeen: (identity: string) => invoke(friendEvents.newcomerSeen(identity)),
  },
  /** This person's own computers, and the code that adds one. */
  computers: {
    read: () => invoke(computerEvents.read()),
    showCode: () => invoke(computerEvents.showCode()),
    hideCode: () => invoke(computerEvents.hideCode()),
    add: (code: ComputerCode) => invoke(computerEvents.add(code)),
    stopAdding: () => invoke(computerEvents.stopAdding()),
    rename: (computer: Pick<ComputerCode, "name"> & { identity: string }) =>
      invoke(computerEvents.rename(computer.identity, computer.name)),
    shutOut: (identity: string) => invoke(computerEvents.shutOut(identity)),
    startOver: (isWanted: boolean) => invoke(computerEvents.startOver(isWanted)),
    activity: () => invoke(computerEvents.activity()),
    deletedPhotos: () => invoke(computerEvents.deletedPhotos()),
    saveDeleted: (ids?: string[]) => invoke(computerEvents.saveDeleted(ids)),
  },
  /** A new phone gets the albums of a lost one back from a computer. */
  newPhone: {
    read: () => invoke(newPhoneEvents.read()),
    showCode: () => invoke(newPhoneEvents.showCode()),
    hideCode: () => invoke(newPhoneEvents.hideCode()),
    bring: (code: ComputerCode) => invoke(newPhoneEvents.bring(code)),
    stopBringing: () => invoke(newPhoneEvents.stopBringing()),
    answer: (said: NewPhoneAnswer) => invoke(newPhoneEvents.answer(said.phone, said.isMine)),
    startOver: (isWanted: boolean) => invoke(newPhoneEvents.startOver(isWanted)),
  },
  peers: {
    report: () => invoke(peerEvents.report()),
  },
  blocks: {
    list: () => invoke(blockEvents.list()),
    add: (identity: string, name: string) => invoke(blockEvents.add(identity, name)),
    remove: (identity: string) => invoke(blockEvents.remove(identity)),
  },
  /** Photos other apps shared to Justus, waiting in the inbox (`justus.sharedIn`). */
  sharedIn: {
    list: () => invoke(sharedInEvents.list()),
    remove: (ids: string[]) => invoke(sharedInEvents.remove(ids)),
  },
  seen: {
    read: () => invoke(seenEvents.read()),
    write: (seen: SeenRecord) => invoke(seenEvents.write(seen)),
  },
  prefs: {
    read: () => invoke(prefsEvents.read()),
    write: (change: DevicePrefChange) => invoke(prefsEvents.write(change)),
  },
};
