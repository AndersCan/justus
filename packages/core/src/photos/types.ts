import type { VideoRecord } from "../video/video-record";
import type { OriginalFacts } from "./original-facts";
import type { AlbumKind, HolderMark, OriginalChange, OriginalState } from "./originals";

export type Role = "creator" | "member" | "reader";

/** Provenance of a photo: the member drive it lives in + the device name from
 * that drive's `/device.json`. */
export type PhotoMember = {
  key: string;
  name: string;
};

/** Someone in a photo's holders list, with whether this phone reaches theirs, as Members reads it. */
export type HolderMember = PhotoMember & {
  /** This phone is connected to theirs right now. */
  connected: boolean;
  /** When this phone last reached theirs (ms epoch, this phone's clock). Unset if never. */
  lastSeenAt?: number;
  /** Their identity key, the same in every album, for the friend name you saved. Unset until their `/device.json` names it. */
  identity?: string;
  /** Their colour seat in the photo's album, as on Members. Unset until the Admin's phone has given one. */
  color?: number;
};

/** A phone that has a full copy but has not been connected for a while: when it last was (ms epoch, this phone's clock). */
export type QuietHolder = HolderMember & { lastSeenAt: number };

/** Who has a full copy of a photo, as their phones last told this one, on a phone still in the album. */
export type InAlbumHolders = {
  kind: "inAlbum";
  /** This phone has the full copy (it added the photo, or the copy finished arriving). */
  here: boolean;
  /** This phone has the photo's preview (thumbnail) but not the full copy. Always false when `here`. */
  previewHere: boolean;
  /** Current album people other than this phone with a full copy, the adder always included. Sorted by name, then key. */
  others: HolderMember[];
  /** Holders not connected now and last connected 3 days ago or more. Never in `others`. Newest `lastSeenAt` first, then name, then key. */
  quiet: QuietHolder[];
  /** Current album people (not this phone, not in `others`) whose phone has not said what it holds. Sorted like `others`. */
  unsure: HolderMember[];
  /** Current album people (not this phone, not the adder) whose phone said what it holds, without this photo or its preview. Sorted like `others`. Each carries their phone's presence, so the line can say a friend's phone is off wherever the photo is opened. */
  waiting: HolderMember[];
  /** Current album people (not this phone, not in `others`) whose phone said it showed this photo's preview but has no full copy. Sorted like `others`. */
  previews: HolderMember[];
  /** Names of people the Admin removed who had a copy when they went; they keep it. Sorted, unique. */
  former: string[];
  /** Names of people who left the album and had a copy when they went; their phone deleted it, so they are not holders. Sorted, unique. */
  left: string[];
  /** Your colour seat in the photo's album, as on your own Members row. Unset until the Admin's phone has given one. */
  yourColor?: number;
};

/** This phone was removed from the album: it hears no other phone, so it knows only its own copy. */
export type RemovedHolders = {
  kind: "removed";
  /** This phone has the full copy (it added the photo, or the copy finished arriving). */
  here: boolean;
};

/** Who has a full copy of a photo. Read `kind` first: a removed phone has no list of other people. */
export type PhotoHolders = InAlbumHolders | RemovedHolders;

export type Photo = {
  /** File id within the member drive (e.g. `abc123`). */
  id: string;
  /** Loopback-served URL of the display copy (same-origin, cookie-gated on
   * device). Its bytes are fetched from the member only when it is loaded. */
  url: string;
  /** Loopback-served URL of the thumbnail. Unset for photos added before
   * thumbnails existed: show `url` instead, with `FOR_GRID` when somebody else added it. */
  thumbUrl?: string;
  /** File name, with the extension of the shared copy. */
  name: string;
  mime: string;
  size: number;
  /** When it was added to Justus (ms epoch) — the "date added" timeline. */
  addedAt: number;
  /** When it was taken, from the photo's EXIF: camera wall-clock time
   * `YYYY-MM-DDTHH:MM:SS`, plus `±HH:MM` when the camera recorded its offset.
   * Unset when the file carries no capture date. */
  takenAt?: string;
  member: PhotoMember;
  /** sha256 of the original bytes on the adding device (ingest dedupe); of the stored bytes when `original` is set.
   * Optional: entries stored before this field existed don't carry it. */
  sha256?: string;
  /** The folder (album) this photo belongs to. Set by every list, so a
   * cross-album list can be filtered and acted on per album. */
  folderId?: string;
  /** True when this device added the photo (it lives on our own drive). */
  mine?: boolean;
  /** Set when `mine`: the version of this phone's drive in the album that the photo came with. A computer's count says up to which one it goes. */
  driveVersion?: number;
  /** Set when the same person added it on the phone that this one replaced. */
  fromOldPhone?: true;
  /** Set while Sharing is off for this device's person, on what they added with any of their devices. */
  isOfPerson?: true;
  /** Unset when this phone cannot tell yet. */
  holders?: PhotoHolders;
  /** Set for a video: its codec, length, size and quality as the adding phone describes them. `url` then serves the mp4. */
  video?: VideoRecord;
  /** Set for every photo of an Originals album, never for a video: what the stored file is. `url` serves it, or a JPEG made from it. */
  original?: OriginalFacts;
  /** Why the original cannot be loaded right now. Unset when it can. */
  originalState?: OriginalState;
  /** Set when the original is on this phone: who else has it. */
  mark?: HolderMark;
  /** Set on one photo of an album at most: the one its card shows, as its small picture is on this phone. The Cover photo when that is so, else the newest. */
  isOnCard?: true;
};

export type SyncMember = {
  key: string;
  name: string;
  /** True for the album's Admin (the creator of the folder). */
  admin: boolean;
  /** True when this device can reach the member right now. This device always
   * counts as connected to itself. */
  connected: boolean;
  /** Last time the member was reachable (ms epoch); unset if never seen. */
  lastSeenAt?: number;
  /** The member's identity drive key: the same in every album. Unset until their
   * `/device.json` names it (older apps never do). */
  identity?: string;
  /** Accepted as a Viewer: sees every photo, adds none. Unset for the Admin and Collaborators. */
  viewer?: boolean;
  /** On the Admin's phone only: when this Viewer asked to add photos (ms epoch). Unset otherwise, and unset while the ask is put away. */
  askedToAdd?: number;
  /** On the Admin's phone only: this Viewer's ask to add photos is put away for now. `askedToAdd` is then unset. */
  askPutAway?: boolean;
  /** The person's colour seat in the album, the same on every phone: 0 for the Admin, then 1, 2, … in
   * the order people were let in. Unset until the Admin's phone has given one. */
  color?: number;
  /** On the Admin's phone only: Sharing is off for this person, see `FolderSummary.isSharingOff`. Unset while it is on. */
  isSharingOff?: true;
  /** The name this person joined the album with; `name` is what they call themselves now. Unset for
   * this phone and for the Admin, who never joined. */
  joinedAs?: string;
  /** Ids of photos the Admin deleted that the person's phone still says it holds or previewed, sorted.
   * Unset when there are none, or when this phone cannot tell (their record is silent). Never set on this phone. */
  stillToDrop?: string[];
};

/** A call A device's view of one folder it belongs to. A device can hold many
 * folders; exactly one is active (the gallery shows it). */
/** Why an album is only there to look at: this phone was removed from it, or it is from 0.5.0 or older, or was handed over. */
export type FolderNotice = {
  kind: "removed" | "oldVersion";
};

/** A video above this counts as big; an album can be kept in full without those. */
export const BIG_VIDEO_BYTES = 100_000_000;

/** How this phone downloads an album in full by itself. */
export type KeepAllSetting = {
  /** Also over a connection the phone pays for by use. */
  mobileData: boolean;
  /** Set when videos over `BIG_VIDEO_BYTES` are left out: they come when played. */
  skipsBigVideos?: true;
  /** Set when videos come before photos. */
  videosFirst?: true;
};

/** What a joiner picks for an album: `false` keeps small copies, else how all of it is downloaded. */
export type KeepAllChoice = false | KeepAllSetting;

/** Why the photos and videos of an album kept on this phone are not being fetched right now. */
export type KeepAllPause = "mobileData" | "noSpace";

/** This phone fetches every photo and video of the album by itself. */
export type KeepAll = KeepAllSetting & {
  /** Unset while nothing but a missing phone holds it up. */
  paused?: KeepAllPause;
};

export type FolderSummary = {
  /** Local id of the folder on this device (stable across sessions). */
  id: string;
  /** User-given name; creators set it at creation, joiners see the name the
   * creator set once the folder's registry is read. */
  name: string;
  /** What the album holds. Unset: smaller copies, as every album before Originals albums. */
  kind?: Exclude<AlbumKind, "copies">;
  /** This device's role in the folder. */
  role: Role;
  /** True while this device's writer enrollment is awaiting the creator's
   * approval (a requested join). The device can read by share key regardless. */
  pending?: boolean;
  /** The folder's share key — the creator drive's key (hex). */
  shareKey: string;
  /** This device's drive key (hex). Empty for readers. */
  driveKey: string;
  /** Member count as known from the registry (creator + writers). */
  members: number;
  /** When this device joined/created the folder (ms epoch). */
  addedAt: number;
  /** The invite code: the creator's own, or the one a joiner asked through. */
  invite?: {
    code: string;
    owner: string;
    links?: InviteLinkSummary[];
    lastEnded?: EndedInviteLink;
  };
  /** Set on an album that is only there to look at. */
  notice?: FolderNotice;
  /** Admin only: names of people who left on their own, in the order they left, until the Admin dismisses the line. Unset when none. */
  whoLeft?: string[];
  /** Viewer only: when this phone asked the Admin to let it add photos (ms epoch). Unset when it has not asked, or once its role changed or it was removed. */
  askedToAdd?: number;
  /** Viewer only: the Admin put this phone's ask away for now. Set together with `askedToAdd`; unset once the phone asks again, its role changes or it is removed. */
  askPutAway?: boolean;
  /** Names of people let in after this phone, oldest first, until dismissed. Unset when none. */
  whoJoined?: string[];
  /** Collaborator only: names of this phone's own photos that are no longer in this album of originals: it came back on a new drive without them, and no phone in reach had them. They come back by themselves when one has. Unset when none, and once `dismissWhoLeft` is called. */
  photosLeftOut?: string[];
  /** Admin only: identity keys of friends whose invite is waiting for them to open Justus, oldest first. */
  waitingFor?: string[];
  /** Admin only: friends invited to this album who have not joined; the ones whose phone has not taken the invite yet come first. */
  invitedFriends?: InvitedFriend[];
  /** Admin only: identity keys of friends who declined an invite to this album, oldest first, until the Admin clears them or invites them again. Unset when none. */
  declinedFriends?: string[];
  /** Set when this phone keeps everything in the album. Never told to the other people. */
  keepAll?: KeepAll;
  /** Set on somebody's own computer, for an album it has because that person is in it. `endsAt` (ms): the person left or deleted the album, and the computer deletes it then. Also set on a new phone, for an album that came back, until it is decided that it is the person's phone: it can only be looked at. */
  keptForPerson?: { endsAt?: number };
  /** Set for an album whose Admin's phone was replaced by a new one: nobody is Admin there any more. "yours" on the new phone itself: it can only look, and a new album takes its place. "theirs" for the others, who go on adding. */
  ledByLostPhone?: "yours" | "theirs";
  /** Set on a new phone while this album cannot be left yet, as the lost phone can still say no: the time (ms) until which it cannot. Unset once that time has passed or it may be left. */
  leaveHeldUntil?: number;
  /** Admin only: the device this phone named its helper, when it is a Collaborator in the album or a computer of this person. */
  helper?: AlbumHelper;
  /** Admin only: no device is the helper since a phone was lost, and the Admin did not say yet whether they want one. `photos.setHelper` ends it. */
  hasNoHelper?: true;
  /** The Admin turned Sharing off for this device's person: they save and share only their own photos of the album, and their phone blocks screenshots there. Unset while it is on. */
  isSharingOff?: true;
  /** The Cover photo the Admin marked, as `<member.key>:<id>` of a photo. Unset when none is marked. The album need not have it any more: then the card goes by the newest photo. */
  cover?: string;
  /** Everyone else in the album whose identity this phone has read: their key in the album and their identity key, the one friends are saved under. This phone and people not read yet are left out. Unset when none. */
  identities?: { key: string; identity: string }[];
};

/** What the helper does for one album while the Admin's phone is off. */
export type AlbumHelper = {
  identity: string;
  /** Its key in this album, as `status` lists the album's people. Unset while this phone does not know it, and for a computer of this person that is no Collaborator there. */
  key?: string;
  /** Its name in this album, or on this person's list of computers, when known. */
  name?: string;
  /** True while this phone can reach it. */
  connected: boolean;
  /** Last time this phone could reach it (ms epoch); unset if never. */
  lastSeenAt?: number;
  /** "ready" once the helper takes requests through the album's invite link as it is now. "waiting" until this phone and the helper have met since the last change. */
  state: "waiting" | "ready";
  /** Each yes or No this phone gave that the helper cannot hand over yet: this phone has to stay on until it is 0. */
  answersOnTheWay: number;
};

/** A link the Admin made that still works: not ended and not run out. Admin's phone only. */
export type InviteLinkSummary = {
  /** When the link was made (ms since the epoch). */
  madeAt: number;
  /** When it stops working (ms since the epoch): the link's end time. */
  endsAt: number;
  /** The name of the earlier Admin who made it; absent for a link this phone made. */
  madeBy?: string;
  /** Set when somebody was removed after the link was made: an ask from them through it is not shown, so the app sends a newer one. */
  beforeRemove?: boolean;
};

/** The link of this phone that stopped working last. Admin's phone only. */
export type EndedInviteLink = {
  why: "turnedOff" | "ranOut";
  /** The end time the link was given (ms since the epoch); missing when all links were turned off at once. */
  endsAt?: number;
};

/** A friend the Admin invited who has not joined yet. */
export type InvitedFriend = {
  /** The friend's identity key (the key they are saved under in friends). */
  identity: string;
  /** What they become when they join. */
  role: "reader" | "member";
};

/** An album its Admin deleted for everyone. The phone removed the album and its
 * photos; this notice stays until the person dismisses it. */
export type DeletedAlbum = {
  /** The id the album had on this phone. */
  id: string;
  name: string;
  /** The Admin's name, as the phone last knew it. */
  adminName: string;
  /** Only on the phone of the Admin who deleted it: the phones that have not said they dropped the album. Never empty. */
  stillToDrop?: string[];
};

/** Why an invite link stopped working for an ask, as the Admin's phone said. Missing: an older Admin's phone, or a code retired before reasons were kept. */
export type LinkOffWhy = "expired" | "turnedOff" | "replaced" | "albumDeleted" | "ended";

/** A request to join an album, made through an invite code and not yet
 * answered with the key (waiting) or answered no (declined). */
export type AskSummary = {
  code: string;
  /** The Admin's identity drive key (hex). */
  owner: string;
  /** From the Admin's phone; "" until it answered. Never from the link. */
  albumName: string;
  /** From the Admin's phone; "" until it answered. Never from the link. */
  ownerName: string;
  /** The album's name as the link gave it, unproven; shown only until the Admin's phone sends its own. Kept on this phone only. */
  linkAlbum?: string;
  /** When this device asked (ms epoch). */
  askedAt: number;
  /** "linkOff": the Admin's phone said this link no longer works. */
  status: "waiting" | "declined" | "linkOff";
  /** Set once the Admin accepted, while the album is not on this phone yet. "cannotOpen": this phone cannot open it, and trying again does not help. */
  accepted?: "gettingAlbum" | "cannotOpen";
  /** Set only with status "linkOff": which way the link stopped. */
  why?: LinkOffWhy;
  /** The end time of the link this ask was made with, when it named one. */
  linkEnd?: number;
  /** True once the person closed a dead request: the row is hidden and the record stays so the link is known to be off. */
  closed?: boolean;
  /** True when this ask was filed again after the Admin declined this phone's earlier ask through the same code, and that Admin still holds the album. Cleared with the record ("Not now", Cancel request). */
  declinedEarlier?: boolean;
  /** This phone's check code, shown while it waits. */
  checkCode?: string;
  /** Set while this phone has met the Admin's phone on a newer Justus this session: this phone must update. */
  whoMustUpdate?: "you";
  /** Set when the person chose to download this album once accepted. */
  keepAll?: KeepAllSetting;
};

/** Someone already in an album, as the Admin's phone named them in an invite. */
export type OfferPerson = { name: string; identity?: string };

/** The people in an album besides the Admin, when the invite was sent. */
export type OfferOthers = { count: number; people: OfferPerson[] };

/** An album invite a friend sent straight to this phone, not answered yet.
 * `code` is the album's invite code and `owner` the Admin's identity key. */
export type OfferSummary = {
  code: string;
  owner: string;
  albumName: string;
  ownerName: string;
  others?: OfferOthers;
  /** This phone tapped Join, and the Admin's phone has not let it in yet. Worked out for the page, never saved. */
  asked?: true;
};

/** This device's read view over the folder it is currently showing. */
export type SyncStatus = {
  /** The active folder this status describes. */
  folder: FolderSummary;
  /** This device's user name (persisted in `/device.json`). */
  name: string;
  /** This device's drive key (hex). Empty for readers. */
  driveKey: string;
  /** This device's drive discovery topic (hex). */
  discoveryKey: string;
  peers: number;
  photos: number;
  members: SyncMember[];
  /** A phone on a newer Justus refused to sync with this one. */
  updateNeeded: boolean;
  /** Names of phones on an older Justus that this one refused. */
  peersBehind: string[];
  /** The saved albums, friends, blocked people or devices were damaged at this start. `restored`: the last good copy is used, which can lack the newest change. `lost`: there was none. */
  savedDamage?: "restored" | "lost";
};

/** Pending "wants to join" request surfaced to a folder's creator. */
export type JoinRequest = {
  /** The requester's drive key (hex). */
  requesterKey: string;
  /** The requester's user name (read from its `/device.json`). */
  requesterName: string;
  /** The folder this request targets. */
  folderId: string;
  /** The folder's name, for the "<name> wants to join <folder>" copy. */
  folderName: string;
  /** Share key of the folder being requested. */
  shareKey: string;
  /** When the request was first seen (ms epoch). */
  requestedAt: number;
  /** Asked through this album's invite link, so it can be accepted as a Viewer. */
  viaInvite?: boolean;
  /** The asker's check code, the same one their phone shows. */
  checkCode?: string;
  /** The asker's identity key, the one saved friends are stored under. */
  requesterIdentity?: string;
  /** This phone asked through the link before and the Admin declined it; set only on a later ask. */
  declinedEarlier?: boolean;
  /** This phone was removed from the album and not let back in since: the name it had, when (ms since the epoch), and who removed it when that was not this phone (an earlier Admin). */
  removedEarlier?: { name: string; at: number; by?: string };
  /** Somebody who is in the album already asks again, and Sharing is off for them. */
  isSharingOff?: true;
  /** The album's link this ask came through, made by the Admin or an earlier one. Absent when the phone cannot tell. */
  link?: InviteLinkSummary;
};

/** What the row of a request said about the ask. Sent with a No, so it counts while the phone has not read the ask since it started. */
export type ShownAsk = Pick<JoinRequest, "requesterName" | "requestedAt" | "viaInvite" | "link">;

/** A No this phone's Admin sent in one of its albums in the last 7 days. Only the phone that tapped Decline keeps it; it is never sent to another phone. */
export type DeclinedAsk = {
  folderId: string;
  /** The declined request's key, as on its `JoinRequest`. */
  requesterKey: string;
  /** The name they asked with; may be "". */
  requesterName: string;
  /** When the No was sent (ms since the epoch). */
  declinedAt: number;
  /** The end of the link they said they asked with. Absent when they gave none. */
  linkEnd?: number;
};

/** Why a person or photo was reported to the album Admin. `flag` is the code term. */
export type FlagReason = "sexual" | "violence" | "harassment" | "spam" | "other";

/** A report waiting for the album Admin. `from` is the reporter's drive; names come from the Admin's member list. */
export type Flag = {
  id: string;
  from: { driveKey: string; name: string };
  about: { driveKey: string; name: string; photoId?: string };
  reason: FlagReason;
  note?: string;
  at: number;
};

export type PhotoChangedCause =
  | "add"
  | "flags"
  | "remove"
  | "enroll"
  | "request"
  | "presence"
  | "ask"
  | "offer"
  | "version"
  | "holders"
  | "role"
  | "deleted"
  | "dropped"
  | "blocks"
  | "pictures"
  | "original"
  | "friend"
  | "computers";

/** A role this phone can be moved between by the Admin. The Admin's own role never changes. */
export type ChangedRole = "member" | "reader";

/** For cause "role": the Admin changed this phone's role in an album while it was running. */
export type RoleChange = {
  from: ChangedRole | "creator";
  to: ChangedRole | "creator";
  /** The album's name on this phone. */
  albumName: string;
  /** The Admin's name from their phone; unset when it is not known. */
  adminName?: string;
};

/** A photo this phone listed before that someone else has deleted since. */
export type DeletedPhoto = {
  /** The photo's file name, as listed. */
  name: string;
  /** Who added it, as listed. */
  adderName: string;
  /** This phone added it. */
  mine: boolean;
  /** Who deleted it, when the album's drives prove it: the Admin for a photo in the Admin's /removed.json, the adder for one gone from their own drive. Unset when the name is not known. */
  deletedBy?: string;
  /** This phone had the full copy: it added it, or its own holding record listed it. Unset when this phone's record was not read yet. */
  held?: boolean;
  /** Set only with held false: this phone showed the photo's preview (its thumbnail was loaded here). */
  preview?: true;
  /** It was a video. Unset for a photo. */
  video?: true;
};

/** For cause "deleted": one album's photos deleted by someone else since this phone last listed it. */
export type DeletedPhotos = { albumName: string; photos: DeletedPhoto[] };

/** For cause "dropped": phones that no longer hold a photo this phone deleted. */
export type DroppedPhoto = { people: PhotoMember[] };

/** Backend → web push payload for the `photos.speed` dispatch: how fast one album's photos and videos arrive on this phone. Sent at most once a second while bytes arrive, and once more when they stop. */
export type DownloadSpeed = {
  folderId: string;
  /** While bytes arrive: over the last few seconds. When done: over the whole run. Time without a file on its way does not count. */
  bytesPerSecond: number;
  isDone: boolean;
};

/**
 * Backend → web push payload for the `photos.progress` dispatch: how far the file is that comes now of an album this
 * phone keeps in full. Sent at most once a second per album, and only while bytes of it come: a silence means that
 * nothing comes.
 */
export type DownloadProgress = {
  folderId: string;
  /** The photo or video that comes now. */
  photoId: string;
  /** How much of it is on this phone, what came in an earlier run included. Never less than the push before said. */
  bytesHere: number;
  /** All of it. */
  bytes: number;
  /** The photos and videos after it, in order: the first few. */
  next: string[];
};

/** Backend → web push payload for the `photos.changed` dispatch. */
export type PhotoChanged = {
  cause: PhotoChangedCause;
  /** The folder this change concerns; `undefined` while not multi-folder
   * aware (older peers). The web layer keys animation/refresh off it. */
  folderId?: string;
  memberKey?: string;
  /** For cause "ask": the invite code asked through, and the Admin's answer. */
  code?: string;
  /** "linkOff": the Admin turned this link off before answering. */
  answer?: "accepted" | "declined" | "linkOff";
  /** For answer "linkOff": which way the link stopped, when known. */
  why?: LinkOffWhy;
  /** For cause "role": what changed. */
  role?: RoleChange;
  /** For cause "deleted": what was deleted. */
  deleted?: DeletedPhotos;
  /** For cause "dropped": who dropped the photo. */
  dropped?: DroppedPhoto;
  /** For cause "original": which one, and where it stands now. */
  original?: OriginalChange;
};

/** This phone's profile picture, and those of friends and people in its albums, as loopback URLs. */
export type ProfilePictures = {
  own?: string;
  /** `keys`: the person's member keys, one per album. */
  people: { identity: string; keys: string[]; picture: string }[];
};
