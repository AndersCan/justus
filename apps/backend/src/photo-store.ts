import { goneSince, vanishedDrives, type Listing } from "./photos/deleted";
import {
  compareGalleryOrder,
  deriveGallery,
  type DerivedPhoto,
  type DriveScan,
} from "./gallery-order";
import {
  DRIVE_PATH_PHOTOS,
  DRIVE_PATH_REMOVED,
  DRIVE_PATH_THUMBS,
  SCAN_TIMEOUT_MS,
  asItIsHere,
  addPhoto,
  galleryDrives,
  listGallery,
  listPhotosInTime,
  type Gallery,
  type GallerySource,
} from "./photos/gallery";
import {
  HOLDING_PATH,
  addFormer,
  copyHeld,
  unmarkFull,
  dropFormer,
  markFormerLeft,
  COPY_DELETED_HOLD_MS,
  ensureHoldingMarker,
  holdersFor,
  markHeld,
  unmarkHeld,
  markPreviewed,
  markDeleted,
  readDeleted,
  withOwnDeletes,
  readFormer,
  readHeld,
  stillToDrop,
  type FormerPerson,
  type HeldReport,
} from "./photos/holders";
import { fetchThumbs, thumbsToFetch, type ThumbToFetch } from "./photos/thumbs";
import { filesToKeep, type FileToKeep, keepFiles, type KeepStop } from "./keep-all/keep-files";
import { createListAgain } from "./keep-all/list-again";
import { readKeepAll } from "./keep-all/read-keep-all";
import {
  type AlbumKind,
  RENDITION_EXT,
  isSha256Hex,
  readTakenAt,
  TAKEN_AT_RE,
  type DeletedPhotoKept,
  type SavedPhotos,
} from "@justus/core";
import {
  type CopyOutArgs,
  type SavedOut,
  type SaveOutArgs,
  SHARED_IN_DIR,
  SHARED_OUT_DIR,
  type CopyToArgs,
  type Flag,
  type FlagReason,
} from "@justus/core";
import {
  FLAGS_PATH,
  dismissFlag as dismissReport,
  listFlags as listReports,
  reportFlag,
  type FlagDrivePort,
  type FlagRead,
  type FlagsPorts,
} from "./flags/flags";
import { createLazyMedia } from "./lazy-media";
import { whyNotFetchVideo } from "./video/fetch-room";
import { createVideoMedia } from "./video/video-media";
import { pumpStream, type PumpWriter } from "./pump";
import { nextDriveChange } from "./drive-change.ts";
import { runClearUnread } from "./photos/clear-unread.ts";
import { copiesOf } from "./photos/member-copies.ts";
import type { Files, Paths } from "./ports/files";
import type { PeerEvent, PeerNetwork } from "./ports/peer-network";
import type { PictureStore } from "./profile-pictures/picture-store";
import type { ProfilePictures } from "@justus/core";
import { createPictureCalls } from "./profile-pictures/picture-calls";
import { createPictureSharing } from "./profile-pictures/sharing";
import { checkedPictures } from "./profile-pictures/checked-pictures";
import { relationOf } from "./profile-pictures/relation";
import { guessMime } from "./mime";
import { type EitherResult, PhotoError } from "./photo-error.ts";
import type {
  LoadMemberDriveOptions,
  RecordAnswerOptions,
  SeatForOptions,
} from "./members/answer-request.ts";
import type { MarkRemovalOptions, NoteFormerOptions } from "./members/take-off-lists.ts";
import {
  removeMember as removeFromAlbum,
  type RemoveMemberPorts,
} from "./members/remove-member.ts";
import {
  finishAccept,
  type OwnPlace,
  type RespondPorts,
  respond as respondToRequest,
} from "./members/respond.ts";
import { onePhonePerPerson } from "./members/one-phone-per-person.ts";
import { wasRemoved } from "./members/was-removed.ts";
import { parseSpoolName, spoolNameFor } from "./spool-name";
import type { LoopbackServer } from "@ekrooh/bare/runtime";
import { CoreError, ErrorCode, err, ok } from "@ekrooh/bare/core";
import { Either } from "@mantaq/utils";
import { membershipMachine, type MembershipPort } from "./membership/membership-machine";
import {
  albumLifecycleMachine,
  lifecycleStart,
  type AlbumLifecyclePort,
  type Keep,
} from "./albums/album-lifecycle-machine";
import {
  adminDroppedYou,
  adminListsYou,
  clearLeftNote,
  DRIVE_PATH_DELETED,
  DRIVE_PATH_LEFT,
  clearDeletedAlbum,
  deleteOwnPhotos,
  parseDeleteNote,
  readDeleteNote,
  listedWithin,
  type LeftNoteRead,
  readLeftNote,
  writeDeleteNote,
  writeLeftNote,
  PASS_ON_DELETE_MS,
} from "./albums/lifecycle";
import { parseToDrop, type ToDrop, withoutDropped } from "./albums/to-drop";
import {
  formerClaimsOwed,
  type FormerKeyNotes,
  formerKeyNotesFor,
  hearFormerKeyNote,
  readFormerKeyNotes,
  withFormerKeyNote,
} from "./albums/former-key-notes";
import { decideServing, isAbout, isOut, mayBeInAlbum, peopleServed } from "./albums/serve-rule";
import { createServing, type ServingAlbum } from "./albums/serving";
import {
  holdersOf,
  leftDrivesOf,
  MAX_LEFT_DRIVES,
  joiningAlbumOf,
  parseHolders,
  hasPlace,
  holdersReplaced,
  parsePeople,
  peopleListed,
  NO_LISTS,
  readNewestLists,
  readServingLists,
  type SavedHolders,
  type ServingAlbumOptions,
  type ServingLists,
  listsNewsOf,
  servingAlbumOf,
  standingsIn,
} from "./albums/serving-album";
import {
  parseStandings,
  type Standings,
  tellLists,
  type TellOptions,
  tellPerson,
  withoutCounters,
} from "./albums/album-standings";
import { gonePeopleOnDisk } from "./albums/gone-people";
import {
  claimOwed,
  isByAdminBefore,
  type NoteAlbum,
  leaveSeenIn,
  notesFor,
  notesToWrite,
  putNote,
  readSavedNotes,
  nextClaim,
  receiveNote,
  type SavedNotes,
  wireTextOf,
} from "./albums/keep-notes";
import {
  makeNote,
  type MembershipClaim,
  type MembershipNote,
  parseNote,
  readNote,
} from "./albums/membership-note";
import {
  addRemovedPerson,
  dropRemovedPerson,
  noteOutCounter,
  readRemovedPeople,
  readPeople,
} from "./albums/removed-people";
import { readNoteText } from "./albums/note-text";
import { createUnreadNotes, type NotePlace } from "./albums/unread-notes";
import { PEER_PROTOCOL } from "./versions";
import { STATE_VERSION, stateVersionOf } from "./versions";
import {
  keepsPutAwayEntry,
  putAwayEntry,
  type PutAwayAsks,
  pruneWaitingPutAway,
  readAddAsk,
  readPutAwayAsks,
  removeAddAsk,
  writeAddAsk,
  writePutAwayAsks,
} from "./membership/add-ask";
import { checkCode } from "./membership/check-code";
import {
  createHelperMessages,
  isHelperMessage,
  type WaitingAsk,
} from "./membership/helper-messages";
import {
  type AlbumHere,
  type HeldVersions,
  helpingFromJson,
  helpingToJson,
  NOT_HELPING,
} from "./membership/helping";
import { choiceFromJson, choiceToJson, NO_HELPER } from "./membership/helper";
import { type AlbumToHelp, createNamedHelper } from "./membership/named-helper";
import { NO_NOTICE, noticeFromJson, noticeToJson } from "./membership/no-helper-notice";
import { type AskText, isOlderLetter, type LetterText } from "./membership/letters";
import { mergeOutboxes, relayedOutbox } from "./membership/relayed-asks";
import { inviteTopic } from "./membership/invite";
import { withoutFutureTimes } from "./membership/future-times";
import { ADMIN_COLOR, fillColors, parseColor, pickColor, takenColors } from "./membership/colors";
import { makeMemberViewer, makeViewerMember, removeViewer, seatViewer } from "./membership/viewers";
import {
  DRIVE_PATH_MEMBERS,
  DRIVE_PATH_VIEWERS,
  DRIVE_PATH_FOLDER,
  DRIVE_PATH_REQUESTS,
  readViewers,
  openAlbum,
  declinesShown,
  pendingJoinRequests,
  isRefusedReturn,
  linkTurnsAway,
  applyAskMemory,
  readJoinRequests,
  readNewestOutbox,
  readOutbox,
  rememberedIdentities,
  type AskMemory,
  writeJoinRequest,
  type FoundJoinRequest,
  openWithTopic,
  MAX_PEER_JSON_BYTES,
  MAX_REMOVED_BYTES,
  readRecord,
  readRegistry,
  acceptJoinRequest,
  type JoinPorts,
} from "./membership/join";
import type {
  AddedOriginal,
  AddOriginalArgs,
  ClearProgress,
  OriginalFacts,
  OriginalState,
  PhotoHolders,
  ClearRequest,
  ClearResult,
  LastCopiesShown,
  LeaveResult,
  HolderMark,
  ShownFormat,
  StorageReport,
} from "@justus/core";
import type { Drive, DriveStore, IdentityProof, OpenResult } from "./ports/drive-store";
import type { DriveEntry } from "./ports/drive-store";
import { isTimeout } from "./ports/drive-timeout";
import {
  DEFAULT_ASK_ALBUM,
  DEFAULT_ASK_OWNER,
  isEnrolled,
  isFriendMessageShape,
  isHexKey,
  isNoteText,
  isTextJSON,
  parseFriendMessage,
  type FriendMessage,
  type EarlierFile,
  UNKNOWN_DEVICE,
  parseDeviceName,
  parseEarlier,
  parseRemoved,
  DECLINE_SHOWN_MS,
  parseDeclines,
  parseRemovals,
  parseRequestsFile,
  invitesAsked,
  verifiedDeviceIdentity,
  identityMessage,
  parseHandoverPackage,
  MAX_ADMIN_CHAIN,
  type HandoverPackage,
  type HandoverProof,
  peerName,
  parseOthers,
  CLOCK_SLACK_MS,
  DRIVE_FIELD_BOX,
  DRIVE_FIELD_XWING,
  MAX_HELPED_ALBUMS,
  type Answer,
  boxKeyOf,
  sealedAskBytes,
  parseSealedAsk,
  validLinkEnd,
  validLinkProtocol,
  isLinkOffWhy,
  type AlbumKey,
  type GivenAlbum,
  type NamedPerson,
  type EarlierEntry,
  parseAlbumKeys,
  type LinkTime,
  type RegistryFile,
  type ViewersFile,
  type RemovedFile,
  type Decline,
  type Removal,
  albumKeysDamaged,
  parseFolderKeyId,
  parseFolderKeyring,
  parseFolderName,
  xwingKeyOf,
  parseRegistry,
  type Signed,
} from "./membership/records";
import { followAdmin, hasHandedOn, parseChains, parseSavedHandover } from "./albums/handover";
import {
  clearSharedOut,
  copyEntryOut,
  copyOwnPhotoOut,
  openShareFolder,
  type PhotoCopiedOut,
  refusedCopy,
} from "./photos/copy-out.ts";
import { saveShare } from "./photos/save-out.ts";
import { createShareBatches, type ShareRun } from "./photos/share-batches.ts";
import { createShareListing } from "./photos/share-listing.ts";
import { copyOwnPhoto, type CopyStop, type OwnPhotoCopy } from "./photos/copy-own-photo.ts";
import { dropDeleted } from "./photos/drop";
import { freeBytesIn, SPARE_BYTES } from "./albums/move-space";
import { type AddOriginalResult, isStagedOriginal } from "./originals/add-original";
import { isAlbumKind, parseAlbumKind } from "./originals/album-kind";
import { bringAlong, bringBack, type LeftOutPhoto, parseLeftOut } from "./originals/bring-along";
import { createReturnRuns } from "./originals/return-runs";
import { appVersion } from "./app-version";
import type { HostConvert } from "./originals/convert-port";
import { createFormats } from "./originals/formats";
import { deleteOldLists, deleteOldMade } from "./originals/old-made-files";
import { createRealClock } from "./originals/real-clock";
import { createSaidYes } from "./originals/said-yes";
import { checkPictureFile, PICTURE_LIMITS } from "./photos/others-picture.ts";
import { ownNotes, withdrawOwnNote, writeOwnNote } from "./originals/album-notes";
import { hashFile } from "./originals/hash-file";
import { parseHoldMessage } from "./originals/hold-messages";
import { createHolding, type HoldingAlbum } from "./originals/holding";
import { markOf } from "./originals/marks";
import type { OriginalRef } from "./originals/open-original";
import { copyOriginalOut, type OriginalOut } from "./originals/original-out";
import {
  type AlbumOriginal,
  type ConnectedHolder,
  createOriginals,
  refOf,
} from "./originals/originals";
import { readStorage, type StoredAlbum } from "./originals/storage-report";
import { filesHere, sizeOfFolder } from "./originals/stored-files";
import { showPhotos } from "./originals/shown-originals";
import { lockedDrive } from "./albums/locked-drive";
import { unfinishedMoves } from "./albums/unfinished-moves";
import type { VideoRequest } from "./video/add-video-files";
import { createUnfinishedAdds } from "./video/unfinished-adds";
import { addVideoFiles, deleteVideoFiles } from "./video/add-video-files";
import { createVideoJobs, type VideoJobs } from "./video/video-jobs";
import {
  findEarlyRefusal,
  findStop,
  takeTurn,
  type VideoClaim,
  type VideoTarget,
} from "./video/add-video";
import type { CancelSwitch } from "./video/cancel-switch";
import { refuse, toCoreError, type VideoRefusal } from "./video/video-refusal";
import { createKeptJsonFile, type SavedDamage } from "./kept-json-file";
import {
  createFriendLinkMessages,
  type FriendLinkMessages,
  isFriendLinkMessage,
} from "./friends/friend-link-messages";
import {
  type ComputerCodes,
  createComputerCodes,
  isComputerCodeMessage,
} from "./devices/computer-code";
import { createDeletedPhotos } from "./deleted-photos/deleted-photos";
import { countOn } from "./deleted-photos/end-date";
import {
  keptPhotosFromJson,
  keptPhotosToJson,
  NO_KEPT_PHOTOS,
} from "./deleted-photos/deleted-list";
import { createStartOver } from "./start-over/start-over";
import type { SavedAlbum, SavedAlbums } from "./command-line/saved-albums";
import { createComputerAlbums, isComputerAlbumMessage } from "./devices/computer-albums";
import { createDeviceMessages } from "./devices/device-messages";
import { createNewsTeller, type News } from "./devices/news-teller";
import { givenAlbumsFromJson, givenAlbumsToJson, NO_GIVEN_ALBUMS } from "./devices/given-albums";
import { meetingsFromJson, meetingsToJson, NO_MEETINGS } from "./devices/meetings";
import {
  computersOf,
  devicesFromJson,
  devicesToJson,
  isOnList,
  lastWordOf,
  NO_DEVICES,
  relationTo,
  type Whose,
} from "./devices/known-devices";
import {
  type AlbumPlaceMessage,
  createAlbumPlaces,
  type PlaceOfPhone,
  type WantedPlace,
} from "./new-phone/album-places";
import { type AdminWord, readAdminDrive, writeAdminDrive } from "./new-phone/admin-drive";
import { copyAdminLists, takeMissed } from "./new-phone/admin-lists";
import {
  adminsBefore,
  afterNo,
  type KnownBefore,
  knownBefore,
  nextWord,
  putBack,
  readTakeovers,
  readWords,
  refusedWord,
  type Takeover,
  withOutBefore,
  withWord,
} from "./new-phone/admin-takeover";
import { createComputersMove } from "./new-phone/computers-move";
import { createNewPhoneMessages } from "./new-phone/new-phone-messages";
import {
  type NewPhone,
  newPhonesFromJson,
  newPhonesToJson,
  NO_NEW_PHONES,
} from "./new-phone/namings";
import {
  type NewPhoneCodes,
  createNewPhoneCodes,
  isNewPhoneCodeMessage,
} from "./new-phone/new-phone-code";
import { earlierDrivesOf, noteOfPerson } from "./new-phone/person-notes";
import { whenHeardOf } from "./heard-drive";
import { type AlbumLists, copiesOnLists, drivesWithPhotos } from "./photos/copies-on-lists";
import { friendLinksFromJson, friendLinksToJson, NO_FRIEND_LINKS } from "./friends/friend-links";
import {
  type CheckedPhoto,
  createHeldCheck,
  type HeldCheck,
  heldRetryDelay,
} from "./photos/held-check";
import {
  clearMovedPhotos,
  copyOwnEntries,
  holdsAllPhotos,
  idOfPath,
  moveAlbum,
} from "./albums/move";
import { carryOverChanges, catchUpChanges } from "./albums/move-changes";
import {
  checkAsk,
  fileInviteAsk,
  DRIVE_PATH_LINKS,
  linkOffId,
  linksOffFile,
  linksOffIn,
  newInviteAsk,
  offerAlbumTo,
  offerToTake,
  tellIdentity,
  withdrawInvite,
  type InvitePorts,
} from "./membership/invites";
import {
  answersOwed,
  deletedAlbumAnswers,
  receivedOwed,
  handedOverFirst,
  arrivingAnswer,
  settledBy,
  type SettledAsk,
  type AskedCode,
  deliverOwed,
  forgetSent,
  proveIdentity,
  keysSealedFor,
  withoutYesFor,
} from "./membership/answers";
import {
  addWaiting,
  noneWaiting,
  overWaitingLimit,
  takeWaiting,
  type WaitingMessages,
} from "./membership/before-proof.ts";
import { holderOfPhoneCode } from "./membership/phone-code";
import {
  albumNameUpdate,
  albumSummary,
  createAlbumDrive,
  removeAlbumMember,
  rotateAlbum,
} from "./albums/albums";
import {
  deleteKeyEntry,
  hasKeyEntry,
  type KeyringFilesSnapshot,
  keyringNamespace,
  listKeyringFiles,
  readKeyEntry,
  rotateKeyring,
  wholeKeyring,
  writeFolderKeyring,
  writeKeyEntry,
} from "./albums/keyring";
import { COPY_STALL_MS } from "./drive-copy";
import { endWhenUnwanted, openPhoto } from "./photos/spool-photo";
import { clearOldAlbumOffIdentity, entriesIn } from "./rotate-album";
import {
  type NamedMember,
  createPresence,
  learnDevices,
  memberPresence,
  lastSeenFromJson,
  peerConnected,
  peerDisconnected,
  type DeviceSource,
} from "./presence/presence";
import { maySwitch } from "./membership/may-switch";
import { oneAtATime } from "./membership/one-at-a-time";
import { listedPeople, nextWhoJoined, type JoinedPerson } from "./membership/who-joined";
import { createP2pLog, errText, short, type P2pLogSink } from "./p2p-log";
import {
  dropOwed,
  type DeclinedOffer,
  holdDeclined,
  holdDeclinedFriend,
  holdOffer,
  keepInvitedRoles,
  offerOthers,
  holdOwed,
  holdUnsure,
  withoutUnsure,
  isBeingDeleted,
  isCopyOnly,
  liveOwed,
  answerToOffer,
  OFFER_REACH_MS,
  OFFER_RESEND_MS,
  SECOND_OFFER_MS,
  withoutDeclinedFriend,
  type OwedOffers,
  type UnsureOffer,
} from "./membership/offers";

/**
 * Dependency-injection seam. `photo-store.ts` used to import the full p2p
 * stack (`bare-fs` / `bare-path` / `bare-crypto` and the drive storage)
 * at module top, which pulls in native addons and makes the module impossible
 * to load under Node/vitest (no Bare runtime). Those symbols are now injected
 * through {@link PhotoStoreDeps}, so the module loads without Bare and the
 * drives/swarm can be substituted with in-memory fakes in tests.
 * Production (`main.core.ts`) passes the real `bare-*` implementations; the
 * only behavior that changes is *where* the constructors are chosen.
 */
import type {
  AskSummary,
  OfferOthers,
  OfferSummary,
  ChangedRole,
  AdminChange,
  FolderNotice,
  DeletedAlbum,
  AlbumHelper,
  FolderSummary,
  KeepAllChange,
  KeepAllChoice,
  KeepAllSetting,
  KeepAllPause,
  NetworkStatus,
  DeclinedAsk,
  JoinRequest,
  Photo,
  PhotoChanged,
  PhotoChangedCause,
  PhotoMember,
  Role,
  SyncMember,
  SyncStatus,
} from "@justus/core";

/** Kept here too, so callers that import it from the store keep working. */
export { PhotoError };

/** The `others` field of an invite, left out when there is none. */
function withOthers(others: OfferOthers | undefined): { others?: OfferOthers } {
  return others ? { others } : {};
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Persisted device state — now MULTI-folder. `name` is the settable user
 * name (surfaced via `status().name` and persisted to each drive's
 * `/device.json`). `folders` is the list of every folder this device belongs
 * to (creator, member or reader). `activeFolderId` points at the single
 * folder the gallery operates on; exactly one folder is active.
 */
type PersistedState = {
  name: string;
  folders: FolderRecord[];
  activeFolderId: string | null;
  asks: AskRecord[];
  /** Invites friends sent to this phone, not answered yet. */
  offers: OfferSummary[];
  /** Invites this phone declined, until the Admin's phone confirms it heard. */
  declinedOffers: DeclinedOffer[];
  /** Albums that left this phone's list, kept for what still has to be done or shown. */
  gone: GoneRecord[];
  /** Set once an old album is found on the identity drive; unset after its older versions are
   * cleared, so a clear that stopped partway is finished next boot. */
  identityClearPending?: true;
  /** Saved before the identity drive is moved or cleared; dropped only once that succeeded, blobs included. */
  identityClearOwed?: true;
  /** Set once `settleIdentity` has seen the identity drive come out clean. */
  identityChecked?: true;
};

/** An album removed from this phone. `deletedForEveryone`: this phone is the
 * Admin's and keeps only the delete note, to offer it to members who were away.
 * `deletedByAdmin`: the Admin deleted it; the notice shows until dismissed.
 * `deletedByAdmin` with `passOn` also keeps the Admin's delete note to pass on to members who were away.
 * `waitingForAdminToSeeYouLeft`: a Member or Viewer left; this phone's own drive in the
 * album (`selfNs`) keeps saying so until the Admin's list (`listedIn`) drops it. It keeps the Admin (`admin`) to tell if the Admin deletes the album first.
 * `waitingForAdminToHearYouDeleted`: this phone deleted its copy (it was removed, or the Admin deleted the album); it
 * tells the Admin (`admin`) until that phone answers, at most `COPY_DELETED_HOLD_MS`. */
type GoneRecord = {
  id: string;
  name: string;
  shareKey: string;
  kind:
    | "deletedForEveryone"
    | "deletedByAdmin"
    | "waitingForAdminToSeeYouLeft"
    | "waitingForAdminToHearYouDeleted";
  selfNs?: string;
  /** The Admin's identity, for `waitingForAdminToHearYouDeleted`. */
  admin?: string;
  /** Identities of the people in the album when it was put away, the Admin too: they still get its notes. Absent on a record from v0.6.0 until `fillGonePeople` has looked for them. */
  people?: string[];
  /**
   * The drives this phone had open in the album when it was put away, so that another album that names one of them
   * does not decide alone who gets it. Absent on a record from v0.6.0.
   */
  drives?: string[];
  /** Which Admin list the leaver was on; absent means `/members.json`. */
  listedIn?: "viewers";
  /** `waitingForAdminToSeeYouLeft`: the Admin's newest note about this phone's owner. An "out" says the leave was seen. */
  ownNote?: MembershipNote;
  /** The album's keys, newest first, so its drives reopen with them. */
  albumKeys?: AlbumKey[];
  /** Saved album keys that could not be read, kept as they were until a key is held. */
  damagedAlbumKeys?: unknown;
  adminName?: string;
  /** `deletedByAdmin`: this phone keeps the Admin's album drive with only the delete note and serves it until `at` + PASS_ON_DELETE_MS. */
  passOn?: true;
  /**
   * `deletedByAdmin` with `passOn`: the Admin's signed notes, which tell this phone and somebody it never met who
   * the other is, as in an album that is still there.
   */
  toMeet?: { notes: SavedNotes; standings: Standings };
  /** `deletedByAdmin`: the notice was dismissed; the record stays only to pass the note on. */
  dismissed?: true;
  /** `deletedForEveryone`: the deleted album's invite codes (live first, then turned-off ones). This phone keeps them announce-only and answers an ask through any of them that the link no longer works. */
  inviteCodes?: string[];
  /** `deletedForEveryone`: see `ToDrop`. */
  toDrop?: ToDrop;
  at: number;
};

/** A request to join through an invite code. `shareKey` is set only once the
 * Admin accepted and the join is not done yet; it never touches a drive. */
type AskRecord = Omit<AskSummary, "status" | "albumName" | "ownerName"> & {
  status: "waiting" | "declined" | "accepted" | "linkOff";
  /** The names the Admin's phone sent for this ask; never the link's. */
  names?: { album: string; owner: string };
  shareKey?: string;
  /** Where the lists are when the Admin who accepted had been handed the album: `shareKey` is the first Admin's. */
  adminDrive?: string;
  /** The keyring drive the Admin named when accepting an encrypted album: this phone reads its album keys there before it joins. */
  keyring?: string;
  /** The text of the "in" note the Admin sent with the accept. */
  note?: string;
  /** The text of the "in" note of the helper that brought the accept, checked: the album comes from it. */
  helperNote?: string;
  /** When the Admin wrote the letter that settled this ask, when a helper brought one. */
  answeredAt?: number;
  /** Joining this ask's album replaces the album with this local id: the
   * Admin moved it to new keys and this phone is following. */
  replaces?: string;
  /** The share key the album in `replaces` had when this phone heard of the move: while the album still has it, its drives are the ones the Admin left. */
  replacedKey?: string;
  /** End time of the link this ask was made through, sealed to the Admin with the ask. */
  linkEnd?: number;
  /** The peer protocol the link of this ask named: above this phone's, Justus here must be updated before the ask can arrive. */
  linkProtocol?: number;
  /** The album's name as the link gave it, cleaned. Kept on this phone only; never sent. */
  linkAlbum?: string;
  /** The Admin whose box key the filed ask was sealed to; absent means `owner`. */
  sealedFor?: string;
};

type Answers = Record<string, "accepted" | "declined">;

/** Someone the album moved away from who has not arrived on the new key yet. */
type MovingEntry = {
  role: "member" | "reader";
  name: string;
  key: string;
  color?: number;
  addedAt?: number;
};

function parseAddedAt(value: unknown): { addedAt?: number } {
  return typeof value === "number" && Number.isFinite(value) ? { addedAt: value } : {};
}

function numbersIn(saved: Readonly<Record<string, unknown>>): Record<string, number> {
  const numbers = Object.entries(saved).flatMap(([key, value]) => {
    return typeof value === "number" ? [[key, value] as const] : [];
  });
  return Object.fromEntries(numbers);
}

/** How long a person's computer keeps an album they left or deleted. */
/** The most deleted photos the page lists. */
const MAX_DELETED_SHOWN = 500;
/** A friend's invite starts with this, as the join sheet's untouched choice does (`keepChoiceIn` in `apps/web/src/views/join-sheet.ts`). */
const JOIN_KEEP_ALL: KeepAllSetting = { mobileData: false, skipsBigVideos: true };
const GIVEN_ALBUM_KEPT_MS = 30 * 24 * 60 * 60_000;
const END_ALBUMS_EVERY_MS = 6 * 60 * 60_000;
const PUT_ASIDE_AGAIN_MS = 10 * 60_000;
/** The album drive's list of earlier member drives (see `EarlierFile`). */
const DRIVE_PATH_EARLIER = "/earlier.json";
/** Follow-clear gives up after this long without the new drive settling; a restart retries it. */
const CLEAR_UNREAD_MAX_MS = 5 * 60_000;
/** Fallback wake-up of the follow-clear when the new drive writes nothing. */
const CLEAR_UNREAD_RETRY_MS = 15_000;
/** Pause before each retry of the follow-clear, so a burst of writes is one retry. */
const CLEAR_UNREAD_GAP_MS = 1_000;

/** How often the Admin's phone looks for a Viewer's ask after their drive changed, a second apart. */
const ADD_ASK_LOOKS = 5;
/** How many earlier keys of a moved album are kept for people still to follow. */
const MAX_PAST_KEYS = 10;
const MAX_LINK_TIMES = 50;
/** How many other people's drives a removed phone keeps at a fixed version. */
const MAX_KEPT_DRIVES = 200;
/** A link lasts at most 7 days; the slack covers clocks that differ. */
const MAX_LINK_MS = 7 * 24 * 60 * 60_000 + CLOCK_SLACK_MS;

/** Which album key a drive is opened with (see `albumKeyOf`). */
interface AlbumKeyPick {
  keyId?: string;
  earlier?: boolean;
}

/** Options for opening a drive with a key (see `openDriveWithTopic`). */
interface OpenWithTopicOptions {
  server?: boolean;
  albumKey?: Uint8Array;
}

/** Options for opening this device's own drive (see `openSelfDrive`). */
interface SelfDriveOptions {
  albumKey?: Uint8Array;
}

interface MemberDriveTarget {
  key: string;
  name?: string;
  albumKey: Uint8Array | undefined;
}

/** `pastKeyIds` value for a drive made before the album had keys: it opens with no album key. */
const PLAIN_KEY_ID = "plain";

/** Lists of a new phone in the Admin's place that are not here yet are looked for again after this. */
const ADMIN_AGAIN_MS = 15_000;

/**
 * One folder this device holds. `id` is a stable local id (across sessions);
 * `shareKey` is the creator drive's key (hex), `driveKey` is the drive THIS
 * device writes within this folder (`""` for pure readers).
 */
interface RemovePlacesOptions {
  /** Only this drive goes: another phone of theirs stays in the album. */
  isOnlyThisDrive?: true;
}

type FolderRecord = {
  id: string;
  name: string;
  role: Role;
  /** The first kind read from the Admin's drive stays. Missing when no version that knows kinds read it yet: then it counts as "copies". */
  kind?: AlbumKind;
  /** The album's keys, newest first (at most 10). Missing for a plain album. */
  albumKeys?: AlbumKey[];
  /** Saved album keys that could not be read, kept as they were until a key is held. */
  damagedAlbumKeys?: unknown;
  /** Not creator: the Admin's keyring drive this phone reads its album keys from. Missing for a plain album. */
  keyring?: string;
  /** Creator: the newest album key id each person's keyring entry was sealed with, by identity. An entry not named here, or named with an older id, is sealed again when that person is accepted. */
  keyEntries?: Record<string, string>;
  /** True while this device's writer enrollment awaits the creator's approval
   * (a requested join). The device can still read by share key regardless. */
  pending?: boolean;
  shareKey: string;
  driveKey: string;
  createdAt: number;
  /** Creator: the album's own invite code. Joiner: the code it asked through. */
  invite?: { code: string; owner?: string; links?: LinkTime[] };
  /** Creator only: the answer given to each identity that asked. */
  answers?: Answers;
  /** Creator only: when the newest ask behind each answer was made. A yes that ends closes the asks up to this one too. */
  declinedAsks?: Record<string, number>;
  /** Creator only: who this phone declined, by identity, for the declined lines; never handed over. */
  declines?: Record<string, Decline>;
  /** Creator only: people this album's Admins removed, by phone identity (see Removal). Cleared when they are let back in. */
  removals?: Record<string, Removal>;
  /** Creator only: people removed while this phone did not know who they are, by drive key. Moved to `removals` once it learns. */
  unknownRemovals?: Record<string, Removal>;
  /** Creator only: identities whose drive turned out to be somebody else's, until their "out" note is signed. */
  outOwed?: string[];
  /** Creator only: identities let in and then blocked, while this phone cannot tell whether they took up the yes. They get nothing of the album until it can, also after an unblock. */
  unsureYeses?: string[];
  /** Creator only, while deleting the album: see `ToDrop`. */
  toDrop?: ToDrop;
  /** Creator only: invite codes turned off. A joiner that asked through one
   * still gets its answer under that code. */
  retiredInvites?: string[];
  /** Not the Admin: codes this phone asked to come back through before the one in `invite`. The lists may name its drive for any of them. */
  askedCodes?: string[];
  /** Creator only: invite code -> why it was retired. Missing for codes retired before this was kept. */
  retiredWhy?: Record<string, "turnedOff" | "replaced">;
  /** Creator only: ids of reports (see flags/flags.ts) the Admin dismissed. */
  dismissedFlags?: string[];
  /** Creator: identity -> the old code for each friend invite open, and each ask with an answer tapped, when a Remove retired that code. Answering, Take back or Turn off links clears it. */
  heldAsks?: Record<string, string>;
  /** Creator only: identities with an open friend invite to this album. */
  invited?: string[];
  /** Creator only: friend invites nobody answered yet, by identity, with when they started waiting. */
  offerOwed?: OwedOffers;
  /** Creator only: the role each friend with an open or waiting invite gets on Join. Missing = Collaborator (invites from before this field). */
  invitedRoles?: Record<string, "reader" | "member">;
  /** Creator only: friends who declined an invite to this album, oldest first, until the Admin clears them or invites them again. */
  declinedFriends?: string[];
  /** Corestore namespace of this device's drive in the album. Defaults to
   * `member/<shareKey>`; an album joined through an ask keeps `ask/<code>`. */
  selfNs?: string;
  /** Keys of this device's own drives in earlier versions of the album (it followed moves), newest first. */
  formerSelf?: string[];
  /** Own photos of an Originals album that were not on this phone when it went on with a new drive, until they are back or picked again. */
  photosLeftOut?: LeftOutPhoto[];
  /** Old drives this phone still has to clear once the new album's `/earlier.json` shows it no longer reads them. */
  unreadDrives?: string[];
  /** Originals album: drives that left its lists, so that this phone still gives the photos on them after a restart. */
  leftDrives?: string[];
  /** Creator: when this album moved to a new key (the rerun guard). */
  rotatedAt?: number;
  /** Creator: the old member drives, kept as read-only photo sources. */
  earlier?: EarlierEntry[];
  /** Creator: the keys the album had before each move, newest first (at most 10). */
  pastKeys?: string[];
  /** The album key id each older drive of this album was opened with, by drive key: the Admin's past share drives, and a follower's drives from before the move. A drive named nowhere opens with the newest key. A drive made before the album had keys is named with `PLAIN_KEY_ID`. */
  pastKeyIds?: Record<string, string>;
  /** Creator: how many times the album moved because someone was removed. */
  moves?: number;
  /** Creator: people who have not yet followed the album to its new key, by
   * identity, with the role they get and the drive and name they had. */
  moving?: Record<string, MovingEntry>;
  /** Creator: people who stayed after a Remove whose phone's identity this phone did not know yet, by drive key. Each moves to `moving` once the identity is learned. */
  movingUnknown?: Record<string, MovingEntry>;
  /** Creator: keys removed whose move to new keys has not finished; a retry
   * of Remove runs the move again. */
  moveOwed?: string[];
  /** Removed phone: the version of each other person's drive it keeps. */
  keptUntil?: Record<string, number>;
  /** Not creator: an album from before the key move; read-only. */
  moved?: true;
  notice?: FolderNotice;
  /** Creator: names of people who left on their own, oldest first, until the Admin dismisses the line. */
  whoLeft?: string[];
  /** Viewer only: when this phone asked the Admin to let it add photos (ms epoch). */
  askedToAdd?: number;
  /** This phone fetches every photo and video of the album by itself. Never written to a drive. */
  keepAll?: KeepAllSetting;
  /** Viewer only: the `askedAt` of this phone's ask that the Admin put away for now, as read from the Admin's drive. Unset otherwise. */
  askPutAway?: number;
  /** Admin: the asks to add photos put away for now, Viewer key → that ask's `askedAt`. */
  putAwayAsks?: PutAwayAsks;
  /** Not creator: the latest `addedAt` this phone has dealt with; unset on albums from before this field, which start silently. */
  joinedUpTo?: number;
  /** Not creator: people the Admin let in after this phone, oldest first, until dismissed. */
  whoJoined?: JoinedPerson[];
  /** On a person's computer: whose album this is. The computer has no place of its own in it. */
  ofPerson?: string;
  /** On a new phone: whose place it took. It has a drive of its own in the album, and the notes there name that person. */
  asPerson?: string;
  /** On a person's computer: the album's id on their phone. */
  givenAs?: string;
  /** On a person's computer: the person's own drive in the album. */
  personDrive?: string;
  /** On a person's computer: each drive's newest version it has, or had, every photo of. The one to go back to when the album ends. */
  wholeVersions?: Record<string, number>;
  /** On a person's computer: the Admin's drive from before the album went on with new ones, until every photo is here again. */
  retiredDrive?: string;
  /** On a person's computer: when the album goes from it, as the person left or deleted it (ms epoch). */
  endsAt?: number;
  /** With `endsAt`: when this computer looked last at how long is left (ms epoch). */
  countedAt?: number;
  /** Absent: shown. `archived`: hidden on this phone, still synced. The other
   * two mark work that a restart must finish. */
  lifecycle?: "archived" | "leaving" | "deleting";
  /** Admin handing the album to `to`: who, and when it was confirmed. `written` once `/admin.json` is on the drive. */
  handover?: {
    to: { key: string; identity: string; name: string };
    at: number;
    written?: true;
    /** One proof per invite code, signed for `to.identity`. */
    chains: Record<string, HandoverProof[]>;
  };
  /** Collaborator the Admin sent a handover to: what the new Admin takes over once `/admin.json` names this phone. */
  takingOver?: { from: string; fromName: string; admin: HandoverPackage };
  /** New Admin: who handed the album over; they are told `handoverDone` until the next phone restart saves nothing more. */
  handedBy?: { identity: string; name: string };
  /** Album drive keys the Admin role passed along, starting with the share key. The last is the Admin's drive now. */
  adminChain?: string[];
  /** Drive keys of the Admins before this one, kept after the album moved to new drives, off the chain. */
  earlierAdmins?: string[];
  /** New Admin: the proof chain for each invite code the earlier Admin handed over. */
  handoverChains?: Record<string, HandoverProof[]>;
  /** The newest checked membership note about each person, by identity key. */
  notes?: SavedNotes;
  /** "Out" notes signed for the keys the album had before, for people removed on v0.6.0 or earlier while they were off. */
  formerKeyNotes?: FormerKeyNotes;
  /** Whose drives the listed ones are, as their signed device files proved. */
  holders?: SavedHolders;
  /** Where each person stands in the album; missing on an album saved by an earlier version. */
  standings?: Standings;
  /** What new phones say about the drive with the lists, since they took the Admin's place. Told on to everybody in the album. */
  adminWords?: readonly AdminWord[];
  /** The new phones this device followed as Admin, the oldest first, and what it knew before each: a no puts that back. */
  takeovers?: readonly Takeover<KnownBefore<FolderRecord>>[];
};

/** A notice that stops the album's background work (a `madeAdmin` notice only tells the new Admin). */
function freezesAlbum(record: { notice?: { kind: string } }): boolean {
  return record.notice !== undefined && record.notice.kind !== "madeAdmin";
}

/** The copies an add brings besides the display copy (see `AddExtras` in
 * `@justus/core`): paths the host staged, or a hash/date the Web layer read. */
export type AddOptions = {
  thumb?: string;
  original?: string;
  sha256?: string;
  takenAt?: string;
};

export type PhotoStoreDeps = {
  /** The largest video fetched from another phone; unset: the limit for adding one. */
  videoFetchBytes?: number;
  storageDir: string;
  cacheDir: string;
  /** Allowed roots for `add(path)` imports (issue #93/#97). The native picker
   * copies selections into `cacheDir`, so that is the default; production may
   * pass additional roots if the picker is configured to write elsewhere. A
   * path that does not resolve inside one of these roots is rejected before any
   * bytes are read. */
  importRoots?: string[];
  server: LoopbackServer;
  /** This device's display name (persisted; defaults generated). */
  deviceName: string;
  /** What this device calls itself as somebody's computer. */
  computerName?: string;
  /** On a computer: the person's Downloads folder. */
  downloadsDir?: string;
  /** It runs on a computer: it can be somebody's own, and show a code for that. */
  isComputer?: boolean;
  /** Push a backend → web `photos.changed` dispatch. */
  onChanged: (change: PhotoChanged) => void;
  /** Push a backend → web `photos.clearing` dispatch. */
  onClearing?: (progress: ClearProgress) => void;
  /**
   * A computer without mobile data (`network=unmetered`): the network counts as "not mobile data" until a page
   * says otherwise, and albums kept in full are fetched with no page open.
   */
  isUnmetered?: boolean;
  /** Dev only: a fresh install starts a "Sample photos" album, and every new
   * album gets sample photos. */
  seedOnEmpty: boolean;
  /** Filesystem access. Injected so the store loads under Node/vitest without
   * the Bare runtime; production passes `bare-fs`. */
  fs: Files;
  /** Path helpers. Injected; production passes `bare-path`. */
  path: Paths;
  /** Crypto helpers. Injected; production passes `bare-crypto`. */
  crypto: typeof import("bare-crypto");
  /** Where drives live (Corestore and Hyperdrive in production). */
  drives: DriveStore;
  /** True when `identity` is a saved friend. Only friends (and people already in an album together) can send this phone an invite. */
  isFriend?: (identity: string) => boolean;
  /** The saved friends, with the names this person gave them. */
  friends?: () => readonly NamedPerson[];
  /** How the saved friends were found damaged since the app started. */
  friendsDamage?: () => SavedDamage | undefined;
  /** Saves somebody who became a friend through a friend link. False when that failed. */
  addFriend?: (friend: { identity: string; name: string }) => Promise<boolean>;
  /** True when this phone has blocked `identity`: their photos are hidden and not fetched, and their join requests are declined. */
  isBlocked?: (identity: string) => boolean;
  /** How the list of blocked people was found damaged since the app started. */
  blocksDamage?: () => SavedDamage | undefined;
  /** Profile pictures on disk. Unset: sharing is off. */
  pictureStore?: PictureStore;
  /** How long `offerAlbum` waits for the friend's phone. Defaults to {@link OFFER_REACH_MS}. */
  offerReachMs?: number;
  /** Peers: topics, connections, and the identity, version and answer channels. */
  network: PeerNetwork;
  /** Max ms to wait for a remote drive to become ready before giving up on it
   * (e.g. when reading a peer's join-request outbox in `requests()`). Defaults
   * to 45_000. Test seams lower it so latency regressions surface quickly. */
  driveOpenTimeoutMs?: number;
  /** How long copies wait for the Admin's list on an album's new drives to name this phone. Defaults to {@link FOLLOW_TURN_MS}. */
  enrolmentWaitMs?: number;
  /** First wait before retrying a failed identity-drive settle; doubles up to 5 min. Defaults to 5_000. */
  identityRetryMs?: number;
  /** First wait before an owed move is tried again; doubles up to 30 minutes. */
  owedRetryMs?: number;
  /** Peer protocol this device announces. Tests and the dev hub (`protocol=`): plays a newer or older peer. */
  peerProtocol?: number;
  /** Makes a JPEG of a photo on the phone. Unset where nothing can, as on a computer. */
  convert?: HostConvert;
  /** Receives structured p2p boundary events (see `p2p-log.ts`). Defaults to a
   * console line per event; tests inject a sink to assert on them. */
  log?: P2pLogSink;
};

export type CopyToAlbums = Omit<CopyToArgs, "id">;
export type CopyOutShare = Omit<CopyOutArgs, "id">;

export interface PhotoStore {
  ready(): Promise<void>;
  /** The active album's photos, or with `all` every album's, newest first. */
  list(opts?: { all?: boolean }): Promise<Photo[]>;
  /** `folderId` targets an album; without it the active album. `path` is the
   * display copy when `opts.thumb` is given, else a file shared as it is. */
  add(
    path: string,
    name?: string,
    folderId?: string,
    opts?: AddOptions,
  ): Promise<EitherResult<Photo>>;
  /** Deletes a file the host staged for an add, when it lies under an import root. Anything else is left alone. */
  discardStaged(filePath: string): void;
  /** Adds a photo from in-band bytes (browser multi-file picker). */
  addBytes(name: string, bytes: Uint8Array, folderId?: string): Promise<EitherResult<Photo>>;
  /** Adds a picked photo to an Originals album, byte for byte, and deletes the staged files. */
  addOriginal(args: AddOriginalArgs): Promise<EitherResult<AddedOriginal>>;
  /** The formats this phone's page can draw; of any other this phone makes a JPEG for its own screen. */
  setShownFormats(formats: ShownFormat[]): Promise<EitherResult<{ ok: boolean }>>;
  /** What Justus keeps on this phone, album by album. */
  storage(): Promise<EitherResult<StorageReport>>;
  /** Takes originals off this phone that another phone in the album says it has; keeps the others. */
  clearSpace(request: ClearRequest): Promise<EitherResult<ClearResult>>;
  /** Adds a video the device already shrank. Refuses with a `PhotoError` code and leaves nothing behind; both files are deleted either way. */
  addVideo(request: VideoRequest): Promise<EitherResult<Photo>>;
  /** What `addVideo` would refuse with before it sees the bytes, or undefined. */
  findVideoRefusal(
    claim: VideoClaim,
    options: { folderId?: string; neededBytes: number },
  ): Promise<CoreError | undefined>;
  /** Names an add that starts before `addVideo` is called, such as an upload, so `cancelAddVideo` can stop it. */
  runVideoJob: VideoJobs["run"];
  /** Stops the add with this `jobId`, or removes its video when that landed just before. False when there was neither. */
  cancelAddVideo(jobId: string): Promise<boolean>;
  remove(id: string, folderId?: string): Promise<EitherResult<{ id: string }>>;
  /** Copies one of this phone's own photos to another album. `copied` is false when that album has it already. `cancelAddVideo` with its `jobId` stops it, also while it waits for another copy. */
  copyTo(id: string, albums: CopyToAlbums): Promise<EitherResult<{ copied: boolean }>>;
  /** Writes one of this phone's own photos to `<cacheDir>/shared-out/<batch>/` and answers with the file's name. */
  copyOut(id: string, share: CopyOutShare): Promise<EitherResult<{ name: string }>>;
  /** Stops the photo of this share that is on its way, refuses the later ones, and clears the share's files. */
  cancelCopyOut(batch: string): Promise<boolean>;
  /** On a computer: moves the files of a share to the Downloads folder, all of them or none. */
  saveOut(args: SaveOutArgs): Promise<EitherResult<SavedOut>>;
  /** `nameHint` is the album name from the invite, used until the Admin's
   * `/folder.json` replicates in. */
  join(key: string, nameHint?: string): Promise<EitherResult<SyncStatus>>;
  /** Adds the person whose phone shows `code`: a Viewer may add photos from now on, somebody this phone knows from another album gets an invite. Somebody removed from this one needs an invite link. */
  enroll(code: string): Promise<EitherResult<SyncStatus>>;
  status(): Promise<SyncStatus>;
  folders(): Promise<{
    folders: FolderSummary[];
    archived: FolderSummary[];
    deleted: DeletedAlbum[];
    activeFolderId: string;
    /** This phone's own name, "" before it has one. */
    userName: string;
    asks: AskSummary[];
    offers: OfferSummary[];
  }>;
  /** Asks the Admin behind an invite code to let this device in. The album's
   * key reaches this device only after the Admin accepts. */
  ask(args: {
    code: string;
    owner: string;
    linkEnd?: number;
    /** The peer protocol of the phone that made the link, when the link names one. */
    linkProtocol?: number;
    /** The album's name as the link gave it. Kept on this phone only. */
    linkAlbum?: string;
    /** What the person chose to download of the album once it is accepted. */
    keepAll?: KeepAllChoice;
  }): Promise<EitherResult<{ ask: AskSummary }>>;
  /** `kind` "originals": the album holds every photo as it was picked. Written once, at creation. */
  createFolder(
    name: string,
    options?: { kind?: "originals" },
  ): Promise<EitherResult<{ folder: FolderSummary }>>;
  setActive(folderId: string): Promise<EitherResult<SyncStatus>>;
  setName(name: string): Promise<EitherResult<{ name: string }>>;
  requests(): Promise<{ requests: JoinRequest[]; declined: DeclinedAsk[] }>;
  /** A block was added or removed on this phone: every shown album lists again. */
  blocksChanged(): void;
  /** The same person's other phones, as far as this phone knows: a block of one covers them all. */
  otherPhonesOf(identity: string): string[];
  /** A block is about to be lifted. Resolves once no yes from before it is left: they have to ask again. */
  blockEnding(options: { identity: string }): Promise<void>;
  /** This phone's profile picture, and those of friends and people in its albums. */
  pictures(): Promise<ProfilePictures>;
  /** Sets this phone's profile picture, a JPEG data URL; without one, removes it. */
  setPicture(picture?: string): Promise<EitherResult<Record<string, never>>>;
  /** A URL for a photo the phone's picker just staged, for the crop sheet. */
  readStaged(filePath: string): Promise<EitherResult<{ picture: string }>>;
  /** A friend was added, renamed or removed on this phone: profile pictures may be shared or dropped. */
  friendsChanged(change?: { removed?: string }): void;
  /** This phone's friend link and the ones it accepted, once the albums are open. */
  friendLinks(): Promise<FriendLinkMessages>;
  /** This person's own computers. */
  computers(): Promise<ComputerCodes>;
  /** How a new phone gets the albums of a lost one back. */
  newPhoneCodes(): Promise<NewPhoneCodes>;
  /** The albums on this device, and how much of each a person's computer has. */
  savedAlbums(): Promise<SavedAlbums>;
  /** On somebody's computer: the newest photos they deleted that it still keeps. */
  deletedPhotos(): Promise<{ photos: DeletedPhotoKept[] }>;
  /** Copies them to the Downloads folder. */
  saveDeleted(ids?: readonly string[]): Promise<EitherResult<SavedPhotos>>;
  /** Admin only: take a member out of the album (their copies stay on their
   * own devices, but the album stops syncing with them). */
  makeMember(folderId: string, memberKey: string): Promise<EitherResult<{ ok: boolean }>>;
  makeViewer(folderId: string, memberKey: string): Promise<EitherResult<{ ok: boolean }>>;
  removeMember(
    folderId: string,
    memberKey: string,
    options?: RemovePlacesOptions,
  ): Promise<EitherResult<{ ok: boolean }>>;
  /** Any member: a report about a person or photo, kept in this phone's own `/flags.json` for the Admin. */
  report(input: {
    folderId: string;
    about: { driveKey: string; photoId?: string };
    reason: FlagReason;
    note?: string;
  }): Promise<EitherResult<{ id: string }>>;
  /** Admin only: the open reports across member drives. */
  flags(args: { folderId: string }): Promise<EitherResult<{ flags: Flag[] }>>;
  /** Admin only: hides one report from the list from now on. */
  dismissFlag(args: { folderId: string; id: string }): Promise<EitherResult<{ ok: boolean }>>;
  respond(
    folderId: string,
    requesterKey: string,
    approve: boolean,
    /** "reader" accepts as a Viewer; "member" (the default) as a Collaborator. */
    role?: Role,
    /** The row a person tapped: refused when its identity is not the ask held for this key, or is missing while the ask has one. Every answer from the app passes it; only a caller inside the backend that chose the key itself leaves it out. */
    shown?: { askedBy: string | undefined },
  ): Promise<EitherResult<{ ok: boolean }>>;
  /** Admin only: every link sent for the album stops working at once. The album
   * gets a new invite code; answers already given are kept. */
  turnOffInvite(
    folderId: string,
  ): Promise<EitherResult<{ invite: { code: string; owner: string } }>>;
  /** Names the one device that takes asks and hands on answers while this phone is off, in every album this phone is Admin of and that device a Collaborator in; a computer of this person helps in all of them. `null` ends it. */
  setHelper(change: { identity: string | null }): Promise<EitherResult<{ ok: boolean }>>;
  /** Admin only: remembers when a link just made stops working; asks sent outside every link's time are turned away. */
  saveInviteLink(folderId: string, expiresAt: number): Promise<EitherResult<{ ok: boolean }>>;
  /** Admin only: the album's link that ends at `endsAt` stops working now. Asks made with it are turned away and their askers told "ended"; its waiting requests leave the list. Other links and people already in are untouched. Ending an ended link changes nothing. */
  endInviteLink(folderId: string, endsAt: number): Promise<EitherResult<{ ok: boolean }>>;
  /** Admin only: sends the album's invite straight to a friend's phone, by their key, and waits for the phone to confirm. `role` is what the friend becomes when they tap Join; defaults to Collaborator (`member`). */
  offerAlbum(
    folderId: string,
    identity: string,
    role?: "reader" | "member",
  ): Promise<EitherResult<{ ok: boolean; waiting?: boolean }>>;
  /** Admin only: takes back the invite sent to one friend. Their phone is told once; if it is off, a Join later is an ordinary ask the Admin answers. */
  takeBackOffer(folderId: string, identity: string): Promise<EitherResult<{ ok: boolean }>>;
  /** Friend: turns down a held friend invite. The row goes now and the Admin's phone is told; OFFER_GONE when no such invite is held. */
  declineOffer(code: string, owner: string): Promise<EitherResult<{ ok: boolean }>>;
  /** Admin: takes a friend off the album's declined list. ok when they are not on it. */
  clearDeclinedFriend(folderId: string, identity: string): Promise<EitherResult<{ ok: boolean }>>;
  /** Friend only: taps Join on a held invite. Files the ask and tells the Admin's phone, which accepts with no Accept step. */
  joinOffer(code: string, owner: string): Promise<EitherResult<{ ask: AskSummary }>>;
  /** Hides the album on this phone only; it keeps syncing. */
  archiveAlbum(folderId: string): Promise<EitherResult<{ ok: boolean }>>;
  /** Brings an archived album back. */
  restoreAlbum(folderId: string): Promise<EitherResult<{ ok: boolean }>>;
  /** Whether this phone fetches everything in the album by itself. Turned off, it keeps what it has. */
  setKeepAll(change: KeepAllChange): Promise<EitherResult<{ ok: boolean }>>;
  /** Whether this phone is on mobile data now. Until the first call no album is fetched in full. */
  setNetwork(status: NetworkStatus): Promise<EitherResult<{ ok: boolean }>>;
  /** The album (any state) whose folder, self, member or past-admin drive is this drive key; undefined when no album holds it. */
  albumOfDrive(driveKey: string): string | undefined;
  /** Admin only: removes the album and its photos from every phone. */
  deleteAlbum(folderId: string): Promise<EitherResult<{ ok: boolean }>>;
  /**
   * Member or Viewer: takes the album off this phone. A Member's own drive keeps telling the Admin until the Admin's list drops it.
   * `ok` is false when more photos of others may be on no other phone than the person was shown: nothing changed then. */
  leaveAlbum(folderId: string, shown?: LastCopiesShown): Promise<EitherResult<LeaveResult>>;
  /** Clears the line naming who handed the album to whom. */
  dismissAdminChanged(folderId: string): Promise<EitherResult<{ ok: boolean }>>;
  /** Clears the line naming who left an album (Admin). */
  dismissWhoLeft(folderId: string): Promise<EitherResult<{ ok: boolean }>>;
  /** A Viewer asks the Admin to let them add photos. Saved on the Viewer's drive for the Admin's phone to read. */
  askToAddPhotos(folderId: string): Promise<EitherResult<{ askedAt: number }>>;
  /** The Admin puts a Viewer's ask to add photos away for now. `askedAt` names the exact ask on the card. */
  putAskAway(
    folderId: string,
    memberKey: string,
    askedAt: number,
  ): Promise<EitherResult<{ ok: boolean }>>;
  dismissWhoJoined(folderId: string): Promise<EitherResult<{ ok: boolean }>>;
  /** Clears the "deleted by the Admin" notice of an album. */
  dismissAlbumNotice(folderId: string): Promise<EitherResult<{ ok: boolean }>>;
  /** Joiner: takes a declined ask off this phone; the link can be asked through again. */
  dismissDeclinedAsk(code: string): Promise<EitherResult<{ ok: boolean }>>;
  /** Joiner: takes back a request still waiting; the Admin stops seeing it. The link can be asked through again. */
  cancelAsk(code: string): Promise<EitherResult<{ ok: boolean }>>;
  /** Joiner: whether the link's owner turned this link off, read from the owner's phone within 5 s; false when unknown. */
  linkTurnedOff(code: string, owner: string): Promise<EitherResult<{ turnedOff: boolean }>>;
  /** JSON snapshot of live p2p state (connections, topics, drives, folders),
   * served at `/__state` so a field bug can be diagnosed without probes. */
  debugState(): Record<string, unknown>;
  /** The files of each keyring drive this phone is Admin of: who each entry is for, its size, and whether it reads as a plain key list (it must not). Served at `/__keyring`. */
  keyringFiles(): Promise<KeyringFilesSnapshot>;
  /** This phone's identity key (hex), the one other phones save it under as a friend; undefined until `ready()` has opened the identity drive. */
  identity(): string | undefined;
  close(): Promise<void>;
}

const DRIVE_PATH_DEVICE = "/device.json";
/** Album name shown until the Admin's `/folder.json` replicates in. */
const JOINED_PLACEHOLDER_NAME = "Joined folder";
const STATE_FILE = "justus.json";

/** Where files for an Originals album are staged, as a resolved path. */
export function originalsFolder(path: Pick<Paths, "join" | "resolve">, cacheDir: string): string {
  return path.resolve(path.join(cacheDir, "imports", "originals"));
}

type OriginalRefusal = Extract<AddOriginalResult, { kind: "refused" }>["why"];

function refusedOriginal(why: OriginalRefusal): EitherResult<never> {
  switch (why) {
    case "wrongFolder":
      return err(
        PhotoError.FORBIDDEN,
        "The file is not one that was picked for an Originals album",
      );
    case "notAPhoto":
      return err(PhotoError.ORIGINAL_NOT_A_PHOTO, "The file is not a photo Justus can keep");
    case "tooLarge":
      return err(PhotoError.ORIGINAL_TOO_LARGE, "The photo is too large");
    case "noSpace":
      return err(PhotoError.ORIGINAL_NO_SPACE, "The phone has no room for the photo");
    case "writeFailed":
      return err(PhotoError.ORIGINAL_FAILED, "The photo could not be read or stored");
  }
}

function newId(c: typeof import("bare-crypto")): string {
  return `${Date.now().toString(36)}-${c.randomBytes(4).toString("hex")}`;
}

function hex(buffer: Buffer): string {
  return buffer.toString("hex");
}

/** The swarm topic of a drive. */
function topicOf(drive: Drive): Buffer {
  return Buffer.from(drive.discoveryKey, "hex");
}

/** Decodes standard base64 to bytes. Purpose-built rather than
 * `Buffer.from(s, "base64")` because the bare runtime (ekrooh 0.4.0) rejects
 * otherwise-valid base64 with `Invalid input` at that call site. Portable and
 * dependency-free, so the seed JPEGs boot on every runtime. */
function base64ToBytes(input: string): Uint8Array {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const lookup = new Int8Array(128);
  for (let i = 0; i < chars.length; i++) lookup[chars.charCodeAt(i)] = i;
  const clean = input.replace(/[^A-Za-z0-9+/=]/g, "");
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i++) {
    const c = clean.charCodeAt(i);
    if (clean[i] === "=") break;
    acc = (acc << 6) | lookup[c];
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
    }
  }
  return Uint8Array.from(out);
}

type StreamSource = {
  on(event: "data" | "end" | "error", listener: (...args: any[]) => void): unknown;
};

/** Cap on bytes spooled from a drive to the local cache dir (issue #57). A
 * collaborator's drive can carry an oversized "photo"; capping it bounds
 * device-storage use. Mirrors the upload cap in the upload route. */
const MAX_SPOOL_BYTES = 50 * 1024 * 1024;
/** The one form a video has on a drive. */
const VIDEO_EXT = ".mp4";

/** Pumps a source stream into a file, resolving with the byte count. Pass
 * `maxBytes` to fail (and abort) once the stream exceeds it.
 *
 * Delegates to the bare-agnostic, unit-tested {@link pumpStream} (./pump) so
 * the writer's backpressure signal is honored and `maxBytes` is enforced for
 * every caller. The previous inline copy ignored backpressure and the spool
 * path passed no cap (issues #53 and #57). */
export function pumpToFile(
  source: StreamSource,
  destPath: string,
  maxBytes: number | undefined,
  fs: Files,
): Promise<number> {
  return pumpStream(source, {
    createWriter: () => fs.createWriteStream(destPath) as unknown as PumpWriter,
    maxBytes,
  });
}

/**
 * Per-folder open handles + the derived-gallery machinery that used to be
 * global on the single-folder store. One runtime per folder; a folder stays
 * open (its member drives + swarm topics) even while another folder is active,
 * so switching back costs nothing but a remount.
 */
type FolderRuntime = {
  record: FolderRecord;
  /** True when this phone does not hold the album key: its drives read as empty and nothing is written. */
  locked?: boolean;
  /** Why the last pass over an album kept in full ended early. */
  keepAllPaused?: KeepAllPause;
  /** On a person's computer: the photos it does not have yet, as `<drive key>:<photo id>`. */
  lacking?: Set<string>;
  /** The same: drives that neither this computer nor the Admin's phone ever heard of. */
  silentDrives?: Set<string>;
  /** The same: drives it waits for somebody to say something of. */
  hearingDrives?: Set<string>;
  /** The same: how many photos of it a computer keeps. */
  toKeep?: number;
  /** The folder's share drive (creator drive): holds members.json, removed.json,
   * folder.json + the creator's own photos. */
  folderDrive: Drive;
  /** Who handed the album to whom when this phone followed a handover since the app started. Never saved. */
  adminChanged?: AdminChange;
  /** The drive THIS device writes photos to inside this folder. For a creator
   * folder this is `folderDrive` itself; for a joined folder it is a drive of
   * its own, made for this album alone (#195), which only takes photos once
   * the Admin has enrolled it. Never the device's identity drive. */
  selfDrive: Drive;
  /** New Admin: the album drives earlier Admins held, still served so phones that have not followed can read them. */
  pastAdmins?: Drive[];
  /** Registered writer drives other than this device, opened read-only. */
  memberDrives: Map<string, Drive>;
  /** For each `memberDrives` entry that is a read-only copy of a Viewer's drive,
   * the version it was opened at. Absent = the live drive. */
  keptAt: Map<string, number>;
  memberNameCache: Map<string, string>;
  /** Admin: drives of new phones that asked for a place, while this phone reads whose they are. Nobody gives a drive of no album. */
  askedDrives?: Set<string>;
  /** Viewers the Admin listed in `/viewers.json`; their drives are never opened. */
  viewers: ViewersFile["viewers"];
  /** The lists that say who gets this album's drives, unset until looked for once; `servingReads` counts those reads, and the newest one is kept. */
  servingLists?: ServingLists;
  /** The one look at the album's kind that an add waits for, see `readKindToAdd`. */
  kindLook?: Promise<boolean>;
  servingReads?: number;
  /** Admin: this phone's last write to the album's lists, and the drive it was on. */
  listsWritten?: { drive: Drive; version: number };
  /** Watches the Admin's drive for new lists, also while another album is shown. */
  servingWatch?: { drive: Drive; readAgainLater(): void; stop(): void };
  /** The other people's drives of an album put away at start-up, each with the album key it opens with: that comes before they are opened. */
  savedDrives?: ReadonlyMap<string, Uint8Array>;
  /** Set while a check is turning this phone's Viewer into a Collaborator, so an overlapping check still reports it as a role change. */
  upgradingViewer?: boolean;
  /** Loopback routes served for this folder's photos (see `lazyMedia`). */
  mounted: Set<string>;
  /** `remove` closures for this folder's `onDriveChange` watchers, drained
   * on unmount/close so inactive folders stop firing `onChanged` (#46). */
  watcherRemoves: Set<() => void>;
  /** What each phone says it holds, by drive key (this phone's own included). */
  held: Map<string, HeldReport>;
  /** Key of the own drive whose holding record was really read (unset while silent or still reading). */
  ownHeldRead?: string;
  /** The read of this phone's own holding record, once started for this own drive. */
  holding?: { key: string; done: Promise<void> };
  /** People who left or were removed, from the Admin's `/former.json`. */
  former: FormerPerson[];
  /** True once the photos opened before holding records existed were recorded. */
  heldBackfilled: boolean;
  /** Keeps this phone's own held marks true when a photo is read from another drive than before. */
  heldCheck?: HeldCheck;
  /** The next try of held checks that failed: how many came before it, and whether one is waiting. */
  heldRetry?: { attempt: number; isWaiting: boolean };
  /** What the last listing showed, to spot photos someone else deleted since. */
  listing?: Listing;
  /** Counts listings as they start; the newest one to finish is the one kept. */
  listSeq: number;
  /** Each drive's entries as last read whole, shown while it cannot be listed. */
  lastEntries: Map<string, DriveEntry[]>;
  /** The same for the drives of which only a part is here. */
  lastPart?: Map<string, DriveEntry[]>;
  /** When the screen last heard that more of a drive's file index came, and how long it hears nothing after that. */
  indexNews?: { toldAt: number; pauseMs: number };
  /** By drive key: a file index fetch under way, or the drive length one was fetched up to. */
  indexFetches: Map<string, "running" | number>;
  /** "<driveKey>:<id>" of photos this phone deleted this session. */
  deletedHere: Set<string>;
  /** Ids this phone took out of its own holding record this session; never recorded again. */
  unheld: Set<string>;
  /** The originals the last listing showed, by `<drive key>:<photo id>`. */
  originals?: ReadonlyMap<string, OriginalRef>;
};

/** Of the phones that leave, only one the Admin removed tells the Admin it deleted its copy; any other leave is seen on the Admin's own list. */
export function adminToTellDeleted(record: {
  notice?: { kind: string };
  invite?: { owner?: string };
}): string | undefined {
  return record.notice?.kind === "removed" ? record.invite?.owner : undefined;
}

/** `held` without these identities; undefined once empty. */
function withoutHeld(
  held: Record<string, string> | undefined,
  identities: string[],
): Record<string, string> | undefined {
  if (!held) return undefined;
  const left = Object.fromEntries(Object.entries(held).filter(([id]) => !identities.includes(id)));
  return Object.keys(left).length > 0 ? left : undefined;
}

/** How long an add waits for this phone to follow the album's move before it is refused. */
const FOLLOW_WAIT_MS = 5_000;

/** How long until the lists of an album are read again when not all of them was here. */
const LISTS_AGAIN_MS = 5_000;
/** How long until an album kept in full tries the files whose bytes stopped coming. */
const KEEP_AGAIN_MS = 60_000;
/** How long a computer waits for the Admin's phone to say something of a drive it knows nothing of. */
const HEAR_DRIVE_MS = 10_000;
/** How long until a computer with no page open looks again whether its full disk has room for an album kept in full. */
const FULL_DISK_AGAIN_MS = 10 * 60_000;
/** How often a copy to another album gives way to photos and people let in, before it keeps its turn. Two: a photo, and one thing after it. Each time throws away what was written, up to a whole video on the phone's flash; a row of photos waits once for the copy whatever the number is. */
const MAX_TIMES_GIVEN_WAY = 2;
/** How long one join of a moved album may keep a newer one waiting. */
const FOLLOW_TURN_MS = 120_000;
/** How long a fetch of a drive's file index waits for the next part. */
const INDEX_FETCH_MS = 30_000;
/** How long the screen first waits to hear that more of a file index came. It lists the whole album each time, so each wait is longer than the one before. */
const INDEX_NEWS_MS = 4_000;
const MAX_INDEX_NEWS_MS = 30_000;
/** How often a fetch of a file index looks whether it is still wanted. */
const INDEX_CHECK_MS = 1_000;
/** Helper: the longest one look waits for one part of what an asker needs. It looks again while the Admin is here. */
const HANDED_ON_READ_MS = 5_000;

export function createPhotoStore(deps: PhotoStoreDeps): PhotoStore {
  const fs = deps.fs;
  const path = deps.path;
  const crypto = deps.crypto;
  // #93/#97: `add(path)` must only import files the picker actually placed in
  // an allowed root (the native picker copies selections into `cacheDir`).
  const importRoots = deps.importRoots ?? [deps.cacheDir];
  // Files from a share before this start were read by the other app long ago.
  const sharedOutDir = path.join(deps.cacheDir, SHARED_OUT_DIR);
  clearSharedOut(sharedOutDir, { fs, path });
  const shareBatches = createShareBatches({
    dir: sharedOutDir,
    writeFile: (source, to) => pumpToFile(source, to, undefined, fs),
    fs,
    path,
  });
  /** True when `resolved` is `root` itself or nested under it; avoids prefix
   * false-positives (e.g. `/cache` matching `/cache-evil`). */
  const isWithinRoot = (resolved: string, root: string): boolean => {
    const r = path.resolve(root);
    const p = path.resolve(resolved);
    return p === r || p.startsWith(r + path.sep);
  };
  /**
   * Contain imports so a symlink cannot *escape* an allowed root. The walk
   * starts at the matched root boundary — not at `/` — so a symlinked ancestor
   * of the root (normal on macOS: `/tmp` -> `/private/tmp`, `/var` ->
   * `/private/var`, or any symlinked mount) is never flagged. A symlink *inside*
   * the root is only rejected when following it leaves every allowed root.
   * Uses lstat + readlinkSync (realpathSync is unavailable in bare-fs) so the
   * link is never followed.
   */
  const assertNoSymlink = (resolved: string, root: string, hops = 0): void => {
    // A symlink target is itself walked (below), so a chain a -> b -> /etc or
    // a -> dir/x with dir -> /elsewhere cannot leave the roots one hop at a
    // time. 40 matches the kernel's ELOOP limit.
    if (hops > 40) throw new Error("too many symlinks");
    const rootResolved = path.resolve(root);
    // Walk only the components strictly *inside* the matched root (the root
    // directory itself is not re-checked).
    const tail =
      resolved === rootResolved
        ? ""
        : resolved.startsWith(rootResolved + path.sep)
          ? resolved.slice(rootResolved.length + path.sep.length)
          : resolved;
    const parts = tail.split(path.sep).filter(Boolean);
    let acc: string = rootResolved;
    for (const part of parts) {
      acc = path.join(acc, part);
      let st: ReturnType<typeof fs.lstatSync>;
      try {
        st = fs.lstatSync(acc);
      } catch {
        throw new Error("unresolvable path component");
      }
      if (st.isSymbolicLink()) {
        // Reject only when following the link would leave every allowed root.
        const target = fs.readlinkSync(acc);
        const targetResolved = path.resolve(path.dirname(acc), target);
        const targetRoot = importRoots.find((r) => isWithinRoot(targetResolved, r));
        if (!targetRoot) {
          throw new Error("symlink escapes allowed root");
        }
        assertNoSymlink(targetResolved, targetRoot, hops + 1);
      }
    }
  };
  const lazyMedia = createLazyMedia(deps.server, fs);
  const videoMedia = createVideoMedia(deps.server);
  /** Cached copies of pictures that failed the check, by path: not copied and checked again in this session. */
  const refusedPictures = new Set<string>();
  function stopServing(route: string) {
    lazyMedia.drop(route);
    videoMedia.drop(route);
  }
  const network = deps.network;
  /** Profile picture sharing. Off without `pictureStore`; on once the network starts. */
  const pictureSharing = deps.pictureStore
    ? createPictureSharing({
        store: deps.pictureStore,
        relationOf: (identity) => {
          if (!picturesReady) return "unknown";
          return relationOf({
            identity,
            isBlocked: isDeviceBlocked(identity),
            // A friend's computer is a friend too.
            isFriend: isFriendPerson(whoseDevice(identity).person),
            albums: albumsForPictures ?? albumsWithPictures(),
          });
        },
        send: (message) => {
          network.sendPicture(message.conn, message.picture);
        },
        onChanged: () => deps.onChanged({ cause: "pictures" }),
      })
    : undefined;
  const receivePicture = checkedPictures((event) => pictureSharing?.received(event));
  let picturesReady = false;
  /** The albums during one recheck, which asks about everybody. */
  let albumsForPictures: ServingAlbum[] | undefined;
  const pictureCalls =
    deps.pictureStore && pictureSharing
      ? createPictureCalls({
          store: deps.pictureStore,
          sharing: pictureSharing,
          media: lazyMedia,
          origin: () => deps.server.origin(),
          digest: (text) => crypto.createHash("sha-256").update(text).digest("hex"),
          decodeBase64: base64ToBytes,
          memberKeys: memberKeysByIdentity,
          stagedFile,
          onChanged: () => deps.onChanged({ cause: "pictures" }),
        })
      : undefined;

  /** The file behind a path the picker handed over, or undefined when it is outside the import roots. */
  function stagedFile(filePath: string): string | undefined {
    const file = path.resolve(filePath);
    const root = importRoots.find((each) => isWithinRoot(file, each));
    if (!root) return undefined;
    try {
      assertNoSymlink(file, root);
      return fs.statSync(file).isFile() ? file : undefined;
    } catch {
      return undefined;
    }
  }

  /** An album this phone left or deleted shares no pictures any more. */
  function albumsWithPictures(): ServingAlbum[] {
    return servingAlbums().filter((album) => !album.isPutAway);
  }

  /** Every member key of each identity, over all albums: one key per album a person is in. */
  function memberKeysByIdentity(): Map<string, string[]> {
    const keys = new Map<string, Set<string>>();
    const saved = state.folders.flatMap((record) => Object.entries(record.holders ?? {}));
    for (const [key, identity] of [...saved, ...presence.identities]) {
      keys.set(identity, (keys.get(identity) ?? new Set<string>()).add(key));
    }
    return new Map([...keys].map(([identity, found]) => [identity, [...found]]));
  }

  /** Why the saved state was not opened, when a newer Justus wrote it or it could not be read: touch nothing. */
  let unopened: Unopened | undefined;
  /** The saved state still has the version 1 shape (see `migrateFromV1`). */
  let migrating = false;
  /** `justus.json`, with its last good copy. */
  const savedState = createKeptJsonFile<SavedState>({
    dir: deps.storageDir,
    name: STATE_FILE,
    files: fs,
    paths: path,
    empty: { version: STATE_VERSION, state: emptyState() },
    fromJson: stateFromJson,
    toJson: stateToJson,
  });
  let state: PersistedState = loadState();
  /** The device's identity drive: `/device.json` and the join-request outbox.
   * It holds no photos: every album has a drive of its own, so a photo only
   * ever reaches the people in the album it was added to (#195). (Installs from
   * before #195 may still use it as the "My Photos" album drive.) */
  let ownDrive: Drive;
  const runtimes = new Map<string, FolderRuntime>();
  /** Requester keys the creator denied this session. Denials write no durable
   * state (the request only lives on the requester's own drive), so a denied
   * requester would otherwise re-surface in `requests()` every time it re-files
   * a join request (issue #85). We remember denials in-memory for the session. */
  const deniedRequesters = new Set<string>();
  /** Identity drive keys of peers we have connected to this session, as they
   * told us over the identity channel. An Admin reads join requests off these
   * drives' `/requests.json` outboxes. */
  const peerIdentities = new Set<string>();
  /** Each peer's identity drive, opened once and kept: Hyperdrive takes its
   * core exclusively, so a second open of the same key waits for the first to
   * close. Watched so a request that replicates in refreshes the inbox. */
  const peerOutboxes = new Map<string, Promise<Drive>>();
  /** This phone's keyring drive per encrypted album it is Admin of, by album id. */
  const adminKeyrings = new Map<string, Promise<Drive>>();
  /** Those of {@link adminKeyrings} that are open. */
  const openAdminKeyrings = new Map<string, Drive>();
  /** Keyring drives this phone reads its album keys from, by drive key. */
  const memberKeyrings = new Map<string, Promise<Drive>>();
  /** Timers of answer deliveries waiting to retry. */
  const retryTimers = new Set<ReturnType<typeof setTimeout>>();
  const log = createP2pLog(deps.log);
  const joinPorts: JoinPorts = {
    drives: deps.drives,
    // Every topic waits until the identity drive is clean: any connection on any topic is served that drive.
    network: {
      ...network,
      join: (topic: any, opts: any) => whenClean(() => network.join(topic, opts)),
    },
    log,
    openTimeoutMs: deps.driveOpenTimeoutMs ?? 45_000,
  };
  /** A phone on a newer Justus refused us; for this session only. */
  let updateNeeded = false;
  /** Names of phones on an older Justus we refused; for this session only. */
  const peersBehind: string[] = [];
  /** Admins (identity keys) of open asks whose phone runs a newer Justus; this session only. */
  const versionGaps = new Set<string>();
  const MAX_PEERS_BEHIND = 5;
  const conns = new Map<
    number,
    {
      noiseKey?: string;
      identityKey?: string;
      openedAt: number;
      initiator?: boolean;
      /** The identity drive key proven for this connection: its `/device.json` named this connection's noise key. Trusted only while it equals `identityKey`. */
      verifiedAs?: string;
      /** Peer protocol the remote announced; unset until it does. */
      protocol?: number;
      /** The remote speaks another protocol: nothing but its name is read. */
      refused?: "newer" | "older";
      noted?: boolean;
      /** `code` of each answer already sent on this connection. */
      sent: Set<string>;
      /** Who signed that this connection is theirs. Enough to tell a stranger, not to act on what it says. */
      signedAs?: string;
      /** What it said before its proof: heard after it, in the same order. */
      waiting: WaitingMessages;
    }
  >();
  /** Self drives opened by namespace; Hyperdrive takes its core exclusively,
   * so a second open of the same namespace would wait on the first. */
  const selfDrives = new Map<string, Promise<Drive>>();
  /** The album key (hex, or undefined) each cached self drive was opened with. */
  const selfDriveKeys = new Map<string, string | undefined>();
  /** Albums whose Admin drive this phone kept with only the delete note, until their gone record is written. */
  const keptDeleteNotes = new Set<string>();
  /** Which identity drive each request in a peer's outbox came from, and which
   * of them were made through an invite code. */
  const requesterIdentity = new Map<string, string>();
  const inviteRequesters = new Set<string>();
  /** Per album: the requester keys this session has listed, and under which identities. */
  const askMemory = new Map<string, AskMemory>();
  const askInflight = new Map<string, Promise<unknown>>();
  const completing = new Set<string>();
  const completeAgain = new Set<string>();
  /** Resolved peer-outbox drives (the map above holds promises). */
  const peerOutboxDrives = new Map<string, Drive>();
  /** Viewers' drives, opened only to read `/device.json` (who is connected),
   * keyed by drive key. Never part of a folder's member drives. */
  const viewerDevices = new Map<string, Promise<unknown>>();
  const viewerDeviceDrives = new Map<string, { drive: Drive; off: () => void }>();
  /** Viewer drive key -> when that Viewer asked to add photos. Read from their drives. */
  const viewerAddAsks = new Map<string, number>();
  /** The newest look at each Viewer's drive for an ask: an earlier one that ends later says nothing any more. */
  const addAskLooks = new Map<string, symbol>();
  /** Reads a Viewer's ask. No ask can also mean that it is still on its way, and nothing tells when it is here: looks a few times more. */
  async function refreshAddAsk(keyHex: string, drive: Drive) {
    const look = Symbol("look");
    addAskLooks.set(keyHex, look);
    for (let attempt = 0; attempt < ADD_ASK_LOOKS; attempt++) {
      if (attempt > 0) await sleep(1_000);
      const ask = await readAddAsk(drive);
      const isNewest = addAskLooks.get(keyHex) === look && viewerDeviceDrives.has(keyHex);
      if (closed || !isNewest) return;
      const isNew = viewerAddAsks.get(keyHex) !== ask?.askedAt;
      if (ask === undefined) viewerAddAsks.delete(keyHex);
      else viewerAddAsks.set(keyHex, ask.askedAt);
      if (isNew) announcePresence();
      if (ask !== undefined) return;
    }
  }
  /** This phone may add photos, or is out: its own ask is over. The drive file goes too, since the Admin's phone reads the ask from there. */
  async function forgetAddAsk(rt: FolderRuntime): Promise<void> {
    for (const target of [rt.record, state.folders.find((f) => f.id === rt.record.id)]) {
      if (target) delete target.askedToAdd;
    }
    saveState();
    const [failed] = await removeAddAsk(rt.selfDrive);
    if (failed) log("error", { where: "addAsk.remove", err: failed.reason });
  }
  let closed = false;
  let readyPromise: Promise<void> | null = null;

  /**
   * Content index (issue #43): sha256 → the photos carrying those bytes, so
   * `add`'s content dedupe no longer re-scans every drive (which silently skips
   * unreachable peers and let a re-add of our own bytes slip through). Seeded
   * best-effort from the drives we can see and kept current on add/remove; it is
   * never evicted when a drive is merely unreachable, so a momentary outage
   * can't defeat the dedupe.
   */
  type IndexedPhoto = {
    id: string;
    driveKey: string;
    /** The folder this photo belongs to. Dedupe is scoped per folder (issue
     * #156): a re-add of identical bytes to a *different* folder must write
     * them there, never return a prior folder's spool entry. */
    folderId: string;
    name: string;
    mime: string;
    size: number;
    addedAt: number;
    sha256: string;
    /** Extension (incl. leading dot) — needed to re-derive the spool name when
     * a re-add of the same bytes is served from the content index (issues
     * #81/#83/#87). */
    ext: string;
    hasThumb?: true;
  };
  const contentIndex = new Map<string, IndexedPhoto[]>();

  function loadState(): PersistedState {
    let saved = savedState.load();
    for (let reads = 1; reads < STATE_READS && savedState.isUnreadable(); reads += 1) {
      saved = savedState.load();
    }
    // The next save puts the unread file aside.
    if (savedState.isUnreadable() && savedState.acceptCopy()) saved = savedState.load();
    if (savedState.isUnreadable()) {
      unopened = { code: PhotoError.SAVED_DATA_UNREADABLE, text: SAVED_DATA_UNREADABLE_TEXT };
      return emptyState();
    }
    if (saved.version > STATE_VERSION) {
      unopened = { code: PhotoError.UPDATE_REQUIRED, text: UPDATE_REQUIRED_TEXT };
    }
    // A file without `version` predates the key move; it is saved as
    // version 2 only once every album of ours has moved.
    if (saved.version < STATE_VERSION) migrating = true;
    return saved.state;
  }

  function emptyState(): PersistedState {
    return {
      name: deps.deviceName,
      folders: [],
      activeFolderId: null,
      asks: [],
      offers: [],
      declinedOffers: [],
      gone: [],
    };
  }

  function stateFromJson(parsed: unknown): SavedState | undefined {
    if (!isTextJSON(parsed)) return undefined;
    const version = stateVersionOf(parsed);
    // Refused by its version alone: its shape can be one this version does not know.
    if (version > STATE_VERSION) return { version, state: emptyState() };
    if (!Array.isArray(parsed.folders)) return undefined;
    const name = typeof parsed.name === "string" ? parsed.name : deps.deviceName;
    const activeFolderId = typeof parsed.activeFolderId === "string" ? parsed.activeFolderId : null;
    const rawFolders: unknown[] = parsed.folders;
    const folders: FolderRecord[] = [];
    for (const f of rawFolders) {
      const folder = loadFolder(f);
      if (folder) folders.push(folder);
    }
    const state = {
      name,
      folders,
      activeFolderId,
      asks: loadAsks(parsed.asks),
      offers: loadOffers(parsed.offers),
      declinedOffers: loadDeclinedOffers(parsed.declinedOffers),
      gone: loadGone(parsed.gone),
      ...(parsed.identityClearPending === true ? { identityClearPending: true as const } : {}),
      ...(parsed.identityClearOwed === true ? { identityClearOwed: true as const } : {}),
      ...(parsed.identityChecked === true ? { identityChecked: true as const } : {}),
    };
    return { version, state };
  }

  function stateToJson({ version, state: saved }: SavedState) {
    const folders = saved.folders.map(withDamagedAlbumKeys);
    return version < STATE_VERSION
      ? { ...saved, folders }
      : { version: STATE_VERSION, ...saved, folders };
  }

  function loadFolder(f: unknown): FolderRecord | undefined {
    if (
      isTextJSON(f) &&
      typeof f.id === "string" &&
      typeof f.name === "string" &&
      typeof f.shareKey === "string" &&
      typeof f.driveKey === "string"
    ) {
      return {
        id: f.id,
        name: f.name,
        role: (typeof f.role === "string" ? f.role : "reader") as Role,
        // Carry the pending (awaiting-approval) flag so a requested join
        // keeps its badge after a restart (#94). `saveState` already
        // serializes it; only loadState was dropping it.
        pending: typeof f.pending === "boolean" ? f.pending : false,
        shareKey: f.shareKey,
        driveKey: f.driveKey,
        createdAt: typeof f.createdAt === "number" ? f.createdAt : 0,
        ...loadFolderExtras(f),
      };
    }
    return undefined;
  }

  function loadFolderExtras(f: { [k: string]: unknown }): Partial<FolderRecord> {
    const out: Partial<FolderRecord> = {};
    const adminWords = readWords(f.adminWords, { verify: verifyNote });
    if (adminWords.length > 0) out.adminWords = adminWords;
    const takeovers = readTakeovers(f.takeovers, {
      verify: verifyNote,
      readBefore(raw) {
        const { id, name, shareKey, createdAt } = f;
        const before = loadFolder({ id, name, shareKey, createdAt, driveKey: "", ...raw });
        return before && knownBefore(before);
      },
    });
    if (takeovers.length > 0) out.takeovers = takeovers;
    if (isAlbumKind(f.kind)) out.kind = f.kind;
    if (typeof f.askedToAdd === "number" && Number.isFinite(f.askedToAdd))
      out.askedToAdd = f.askedToAdd;
    const keepAll = readKeepAll(f.keepAll);
    if (keepAll) out.keepAll = keepAll;
    const putAwayAt = f.askPutAway;
    const isPutAwayAt =
      typeof putAwayAt === "number" && Number.isFinite(putAwayAt) && putAwayAt > 0;
    if (isPutAwayAt) out.askPutAway = putAwayAt;
    const putAway = f.putAwayAsks;
    if (isTextJSON(putAway)) {
      const asks: PutAwayAsks = {};
      for (const [key, askedAt] of Object.entries(putAway)) {
        const entry = putAwayEntry({ key, askedAt });
        if (entry) asks[entry[0]] = entry[1];
      }
      if (Object.keys(asks).length > 0) out.putAwayAsks = asks;
    }
    const inv = f.invite;
    if (isTextJSON(inv) && typeof inv.code === "string" && isHexKey(inv.code)) {
      const links = Array.isArray(inv.links)
        ? (inv.links as unknown[])
            .flatMap((l): LinkTime[] =>
              isTextJSON(l) &&
              typeof l.from === "number" &&
              typeof l.to === "number" &&
              Number.isFinite(l.from) &&
              Number.isFinite(l.to) &&
              l.from <= l.to
                ? [
                    {
                      from: l.from,
                      to: l.to,
                      ...(typeof l.by === "string"
                        ? { by: peerName(l.by, DEFAULT_ASK_OWNER) }
                        : {}),
                      ...(typeof l.ended === "number" && Number.isFinite(l.ended)
                        ? { ended: l.ended }
                        : {}),
                    },
                  ]
                : [],
            )
            .slice(-MAX_LINK_TIMES)
        : undefined;
      out.invite = {
        code: inv.code,
        ...(typeof inv.owner === "string" && isHexKey(inv.owner) ? { owner: inv.owner } : {}),
        ...(links?.length ? { links } : {}),
      };
    }
    if (isTextJSON(f.answers)) {
      const answers: Answers = {};
      for (const [id, a] of Object.entries(f.answers)) {
        if (isHexKey(id) && (a === "accepted" || a === "declined")) answers[id] = a;
      }
      out.answers = answers;
    }
    if (isTextJSON(f.declinedAsks)) {
      const declinedAsks: Record<string, number> = {};
      for (const [id, t] of Object.entries(f.declinedAsks)) {
        if (isHexKey(id) && typeof t === "number" && Number.isFinite(t)) declinedAsks[id] = t;
      }
      out.declinedAsks = declinedAsks;
    }
    const declines = parseDeclines(f.declines);
    if (declines && Object.keys(declines).length > 0) out.declines = declines;
    const removals = parseRemovals(f.removals);
    if (removals && Object.keys(removals).length > 0) out.removals = removals;
    const unknownRemovals = parseRemovals(f.unknownRemovals);
    if (unknownRemovals && Object.keys(unknownRemovals).length > 0) {
      out.unknownRemovals = unknownRemovals;
    }
    if (Array.isArray(f.outOwed)) {
      const outOwed = f.outOwed.flatMap((identity: unknown) =>
        typeof identity === "string" && isHexKey(identity) ? [identity.toLowerCase()] : [],
      );
      if (outOwed.length > 0) out.outOwed = outOwed;
    }
    if (Array.isArray(f.unsureYeses)) {
      const unsureYeses = f.unsureYeses.flatMap((identity: unknown) =>
        typeof identity === "string" && isHexKey(identity) ? [identity.toLowerCase()] : [],
      );
      if (unsureYeses.length > 0) out.unsureYeses = unsureYeses;
    }
    if (isTextJSON(f.toDrop)) out.toDrop = parseToDrop(f.toDrop);
    if (isTextJSON(f.heldAsks)) {
      const heldAsks: Record<string, string> = {};
      for (const [id, code] of Object.entries(f.heldAsks)) {
        if (isHexKey(id) && typeof code === "string" && isHexKey(code)) heldAsks[id] = code;
      }
      if (Object.keys(heldAsks).length > 0) out.heldAsks = heldAsks;
    }
    if (Array.isArray(f.dismissedFlags)) {
      const dismissedFlags = (f.dismissedFlags as unknown[]).filter(
        (id): id is string => typeof id === "string" && id.length > 0,
      );
      if (dismissedFlags.length > 0) out.dismissedFlags = dismissedFlags;
    }
    if (Array.isArray(f.retiredInvites)) {
      out.retiredInvites = (f.retiredInvites as unknown[]).filter(
        (c): c is string => typeof c === "string" && isHexKey(c),
      );
    }
    if (Array.isArray(f.askedCodes)) {
      out.askedCodes = f.askedCodes.flatMap((code: unknown) =>
        typeof code === "string" && isHexKey(code) ? [code] : [],
      );
    }
    if (isTextJSON(f.retiredWhy)) {
      const retiredWhy: Record<string, "turnedOff" | "replaced"> = {};
      for (const [code, why] of Object.entries(f.retiredWhy)) {
        if (isHexKey(code) && (why === "turnedOff" || why === "replaced")) retiredWhy[code] = why;
      }
      if (Object.keys(retiredWhy).length > 0) out.retiredWhy = retiredWhy;
    }
    if (Array.isArray(f.invited)) {
      out.invited = (f.invited as unknown[]).filter(
        (c): c is string => typeof c === "string" && isHexKey(c),
      );
    }
    if (isTextJSON(f.offerOwed)) {
      const owed: OwedOffers = {};
      for (const [id, t] of Object.entries(f.offerOwed)) {
        if (isHexKey(id) && typeof t === "number" && Number.isFinite(t)) owed[id] = t;
      }
      if (Object.keys(owed).length > 0) out.offerOwed = owed;
    }
    if (isTextJSON(f.invitedRoles)) {
      const roles: Record<string, "reader" | "member"> = {};
      for (const [id, r] of Object.entries(f.invitedRoles)) {
        if (isHexKey(id) && (r === "reader" || r === "member")) roles[id] = r;
      }
      if (Object.keys(roles).length > 0) out.invitedRoles = roles;
    }
    if (Array.isArray(f.declinedFriends)) {
      const declined = f.declinedFriends.filter(
        (key: unknown): key is string => typeof key === "string" && isHexKey(key),
      );
      if (declined.length > 0) out.declinedFriends = declined;
    }
    if (typeof f.selfNs === "string" && f.selfNs) out.selfNs = f.selfNs;
    if (Array.isArray(f.formerSelf)) {
      const keys = f.formerSelf.filter((k): k is string => typeof k === "string" && isHexKey(k));
      if (keys.length > 0) out.formerSelf = keys;
    }
    if (Array.isArray(f.unreadDrives)) {
      const keys = f.unreadDrives.filter((k): k is string => typeof k === "string" && isHexKey(k));
      if (keys.length > 0) out.unreadDrives = keys;
    }
    if (Array.isArray(f.leftDrives)) {
      const keys = f.leftDrives.filter((k): k is string => typeof k === "string" && isHexKey(k));
      if (keys.length > 0) out.leftDrives = keys.slice(0, MAX_LEFT_DRIVES);
    }
    if (typeof f.rotatedAt === "number") out.rotatedAt = f.rotatedAt;
    const albumKeys = parseAlbumKeys(f.albumKeys);
    if (albumKeys.length > 0) out.albumKeys = albumKeys;
    // Keys that were saved but cannot be read stay as they were, so a save does not erase them.
    if (albumKeysDamaged(f.albumKeys)) out.damagedAlbumKeys = f.albumKeys;
    if (typeof f.keyring === "string" && isHexKey(f.keyring)) out.keyring = f.keyring.toLowerCase();
    if (isTextJSON(f.keyEntries)) {
      const keyEntries: Record<string, string> = {};
      for (const [identity, keyId] of Object.entries(f.keyEntries)) {
        const validIdentity = isHexKey(identity);
        const validKeyId = typeof keyId === "string" && /^[0-9a-f]{16}$/i.test(keyId);
        if (!validIdentity || !validKeyId) continue;
        keyEntries[identity.toLowerCase()] = keyId.toLowerCase();
      }
      if (Object.keys(keyEntries).length > 0) out.keyEntries = keyEntries;
    }
    if (Array.isArray(f.earlier)) {
      const earlier: EarlierEntry[] = [];
      for (const e of f.earlier as unknown[]) {
        if (isTextJSON(e) && typeof e.key === "string" && isHexKey(e.key)) {
          // An entry whose album key id is present but unreadable is left out: read as unencrypted it would open with no key.
          const keyIdReadable = typeof e.keyId === "string" && /^[0-9a-f]{16}$/i.test(e.keyId);
          if (e.keyId !== undefined && !keyIdReadable) {
            console.error(`[justus] earlier drive left out: its album key id is unreadable`);
            continue;
          }
          earlier.push({
            key: e.key,
            name: peerName(e.name, "Unknown device"),
            ...(typeof e.keptVersion === "number" &&
            Number.isInteger(e.keptVersion) &&
            e.keptVersion >= 0
              ? { keptVersion: e.keptVersion }
              : {}),
            ...(keyIdReadable ? { keyId: (e.keyId as string).toLowerCase() } : {}),
          });
        }
      }
      out.earlier = earlier;
    }
    if (Array.isArray(f.pastKeys)) {
      out.pastKeys = (f.pastKeys as unknown[])
        .filter((k): k is string => typeof k === "string" && isHexKey(k))
        .slice(0, MAX_PAST_KEYS);
    }
    if (isTextJSON(f.pastKeyIds)) {
      const pastKeyIds: Record<string, string> = {};
      for (const [driveKey, keyId] of Object.entries(f.pastKeyIds)) {
        const validDrive = isHexKey(driveKey);
        const validKeyId =
          typeof keyId === "string" && (keyId === PLAIN_KEY_ID || /^[0-9a-f]{16}$/i.test(keyId));
        if (!validDrive || !validKeyId) continue;
        pastKeyIds[driveKey] = keyId === PLAIN_KEY_ID ? keyId : keyId.toLowerCase();
      }
      if (Object.keys(pastKeyIds).length > 0) out.pastKeyIds = pastKeyIds;
    }
    if (typeof f.moves === "number" && Number.isInteger(f.moves) && f.moves > 0) {
      out.moves = f.moves;
    }
    if (isTextJSON(f.moving)) {
      const moving: Record<string, MovingEntry> = {};
      for (const [identity, m] of Object.entries(f.moving)) {
        if (!isHexKey(identity) || !isTextJSON(m)) continue;
        if ((m.role !== "member" && m.role !== "reader") || typeof m.key !== "string") continue;
        if (!isHexKey(m.key)) continue;
        moving[identity] = {
          role: m.role,
          name: peerName(m.name, "Unknown device"),
          key: m.key,
          color: parseColor(m.color),
          ...parseAddedAt(m.addedAt),
        };
      }
      if (Object.keys(moving).length > 0) out.moving = moving;
    }
    if (isTextJSON(f.movingUnknown)) {
      const unknown: Record<string, MovingEntry> = {};
      for (const [key, m] of Object.entries(f.movingUnknown)) {
        if (!isHexKey(key) || !isTextJSON(m)) continue;
        if ((m.role !== "member" && m.role !== "reader") || m.key !== key) continue;
        unknown[key] = {
          role: m.role,
          name: peerName(m.name, "Unknown device"),
          key,
          color: parseColor(m.color),
          ...parseAddedAt(m.addedAt),
        };
      }
      if (Object.keys(unknown).length > 0) out.movingUnknown = unknown;
    }
    if (Array.isArray(f.moveOwed)) {
      const owed = (f.moveOwed as unknown[]).filter(
        (k): k is string => typeof k === "string" && isHexKey(k),
      );
      if (owed.length > 0) out.moveOwed = owed;
    }
    if (isTextJSON(f.keptUntil)) {
      const kept: Record<string, number> = {};
      for (const [key, version] of Object.entries(f.keptUntil)) {
        if (Object.keys(kept).length >= MAX_KEPT_DRIVES) break;
        if (!isHexKey(key) || typeof version !== "number") continue;
        if (!Number.isInteger(version) || version < 0) continue;
        kept[key] = version;
      }
      out.keptUntil = kept;
    }
    if (f.moved === true) out.moved = true;
    if (typeof f.ofPerson === "string" && isHexKey(f.ofPerson)) out.ofPerson = f.ofPerson;
    if (typeof f.asPerson === "string" && isHexKey(f.asPerson)) out.asPerson = f.asPerson;
    if (typeof f.givenAs === "string") out.givenAs = f.givenAs;
    if (typeof f.personDrive === "string") out.personDrive = f.personDrive;
    if (typeof f.retiredDrive === "string") out.retiredDrive = f.retiredDrive;
    if (isTextJSON(f.wholeVersions)) out.wholeVersions = numbersIn(f.wholeVersions);
    if (typeof f.endsAt === "number") out.endsAt = f.endsAt;
    if (typeof f.countedAt === "number") out.countedAt = f.countedAt;
    if (f.lifecycle === "archived" || f.lifecycle === "leaving" || f.lifecycle === "deleting") {
      out.lifecycle = f.lifecycle;
    }
    if (isTextJSON(f.notice)) {
      if (f.notice.kind === "newKey") out.notice = { kind: "newKey" };
      else if (f.notice.kind === "removed") out.notice = { kind: "removed" };
      else if (f.notice.kind === "moved") {
        out.notice = { kind: "moved", ownerName: peerName(f.notice.ownerName, DEFAULT_ASK_OWNER) };
      }
    }
    if (f.notice !== undefined && isTextJSON(f.notice) && f.notice.kind === "madeAdmin") {
      out.notice = { kind: "madeAdmin", fromName: peerName(f.notice.fromName, DEFAULT_ASK_OWNER) };
    }
    const handover = parseSavedHandover(f.handover);
    // One never written had not reached the next Admin: this phone is still the Admin.
    if (handover?.written) out.handover = handover;
    if (isTextJSON(f.takingOver)) {
      const admin = parseHandoverPackage(f.takingOver.admin);
      if (admin && typeof f.takingOver.from === "string" && isHexKey(f.takingOver.from)) {
        out.takingOver = {
          from: f.takingOver.from.toLowerCase(),
          fromName: peerName(f.takingOver.fromName, DEFAULT_ASK_OWNER),
          admin,
        };
      }
    }
    if (isTextJSON(f.handedBy) && typeof f.handedBy.identity === "string") {
      if (isHexKey(f.handedBy.identity)) {
        out.handedBy = {
          identity: f.handedBy.identity.toLowerCase(),
          name: peerName(f.handedBy.name, DEFAULT_ASK_OWNER),
        };
      }
    }
    if (Array.isArray(f.adminChain)) {
      const chain = f.adminChain.filter((k): k is string => typeof k === "string" && isHexKey(k));
      if (chain.length > 0 && chain.length <= MAX_ADMIN_CHAIN) out.adminChain = chain;
    }
    if (Array.isArray(f.earlierAdmins)) {
      const keys = f.earlierAdmins.filter((k): k is string => typeof k === "string" && isHexKey(k));
      if (keys.length > 0 && keys.length <= MAX_ADMIN_CHAIN) out.earlierAdmins = keys;
    }
    if (isTextJSON(f.handoverChains)) {
      const chains = parseChains(f.handoverChains);
      if (Object.keys(chains).length > 0) out.handoverChains = chains;
    }
    if (typeof f.shareKey === "string") {
      const notes = readSavedNotes(f.notes, { shareKey: f.shareKey });
      const formerKeyNotes = readFormerKeyNotes(f.formerKeyNotes);
      if (formerKeyNotes.length > 0) out.formerKeyNotes = formerKeyNotes;
      if (Object.keys(notes).length > 0) out.notes = notes;
    }
    const holders = parseHolders(f.holders);
    if (Object.keys(holders).length > 0) out.holders = holders;
    const standings = parseStandings(f.standings);
    if (standings) out.standings = standings;
    const leftOut = parseLeftOut(f.photosLeftOut);
    if (leftOut.length > 0) out.photosLeftOut = leftOut;
    if (Array.isArray(f.whoLeft)) {
      const names = f.whoLeft.flatMap((n) => {
        const name = typeof n === "string" ? peerName(n, "") : "";
        return name === "" ? [] : [name];
      });
      if (names.length > 0) out.whoLeft = names;
    }
    if (typeof f.joinedUpTo === "number" && Number.isFinite(f.joinedUpTo) && f.joinedUpTo >= 0) {
      out.joinedUpTo = f.joinedUpTo;
    }
    if (Array.isArray(f.whoJoined)) {
      const joined = f.whoJoined.flatMap((j): JoinedPerson[] => {
        if (!isTextJSON(j) || typeof j.key !== "string" || !isHexKey(j.key)) return [];
        const name = peerName(j.name, "");
        return name === "" ? [] : [{ key: j.key.toLowerCase(), name }];
      });
      if (joined.length > 0) out.whoJoined = joined;
    }
    return out;
  }

  function deletedCodes(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    return (raw as unknown[]).filter((c): c is string => typeof c === "string" && isHexKey(c));
  }

  function withPeople(raw: unknown): { people?: string[] } {
    const people = parsePeople(raw);
    return people ? { people } : {};
  }

  function withDrives(raw: unknown): { drives?: string[] } {
    if (!Array.isArray(raw)) return {};
    return { drives: raw.filter((key): key is string => typeof key === "string" && isHexKey(key)) };
  }

  function withToMeet(raw: unknown, options: { shareKey: string }): Pick<GoneRecord, "toMeet"> {
    if (!isTextJSON(raw)) return {};
    const standings = parseStandings(raw.standings);
    if (standings === undefined) return {};
    return { toMeet: { notes: readSavedNotes(raw.notes, options), standings } };
  }

  function withOwnNote(raw: unknown, options: { shareKey: string }): { ownNote?: MembershipNote } {
    const [error, note] = readNote(raw);
    if (error || note.album !== options.shareKey.toLowerCase()) return {};
    return { ownNote: note };
  }

  function loadGone(raw: unknown): GoneRecord[] {
    if (!Array.isArray(raw)) return [];
    const out: GoneRecord[] = [];
    for (const g of raw as unknown[]) {
      if (!isTextJSON(g)) continue;
      if (typeof g.id !== "string" || typeof g.shareKey !== "string") continue;
      if (
        g.kind !== "deletedForEveryone" &&
        g.kind !== "deletedByAdmin" &&
        g.kind !== "waitingForAdminToSeeYouLeft" &&
        g.kind !== "waitingForAdminToHearYouDeleted"
      ) {
        continue;
      }
      if (
        g.kind === "waitingForAdminToHearYouDeleted" &&
        (typeof g.admin !== "string" || !isHexKey(g.admin))
      )
        continue;
      const albumKeys = parseAlbumKeys(g.albumKeys);
      out.push({
        id: g.id,
        name: peerName(g.name, DEFAULT_ASK_ALBUM),
        shareKey: g.shareKey,
        kind: g.kind,
        ...(albumKeys.length > 0 ? { albumKeys } : {}),
        ...(typeof g.selfNs === "string" ? { selfNs: g.selfNs } : {}),
        ...(typeof g.admin === "string" ? { admin: g.admin } : {}),
        ...withPeople(g.people),
        ...withDrives(g.drives),
        ...(g.listedIn === "viewers" ? { listedIn: "viewers" as const } : {}),
        ...withOwnNote(g.ownNote, { shareKey: g.shareKey }),
        ...(typeof g.adminName === "string"
          ? { adminName: peerName(g.adminName, DEFAULT_ASK_OWNER) }
          : {}),
        ...(g.kind === "deletedByAdmin" && g.passOn === true
          ? { passOn: true as const, ...withToMeet(g.toMeet, { shareKey: g.shareKey }) }
          : {}),
        ...(g.kind === "deletedByAdmin" && g.dismissed === true
          ? { dismissed: true as const }
          : {}),
        ...(g.kind === "deletedForEveryone" && deletedCodes(g.inviteCodes).length > 0
          ? { inviteCodes: deletedCodes(g.inviteCodes) }
          : {}),
        ...(g.kind === "deletedForEveryone" && isTextJSON(g.toDrop)
          ? { toDrop: parseToDrop(g.toDrop) }
          : {}),
        at: typeof g.at === "number" ? g.at : 0,
      });
    }
    return out;
  }

  function withoutPassOn(g: GoneRecord): GoneRecord {
    const { passOn: _passOn, dismissed: _dismissed, toMeet: _toMeet, ...rest } = g;
    return rest;
  }

  function loadOffers(raw: unknown): OfferSummary[] {
    if (!Array.isArray(raw)) return [];
    let out: OfferSummary[] = [];
    for (const o of raw as unknown[]) {
      if (!isTextJSON(o)) continue;
      if (typeof o.code !== "string" || !isHexKey(o.code)) continue;
      if (typeof o.owner !== "string" || !isHexKey(o.owner)) continue;
      out = holdOffer(out, {
        code: o.code,
        owner: o.owner,
        albumName: peerName(o.albumName, DEFAULT_ASK_ALBUM),
        ownerName: peerName(o.ownerName, DEFAULT_ASK_OWNER),
        ...withOthers(parseOthers(o.others)),
      });
    }
    return out;
  }

  function loadDeclinedOffers(raw: unknown): DeclinedOffer[] {
    if (!Array.isArray(raw)) return [];
    let out: DeclinedOffer[] = [];
    for (const entry of raw) {
      if (!isTextJSON(entry)) continue;
      if (typeof entry.code !== "string" || !isHexKey(entry.code)) continue;
      if (typeof entry.owner !== "string" || !isHexKey(entry.owner)) continue;
      out = holdDeclined(out, { code: entry.code, owner: entry.owner });
    }
    return out;
  }

  function loadAsks(raw: unknown): AskRecord[] {
    if (!Array.isArray(raw)) return [];
    const out: AskRecord[] = [];
    for (const a of raw as unknown[]) {
      if (!isTextJSON(a)) continue;
      if (typeof a.code !== "string" || !isHexKey(a.code)) continue;
      if (typeof a.owner !== "string" || !isHexKey(a.owner)) continue;
      if (
        a.status !== "waiting" &&
        a.status !== "declined" &&
        a.status !== "accepted" &&
        a.status !== "linkOff"
      )
        continue;
      const linkEnd = validLinkEnd(a.linkEnd);
      const linkProtocol = validLinkProtocol(a.linkProtocol);
      const linkAlbum = peerName(a.linkAlbum, "");
      const askedKeepAll = readKeepAll(a.keepAll);
      // Asks saved before peer protocol 5 kept the link's flat albumName/ownerName; dropped,
      // the Admin's phone sends the real ones on the next connection.
      const names =
        isTextJSON(a.names) &&
        typeof a.names.album === "string" &&
        typeof a.names.owner === "string"
          ? { album: peerName(a.names.album, ""), owner: peerName(a.names.owner, "") }
          : undefined;
      out.push({
        code: a.code,
        owner: a.owner,
        ...(names ? { names } : {}),
        askedAt: typeof a.askedAt === "number" ? a.askedAt : 0,
        status: a.status,
        ...(a.status === "linkOff" && isLinkOffWhy(a.why) ? { why: a.why } : {}),
        ...(a.closed === true ? { closed: true } : {}),
        ...(a.declinedEarlier === true ? { declinedEarlier: true } : {}),
        ...(typeof a.shareKey === "string" && isHexKey(a.shareKey) ? { shareKey: a.shareKey } : {}),
        ...(typeof a.replaces === "string" ? { replaces: a.replaces } : {}),
        ...(typeof a.replacedKey === "string" && isHexKey(a.replacedKey)
          ? { replacedKey: a.replacedKey }
          : {}),
        ...(typeof a.adminDrive === "string" && isHexKey(a.adminDrive)
          ? { adminDrive: a.adminDrive }
          : {}),
        ...(typeof a.keyring === "string" && isHexKey(a.keyring)
          ? { keyring: a.keyring.toLowerCase() }
          : {}),
        ...(isNoteText(a.note) ? { note: a.note } : {}),
        ...(isNoteText(a.helperNote) ? { helperNote: a.helperNote } : {}),
        ...(typeof a.answeredAt === "number" ? { answeredAt: a.answeredAt } : {}),
        ...(linkEnd === undefined ? {} : { linkEnd }),
        ...(linkProtocol === undefined ? {} : { linkProtocol }),
        ...(linkAlbum === "" ? {} : { linkAlbum }),
        ...(askedKeepAll ? { keepAll: askedKeepAll } : {}),
        ...(typeof a.sealedFor === "string" && isHexKey(a.sealedFor)
          ? { sealedFor: a.sealedFor }
          : {}),
      });
    }
    return out;
  }

  /** The last save failed, so the file still names what this phone used before: nothing that file names may be deleted. */
  let isSaveOwed = false;
  /** Clears that wait for the next save that works. */
  const waitingForSave = new Set<() => void>();
  let areNotesOwed = false;

  /** A saved folder as it goes to disk: unreadable album keys go back as they were while no key is held. */
  function withDamagedAlbumKeys<F extends { albumKeys?: AlbumKey[]; damagedAlbumKeys?: unknown }>(
    f: F,
  ): Omit<F, "damagedAlbumKeys"> & { albumKeys?: unknown } {
    const { damagedAlbumKeys, ...rest } = f;
    if (f.albumKeys?.length || damagedAlbumKeys === undefined) return rest;
    return { ...rest, albumKeys: damagedAlbumKeys };
  }

  /** Saves the state; false when it could not be written, and the file is then as it was. */
  function saveState(): boolean {
    servingMayHaveChanged();
    if (unopened) return false;
    helper.albumsMayHaveChanged();
    named.albumsMayHaveChanged();
    if (setupDone) computerAlbums.mayTellMore();
    try {
      savedState.save({ version: migrating ? 1 : STATE_VERSION, state });
      isSaveOwed = false;
      for (const resume of waitingForSave) resume();
      waitingForSave.clear();
    } catch (e) {
      isSaveOwed = true;
      const message = errMsg(e);
      console.error(`[justus] failed to persist state: ${message}`);
    }
    return !isSaveOwed;
  }

  /** Ends once the state as it is now is on disk; a write that failed is tried again with the next one. */
  async function stateSaved(): Promise<void> {
    while (isSaveOwed) await new Promise<void>((resolve) => waitingForSave.add(resolve));
  }

  /**
   * A drive's `/flags.json`: absent when the drive has none, failed when the
   * download times out, errors, or the text cannot be read.
   */
  async function readFlagsFile(d: Drive): Promise<FlagRead> {
    try {
      const state = await d.download(FLAGS_PATH, { timeoutMs: 5_000 });
      if (state === "missing") return { kind: "absent" };
      if (state === "timedOut") return { kind: "failed" };
      const text = await d.readSmall(FLAGS_PATH, MAX_PEER_JSON_BYTES, { timeoutMs: 5_000 });
      return text === undefined ? { kind: "failed" } : { kind: "text", text };
    } catch {
      return { kind: "failed" };
    }
  }

  /** Reads a small text record, or null when missing, unreadable, or larger
   * than the peer-record cap. */
  async function readText(
    drive: Drive,
    drivePath: string,
    opts?: { timeout: number },
  ): Promise<string | null> {
    return readRecord(drive, { path: drivePath, log, timeoutMs: opts?.timeout });
  }

  // --- Presence: which members this device can reach right now. -----------
  const lastSeenFile = createKeptJsonFile<[string, number][]>({
    dir: deps.storageDir,
    name: "presence.json",
    files: fs,
    paths: path,
    empty: [],
    fromJson: lastSeenFromJson,
    toJson: (lastSeen) => Object.fromEntries(lastSeen),
  });
  const presence = createPresence({ lastSeen: lastSeenFile.load() });

  function saveLastSeen() {
    try {
      lastSeenFile.save([...presence.lastSeen]);
    } catch (e) {
      console.error(`[justus] failed to persist presence: ${errMsg(e)}`);
    }
  }

  /** Tell the web layer who holds what may have changed: a friend's phone
   * connecting or dropping can change the holders line. */
  /** Fetches that wait for a phone that has the photo. */
  const holdersListeners = new Set<() => void>();
  function tellHoldersListeners(): void {
    for (const listener of [...holdersListeners]) listener();
  }

  function announceHolders() {
    tellHoldersListeners();
    const rt = activeRuntime();
    if (rt) deps.onChanged({ cause: "holders", folderId: rt.record.id });
  }

  /** Tell the web layer presence changed; it refreshes status only. */
  function announcePresence() {
    const rt = activeRuntime();
    if (rt) deps.onChanged({ cause: "presence", folderId: rt.record.id });
  }

  /** What a person in the album calls themselves now, else the name the album's lists have for them. */
  function nameOf(rt: FolderRuntime, key: string): string | undefined {
    return presence.names.get(key) ?? rt.memberNameCache.get(key) ?? rt.viewers[key]?.name;
  }

  /** Somebody's own name was read: the screens read the album again when they showed another one. */
  function tellNewName(rt: FolderRuntime, named: NamedMember): void {
    const { memberKey, name, before } = named;
    const shown = before ?? rt.memberNameCache.get(memberKey) ?? rt.viewers[memberKey]?.name;
    const wasShownOtherwise = shown !== undefined && shown !== name;
    if (closed || !wasShownOtherwise) return;
    deps.onChanged({ cause: "enroll", folderId: rt.record.id });
  }

  /** Learn peer keys for every member of every folder we hold. */
  async function resolveSwarmKeys(): Promise<boolean> {
    let learned = false;
    for (const rt of runtimes.values()) {
      const sources: DeviceSource[] = [...rt.memberDrives].map(([memberKey, drive]) => ({
        memberKey,
        drive,
      }));
      if (rt.record.role !== "creator")
        sources.push({ memberKey: adminKeyOf(rt), drive: rt.folderDrive });
      for (const key of Object.keys(rt.viewers)) {
        if (key === selfKeyOf(rt) || key === adminKeyOf(rt)) continue;
        if (rt.memberDrives.has(key) && !rt.keptAt.has(key)) continue;
        const open = viewerDeviceDrives.get(key);
        if (open) sources.push({ memberKey: key, drive: open.drive });
        else openViewerDevice(rt, key);
      }
      for (const entry of Object.values(rt.record.movingUnknown ?? {})) {
        if (entry.role !== "reader" || rt.memberDrives.has(entry.key)) continue;
        const open = viewerDeviceDrives.get(entry.key);
        if (open) sources.push({ memberKey: entry.key, drive: open.drive });
        else openViewerDevice(rt, entry.key);
      }
      learned =
        (await learnDevices(presence, {
          sources,
          timeoutMs: 1500,
          log,
          verify: (p) => deps.drives.verifyIdentity(p),
          onLearned: () => {
            tellWhoIsWho(rt);
            keepSoon(rt);
          },
          onNamed: (named) => tellNewName(rt, named),
        })) || learned;
    }
    for (const rt of runtimes.values()) {
      if (rt.record.role === "creator") await claimUnknownRemovals(rt);
    }
    if (learned && setupDone) {
      void writeListedNotes().catch(answerErr("notes"));
      // A phone shows its own note only to people it knows to be in the album.
      giveNotesToConnected();
    }
    for (const identity of claimUnknownMoving()) {
      void deliverMoveOffers(identity).catch(answerErr("moveOffer"));
    }
    await releaseViewerDevices();
    return learned;
  }

  /** Drops Viewer drives of people who are no longer a Viewer anywhere. */
  async function releaseViewerDevices() {
    const wanted = new Set<string>();
    for (const rt of runtimes.values()) {
      for (const key of Object.keys(rt.viewers)) wanted.add(key);
      for (const entry of Object.values(rt.record.movingUnknown ?? {})) wanted.add(entry.key);
    }
    for (const [key, { drive, off }] of [...viewerDeviceDrives]) {
      if (wanted.has(key)) continue;
      viewerDeviceDrives.delete(key);
      viewerAddAsks.delete(key);
      addAskLooks.delete(key);
      viewerDevices.delete(key);
      off();
      await deps.drives.release(drive).catch(() => {});
    }
  }

  /** Somebody in the album proved whose drive theirs is, so they can get its photos. */
  function tellWhoIsWho(runtime: FolderRuntime): void {
    if (closed || runtimes.get(runtime.record.id) !== runtime) return;
    keepHolders(runtime);
    tellWhatListsSay(runtime);
    servingMayHaveChanged();
  }

  /** Re-learn members' swarm keys and announce if any changed. Runs on every
   * connection and every drive change: a member approved after we connected,
   * or one that restarted with a new swarm key, only becomes known once its
   * `/device.json` replicates in. */
  function refreshPresence() {
    void resolveSwarmKeys()
      .then((learned) => {
        if (!learned) return;
        for (const rt of runtimes.values()) tellWhoIsWho(rt);
        saveLastSeen();
        announcePresence();
        announceHolders();
      })
      .catch((e) => console.error(`[justus] presence refresh failed: ${errMsg(e)}`));
  }

  // --- Who gets which drive (see albums/serving.ts). ----------------------
  /** Code of an ask to this phone's own drive for it, learned when its topic is served or its join starts. */
  const askDriveKeys = new Map<string, string>();
  const devicesFile = createKeptJsonFile({
    dir: deps.storageDir,
    name: "devices.json",
    files: fs,
    paths: path,
    empty: NO_DEVICES,
    fromJson: (parsed) =>
      devicesFromJson(parsed, {
        verify: (proof) => deps.drives.verifyIdentity(proof),
        self: ownDrive.key,
      }),
    toJson: devicesToJson,
  });
  /** Whose computers are whose: a computer gets what its person gets. */
  const devices = createDeviceMessages({
    ownIdentity: () => ownDrive.key,
    verify: (proof) => deps.drives.verifyIdentity(proof),
    sign: (message) => deps.drives.signAsIdentity(message),
    connections: openConnections,
    provenIdentity: verifiedIdentity,
    send: (conn, message) => network.sendAnswer(conn, message),
    kept: devicesFile,
    isKnown(phone) {
      const { person } = newPhones.whose(phone);
      if (person === ownDrive.key || person === ownPerson()) return true;
      // A new computer gave this person its word, and waits for the list that names it.
      if (lastWordOf(devices.trusted(), { identity: ownDrive.key })?.person === phone) return true;
      if (isFriendPerson(person)) return true;
      // Their other devices are blocked too, also while no album here has them. Computers do not count: they could make any number.
      const isPhone = phone === person || newPhones.phonesFor(person).includes(phone);
      if (isPhone && isTheirsBlocked(phone)) return true;
      return servingAlbums().some((album) => isPersonOf(album, { person }));
    },
    isClose: isClosePerson,
    mayHearAbout: mayHearAboutDevices,
    refusedPhones: () => newPhones.refused(),
    changed() {
      newPhones.mayDecide();
      peoplesDevicesChanged();
    },
    heardEarly: hearWaitingNotes,
    log,
  });
  /** Whether any phone of the person is a friend here: they can have become one with a new phone. */
  function isFriendPerson(person: string): boolean {
    return newPhones.phonesOf(person).some((phone) => deps.isFriend?.(phone) ?? false);
  }

  /** This device's person, or a friend. */
  function isClosePerson(phone: string): boolean {
    const { person } = newPhones.whose(phone);
    return person === ownPerson() || isFriendPerson(person);
  }

  const newPhonesFile = createKeptJsonFile({
    dir: deps.storageDir,
    name: "new-phones.json",
    files: fs,
    paths: path,
    empty: NO_NEW_PHONES,
    fromJson: (parsed) =>
      newPhonesFromJson(parsed, { verify: (proof) => deps.drives.verifyIdentity(proof) }),
    toJson: newPhonesToJson,
  });
  /** Which new phone stands for which lost one. */
  const newPhones = createNewPhoneMessages({
    ownIdentity: () => ownDrive.key,
    verify: (proof) => deps.drives.verifyIdentity(proof),
    sign: (message) => deps.drives.signAsIdentity(message),
    connections: openConnections,
    provenIdentity: verifiedIdentity,
    send: (conn, message) => network.sendAnswer(conn, message),
    kept: newPhonesFile,
    computers: {
      relationTo: (options) => relationTo(devices.known(), options),
      hasList: (phone) => (devices.known()[phone]?.lists.length ?? 0) > 0,
      isOnList: (options) => isOnList(devices.known(), options),
      isShutOutBy: ({ person, identity }) =>
        devices.known()[person]?.shutOut.includes(identity) ?? false,
    },
    baseOf: devices.whose,
    isClose: (phone) => isClosePerson(phone),
    isPerson(phone) {
      if (phone === ownPerson() || deps.isFriend?.(phone)) return true;
      return servingAlbums().some((album) => isPersonOf(album, { person: phone }));
    },
    mayHearAbout: mayHearAboutDevices,
    changed: peoplesDevicesChanged,
    now: () => Date.now(),
    log,
  });

  /** Whose device is whose is different now, by a list of computers or by a new phone. */
  function peoplesDevicesChanged(): void {
    holdNewlyBlocked();
    cutOffRemoved();
    servingMayHaveChanged();
    computers.devicesChanged();
    phoneCodes.mayGoOn();
    computersMove.mayMove();
    computerAlbums.mayTellMore();
    settlePlaces();
    hearWaitingNotes();
    giveNotesToConnected();
    reviewAdmins();
    friendLinks.peopleChanged();
    // The helper can be a computer that was just shut out.
    named.albumsMayHaveChanged();
    helper.albumsMayHaveChanged();
  }

  /** On a computer that belongs to somebody, and on nothing else: whose phone it is, also after it was shut out. */
  function isSomebodysComputer(): boolean {
    return devices.whose(ownDrive.key).person !== ownDrive.key;
  }

  /** Whether the album is on this computer for its person. One given to a new phone is the person's own there. */
  function isKeptForPerson(record: FolderRecord): boolean {
    // Not by whose computer it is: the person's phone, put back from an old copy, can lack it for a while.
    return record.ofPerson !== undefined && ownNamings().length === 0;
  }

  /** New phone: whether the album came back, and nobody decided yet that this is the person's phone. */
  function mayOnlyLook(record: FolderRecord): boolean {
    return record.ofPerson !== undefined && ownNamings().length > 0 && !tookThePlace();
  }

  /** Whose device it is: a computer's person, and for a new phone the person whose old phone it replaces. */
  function whoseDevice(identity: string): Whose {
    return newPhones.whose(identity);
  }

  /** Whom a drive in an album counts for: a new phone's for its person. A computer that was let in by itself is nobody else there. */
  function personOnLists(identity: string): string {
    return newPhones.stateOf(identity) === undefined ? identity : whoseDevice(identity).person;
  }

  /** Also when the person of the device is not known here yet, by their word for it. */
  function personShownBy(identity: string): string {
    const { person } = whoseDevice(identity);
    return person === identity ? devices.personOf(identity) : person;
  }

  /** Whose device this one is: on a phone, its own. */
  function ownPerson(): string {
    return whoseDevice(ownDrive.key).person;
  }

  interface AboutPersonOptions {
    person: string;
  }

  /** Whether the person is one of the album's people, or was: who went out takes their computers with them. */
  function isPersonOf(album: ServingAlbum, options: AboutPersonOptions): boolean {
    const phones = newPhones.phonesOf(options.person);
    return !album.isPutAway && isAbout(album.serving, { ...options, phones });
  }

  /** A computer that was shut out is a stranger too. */
  function isDeviceBlocked(identity: string): boolean {
    return whoseDevice(identity).isShutOut || isTheirsBlocked(identity);
  }

  /** The device, its person, their phones, and whose computer it was: they can take it off their list. */
  function identitiesOfPerson(identity: string): string[] {
    const { person, formerly = [] } = whoseDevice(identity);
    const people = [person, ...formerly];
    const phones = people.flatMap((each) => {
      return [...newPhones.phonesFor(each), ...newPhones.phonesThatBroke(each)];
    });
    return [...new Set([identity, ...people, ...phones])];
  }

  /** Whether the person of the device is blocked, by any of their phones. */
  function isTheirsBlocked(identity: string): boolean {
    return identitiesOfPerson(identity).some((each) => deps.isBlocked?.(each) ?? false);
  }

  function mayHearAboutDevices(identity: string, options: AboutPersonOptions): boolean {
    // News about a new phone is news about the person it stands for.
    const { person } = whoseDevice(options.person);
    const { person: theirs, isShutOut } = whoseDevice(identity);
    // A computer that was shut out hears so, and nothing more. So does a phone that was replaced or refused.
    if (theirs === person) return !isTheirsBlocked(person);
    if (isShutOut || isDeviceBlocked(identity)) return false;
    if (person === ownPerson() && isFriendPerson(theirs)) return true;
    return servingAlbums().some((album) => {
      if (album.isPutAway) return false;
      const isOwn = person === ownPerson();
      // They may have to learn who this device's person is before they can say who they are. Nobody else's news goes to somebody this phone does not know.
      const isSomebodyUnknown = isOwn && album.unknownHolders.size > 0;
      const isWithThem = mayBeInAlbum(identity, { album: album.serving, isSomebodyUnknown });
      return isWithThem && (isOwn || isPersonOf(album, { person }));
    });
  }

  const serving = createServing({
    ownDriveKey: () => ownDrive.key,
    askDriveKeys: () =>
      state.asks.flatMap(({ code, status }) => {
        const key = askDriveKeys.get(code);
        return status === "waiting" && key !== undefined ? [key] : [];
      }),
    albums: servingAlbums,
    discoveryKeyOf: (key) => deps.drives.discoveryKeyOf(key),
    driveOfCore: (core) => deps.drives.driveOfCore(core),
    isRefusedDrive,
    phoneNow: (identity) => newPhones.phoneNow(identity),
    isHolder: (identity, { drive }) => holderAnywhere(drive) === identity,
    personOf: (identity) => whoseDevice(identity).person,
    formerlyOf: (identity) => whoseDevice(identity).formerly ?? [],
    servingChanged: (identity) => network.servingChanged(identity),
    log,
  });
  const stopHearingPlaced = deps.drives.onDrivePlaced((_drive, { isMoved }) => {
    if (isMoved && !closed) serving.lookAgain();
    else servingMayHaveChanged();
  });

  /** What a peer may get can be different now. Without an identity: for everybody. */
  function servingMayHaveChanged(identity?: string) {
    if (!closed) serving.mayHaveChanged(identity);
    tellOfDevices();
    recheckPictures();
    lookAtUnsureOffers();
  }

  /** Who shares what with whom changed: some may hear of devices they did not hear of. */
  function tellOfDevices(): void {
    if (!setupDone) return;
    devices.mayTellMore();
    newPhones.mayTellMore();
    albumPlaces.mayTellMore();
    adminTeller.mayTellMore();
  }

  function cutOffRemoved() {
    if (!closed) serving.cutOffRemoved();
    recheckPictures();
  }

  /** Re-derives who sees our picture and whom we keep. No-op before start or after close, and
   * sends nothing when no relation changed. */
  function recheckPictures(): void {
    if (!pictureSharing || !picturesReady || closed) return;
    albumsForPictures = albumsWithPictures();
    pictureSharing.recheck();
    albumsForPictures = undefined;
  }

  function servingOptionsOf(rt: FolderRuntime | undefined): ServingAlbumOptions {
    return {
      lists: rt?.servingLists,
      openDrives: rt
        ? [...rt.memberDrives.keys(), ...(rt.askedDrives ?? []), ...comingAdminDrives(rt)]
        : [],
      adminDrive: rt && adminKeyOf(rt),
      selfDrive: rt && selfKeyOf(rt),
      ownKeyring: rt && ownKeyringKeys.get(rt.record.id),
      identityOf: (key) => presence.identities.get(key),
      whose: whoseDevice,
      phonesOf: newPhones.phonesFor,
      ...(rt && isStaying(rt) && !isNotedOut(rt) ? { self: ownPerson() } : {}),
    };
  }

  interface KeepLeftDrivesOptions {
    /** The lists read before the ones that were read just now. */
    before: ServingLists | undefined;
  }

  /** Before the holders are saved, as those of the drives that left are forgotten then. */
  function keepLeftDrives(rt: FolderRuntime, options: KeepLeftDrivesOptions): void {
    const { kind, leftDrives = [] } = rt.record;
    if (kind !== "originals") return;
    const listed = leftDrivesOf(rt.record, { ...servingOptionsOf(rt), ...options });
    const left = listed.filter((key) => !isRefusedDrive(key));
    if (left.join() === leftDrives.join()) return;
    patchRecord(rt, { leftDrives: left.length > 0 ? left : undefined });
  }

  /** Saves whose drives the listed ones are, for after a restart. */
  function keepHolders(rt: FolderRuntime): void {
    const holders = holdersOf(rt.record, servingOptionsOf(rt));
    if (JSON.stringify(holders) === JSON.stringify(rt.record.holders ?? {})) return;
    const going = rt.record.moveOwed ?? [];
    const outOwed = withOutsOwed(rt, holdersReplaced(rt.record, { holders, going }));
    // One save: a phone stopped here still knows whose "out" to sign.
    patchRecord(rt, { holders, outOwed });
    if (outOwed) void learnRemoved().catch(answerErr("notes"));
  }

  /** Saves what one person's machine makes of the news. */
  function tell(runtime: FolderRuntime, options: TellOptions): void {
    keepStandings(runtime, tellPerson(standingsIn(runtime.record), options));
  }

  /** Tells everybody's machine what the lists read last say about them. */
  function tellWhatListsSay(runtime: FolderRuntime): void {
    const { record } = runtime;
    const news = listsNewsOf(record, servingOptionsOf(runtime));
    if (news === undefined) return;
    const { [ownDrive.key]: _own, ...others } = standingsIn(record);
    keepStandings(runtime, tellLists(others, news));
  }

  function keepStandings(runtime: FolderRuntime, standings: Standings): void {
    if (JSON.stringify(standings) === JSON.stringify(runtime.record.standings)) return;
    patchRecord(runtime, { standings });
  }

  /** Admin: this person is on the lists. */
  function tellSeated(runtime: FolderRuntime, options: { identity: string; key: string }): void {
    const { identity, key } = options;
    const before = standingsIn(runtime.record);
    const back = tellPerson(before, { identity, news: { type: "removeTakenBack" } });
    const seat = { key, role: runtime.viewers[key] ? "reader" : "member" } as const;
    const isStarted = back[identity]?.name === "lettingIn" || back[identity]?.name === "inAlbum";
    const started = isStarted
      ? back
      : tellPerson(back, { identity, news: { type: "acceptStarted", payload: seat } });
    keepStandings(runtime, tellPerson(started, { identity, news: { type: "seated" } }));
    keepAskHolder(runtime, { identity, key });
  }

  interface AskHolderOptions {
    /** Who asked. */
    identity: string;
    /** The drive they asked with. */
    key: string;
  }

  /** Admin: their ask says whose drive it is, before the drive itself can be read. */
  function keepAskHolder(runtime: FolderRuntime, options: AskHolderOptions): void {
    const { identity, key } = options;
    // An ask is made with a drive of its own, so one that names a drive of another album here is false.
    const isInAnother = servingAlbums().some(
      ({ shareKey, drives }) => shareKey !== runtime.record.shareKey && drives.has(key),
    );
    if (isInAnother) return;
    patchRecord(runtime, { holders: { ...runtime.record.holders, [key]: identity } });
  }

  /** Admin: `rt`'s owed "out" notes with those of `identities` added. */
  function withOutsOwed(rt: FolderRuntime, identities: readonly string[]): string[] | undefined {
    const { role, outOwed = [] } = rt.record;
    if (role !== "creator") return undefined;
    const added = identities.filter((identity) => identity !== ownDrive.key);
    const all = [...new Set([...outOwed, ...added])];
    return all.length > 0 ? all : undefined;
  }

  function dropOutOwed(runtime: FolderRuntime, options: { identity: string }): void {
    const owed = (runtime.record.outOwed ?? []).filter((each) => each !== options.identity);
    patchRecord(runtime, { outOwed: owed.length > 0 ? owed : undefined });
  }

  deleteOldLists({ fs, storageDir: deps.storageDir });
  const unreadNotes = createUnreadNotes({ clock: createRealClock(), look: lookAtNoteAgain });

  const formats = createFormats({
    fs,
    clock: createRealClock(),
    storageDir: deps.storageDir,
    cacheDir: deps.cacheDir,
    appVersion,
    convert: deps.convert,
    hasRoom: (bytes) => (freeBytesIn(fs, deps.storageDir) ?? Infinity) >= bytes + SPARE_BYTES,
    onCannotShow({ folderId, id }) {
      const original = { id, state: "cannotShow" as const };
      if (!closed) deps.onChanged({ cause: "original", folderId, original });
    },
  });

  /** Album id to this phone's own drive with the note that it left. */
  const goneSelfDrives = new Map<string, string>();
  /** Album id to this phone's own keyring drive for it. */
  const ownKeyringKeys = new Map<string, string>();

  function servingAlbums(): ServingAlbum[] {
    const held = state.folders.map((saved) => {
      const rt = runtimes.get(saved.id);
      return servingAlbumOf(rt?.record ?? saved, servingOptionsOf(rt));
    });
    const gone = state.gone.map(({ id, shareKey, admin, people, drives, toMeet }) =>
      servingAlbumOf(
        {
          id,
          shareKey,
          role: "reader",
          isPutAway: true,
          pastKeys: drives,
          invite: { owner: admin },
          ...(toMeet ? { standings: toMeet.standings } : { people }),
        },
        {
          // This phone put the album away: there are no lists left to look for.
          ...servingOptionsOf(undefined),
          lists: NO_LISTS,
          selfDrive: goneSelfDrives.get(id),
        },
      ),
    );
    const saved = [...held, ...gone];
    const joining = { saved, whose: whoseDevice, phonesOf: newPhones.phonesFor };
    const asked = state.asks.flatMap((ask) => {
      if (ask.status !== "accepted" || ask.shareKey === undefined) return [];
      const { code, owner, shareKey, keyring, adminDrive, helperNote } = ask;
      const answer = { code, owner, shareKey, keyring, adminDrive, helperNote };
      return [joiningAlbumOf({ ...answer, askDrive: askDriveKeys.get(code) }, joining)];
    });
    return [...saved, ...asked];
  }

  function servingAlbum(rt: FolderRuntime): ServingAlbum | undefined {
    return servingAlbums().find(({ id }) => id === rt.record.id);
  }

  /** `watchDrive` stops for an album that is not shown, and a Remove must be heard there too. Ends with `endRuntime`. */
  function watchServing(rt: FolderRuntime): void {
    const drive = rt.folderDrive;
    // A reading that was under way when the album ended must not start it again.
    if (closed || runtimes.get(rt.record.id) !== rt) return;
    if (rt.servingWatch?.drive === drive) return;
    rt.servingWatch?.stop();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let again: ReturnType<typeof setTimeout> | undefined;
    let isStopped = false;
    function noteWrites(): void {
      if (rt.record.role !== "creator") return;
      void noteListsWritten(rt).catch(answerErr("listsWritten"));
    }
    noteWrites();
    const off = drive.onChange(() => {
      noteWrites();
      timer ??= setTimeout(() => {
        timer = undefined;
        if (runtimes.get(rt.record.id) !== rt) return rt.servingWatch?.stop();
        void refreshServing(rt);
        catchUpMembers(rt);
      }, 400);
    });
    function readAgainLater(): void {
      clearTimeout(again);
      // A read can end after the store closed or the album went.
      if (isStopped) return;
      again = setTimeout(() => {
        if (runtimes.get(rt.record.id) !== rt) return rt.servingWatch?.stop();
        // Only a phone that is connected can have the rest.
        if (drive.stats().peers === 0) return readAgainLater();
        void refreshServing(rt);
      }, LISTS_AGAIN_MS);
    }
    rt.servingWatch = {
      drive,
      readAgainLater,
      stop() {
        clearTimeout(timer);
        clearTimeout(again);
        isStopped = true;
        off();
      },
    };
  }

  /** The album is not on this phone any more, or is opened anew. An archived one is not ended. */
  function endRuntime(id: string): void {
    runtimes.get(id)?.servingWatch?.stop();
    runtimes.delete(id);
  }

  /** Reads who is in the album and who was removed. Never throws. */
  async function refreshServing(rt: FolderRuntime): Promise<void> {
    watchServing(rt);
    const read = (rt.servingReads ?? 0) + 1;
    rt.servingReads = read;
    const lists = await readServingLists(rt.folderDrive, {
      log,
      timeoutMs: 2_000,
      before: rt.servingLists,
    });
    if (rt.servingReads !== read) return;
    const before = rt.servingLists;
    const listed = peopleListed(before);
    rt.servingLists = lists;
    // The bytes of a list can arrive after the change that names them, and nothing tells that they did.
    if (!lists.areNewest || !lists.isRemovedNewest) rt.servingWatch?.readAgainLater();
    // A computer counts what it lacks only with both lists.
    if (lists.areNewest && before?.areNewest !== true) keepSoon(rt);
    keepLeftDrives(rt, { before });
    keepHolders(rt);
    takeOwnPlace(rt);
    demoteIfListed(rt);
    upgradeIfListed(rt, { before });
    void dropRefusedPhones(rt).catch(answerErr("refusedPhone"));
    tellWhatListsSay(rt);
    cutOffRemoved();
    servingMayHaveChanged();
    // Somebody connected can be in the album now, and gets this phone's note.
    if (peopleListed(lists) !== listed) giveNotesToConnected();
    helper.albumsMayHaveChanged();
  }

  /** The watcher can have looked while only the older Viewers list was here. */
  function demoteIfListed(rt: FolderRuntime): void {
    const { areNewest, viewers } = rt.servingLists ?? {};
    if (!areNewest || rt.record.role !== "member" || !viewers?.includes(selfKeyOf(rt))) return;
    void becomeViewerNow(rt).catch(answerErr("role"));
  }

  async function becomeViewerNow(rt: FolderRuntime): Promise<void> {
    await refreshViewers(rt);
    await becomeViewerIfListed(rt);
    // Opens this phone's own photos as they were until now.
    await refreshMembersFor(rt);
    armFolderWatchers(rt);
    deps.onChanged({ cause: "enroll", folderId: rt.record.id });
  }

  interface UpgradeOptions {
    /** The lists as read before. */
    before: ServingLists | undefined;
  }

  /** The watcher looks when the list changes, and can read the older one: the new bytes may come later. */
  function upgradeIfListed(rt: FolderRuntime, options: UpgradeOptions): void {
    const self = selfKeyOf(rt);
    if (rt.record.role !== "reader" || !rt.servingLists?.members?.includes(self)) return;
    // By now this phone can be off the Viewers it knows, and it is told only as one of them.
    if (options.before?.viewers?.includes(self)) rt.upgradingViewer = true;
    void upgradePendingRole(rt).catch(answerErr("role"));
  }

  function onPeerEvent(e: PeerEvent) {
    if (e.type === "proven") {
      const signer = conns.get(e.conn);
      if (signer) signer.signedAs = e.identity;
      pictureSharing?.proven({ conn: e.conn, identity: e.identity });
    } else if (e.type === "picture") {
      receivePicture({ conn: e.conn, picture: e.picture });
    } else if (e.type === "connected") {
      conns.set(e.conn, {
        noiseKey: e.peerKey,
        openedAt: Date.now(),
        initiator: e.initiator,
        sent: new Set(),
        waiting: noneWaiting(),
      });
      onPeerUp(e.peerKey);
    } else if (e.type === "version") {
      onPeerVersion(e.conn, e.protocol);
    } else if (e.type === "identified") {
      onPeerIdentity(e.identityKey, e.conn);
    } else if (e.type === "answer") {
      onChannelMessage(e.conn, e.value);
    } else if (e.type === "disconnected") {
      pictureSharing?.closed(e.conn);
      const identity = conns.get(e.conn)?.identityKey;
      conns.delete(e.conn);
      helper.forget(e.conn);
      named.forget(e.conn);
      // A greeting is only a claim, so one that has not greeted yet may be this person too.
      const mayBeHere = [...conns.values()].some((c) => (c.identityKey ?? identity) === identity);
      if (identity && !mayBeHere) {
        serving.forget(identity);
        computers.presenceChanged(identity);
      }
      onPeerDown(e.peerKey);
    }
  }

  /**
   * Nothing is acted on before the proof. What is lost with a closed connection comes again on the next one, which
   * the swarm opens by itself: a sender goes by connection in what it told, and starts anew at each greeting.
   */
  function onChannelMessage(connId: number, value: unknown): void {
    const c = conns.get(connId);
    if (!c) return;
    // What came before goes first.
    const isNext = c.waiting.texts.length === 0;
    if (c.refused || (isProvenConn(c) && isNext)) {
      hearMessage(connId, value);
      return;
    }
    addWaiting(c.waiting, value);
    const flooding = overWaitingLimit(conns, { isKnown: isSomebodyKnown });
    if (flooding !== undefined) closeFlooding(flooding);
    if (c.waiting.texts.length !== 1) return;
    void verifiedIdentity(connId)
      .catch(answerErr("waiting"))
      .then(() => hearWaiting(connId))
      .catch(answerErr("waiting"));
  }

  /** Whether this phone has something to do with them: one of its own person, a friend, somebody it asked, or in one of its albums. */
  function isSomebodyKnown(identity: string): boolean {
    if (isClosePerson(identity) || state.asks.some(({ owner }) => owner === identity)) return true;
    return servingAlbums().some(({ serving }) => decideServing(identity, serving).isServed);
  }

  function isProvenConn(c: { identityKey?: string; verifiedAs?: string }): boolean {
    return c.verifiedAs !== undefined && c.verifiedAs === c.identityKey;
  }

  function hearMessage(connId: number, value: unknown): void {
    if (isFriendMessageShape(value)) {
      void onFriendMessage(connId, value).catch(answerErr("friend"));
    } else {
      void onAnswerMessage(connId, value).catch(answerErr("answer"));
    }
  }

  function hearWaiting(connId: number): void {
    const c = conns.get(connId);
    if (!c) return;
    if (isProvenConn(c)) {
      for (const message of takeWaiting(c.waiting)) hearMessage(connId, message);
      return;
    }
    log("answer.ignored", { conn: connId, reason: "unverified", n: c.waiting.texts.length });
    c.waiting = noneWaiting();
  }

  function closeFlooding(connId: number): void {
    const c = conns.get(connId);
    if (!c) return;
    log("answer.flood", { conn: connId, n: c.waiting.texts.length });
    c.waiting = noneWaiting();
    network.drop(connId);
  }

  function onPeerUp(peerKey: string) {
    unreadNotes.lookNow();
    for (const rt of runtimes.values()) catchUpMembers(rt);
    peerConnected(presence, { peerKey, log });
    for (const rt of runtimes.values()) if (hasPeer(rt, peerKey)) keepSoon(rt);
    announcePresence();
    announceHolders();
    refreshPresence();
  }

  /** Whether somebody in the album is known to use `peerKey`. */
  function hasPeer(rt: FolderRuntime, peerKey: string): boolean {
    const people = [adminKeyOf(rt), ...rt.memberDrives.keys(), ...Object.keys(rt.viewers)];
    return people.some((key) => presence.peerKeys.get(key) === peerKey);
  }

  function onPeerDown(peerKey: string) {
    const down = peerDisconnected(presence, { peerKey, now: Date.now(), log });
    if (down === "still-connected") return;
    if (down === "member-down") {
      saveLastSeen();
      announceStillToDrop(peerKey);
    }
    announcePresence();
    announceHolders();
  }

  /** Admin: a phone that still has a deleted album went off, so Your albums names it now. */
  function announceStillToDrop(peerKey: string) {
    for (const album of state.gone) {
      const keys = Object.keys(album.toDrop ?? {});
      if (keys.some((key) => presence.peerKeys.get(key) === peerKey)) {
        deps.onChanged({ cause: "remove", folderId: album.id });
      }
    }
  }

  async function readDeviceName(drive: Drive, options?: { timeout: number }): Promise<string> {
    return parseDeviceName(await readText(drive, DRIVE_PATH_DEVICE, options));
  }

  /** The Admin's name as their phone publishes it, or undefined when unknown. */
  async function adminNameOf(rt: FolderRuntime): Promise<string | undefined> {
    try {
      const name = await withTimeout(readDeviceName(rt.folderDrive), 2_000);
      return name === undefined || name === "Unknown device" ? undefined : name;
    } catch {
      return undefined;
    }
  }

  /** Tells the screen this phone's role changed. */
  function roleChangePush(
    rt: FolderRuntime,
    from: ChangedRole | "creator",
    to: ChangedRole | "creator",
    adminName: string | undefined,
  ) {
    log("role.changed", { folder: short(rt.record.id), from, to });
    deps.onChanged({
      cause: "role",
      folderId: rt.record.id,
      role: { from, to, albumName: rt.record.name, ...(adminName ? { adminName } : {}) },
    });
  }

  /** The swarm's noise public key. Swarm connections identify a peer by this
   * key, not by its drive key, so each device publishes it in `/device.json`
   * and peers use it to tell which member a connection belongs to. */
  function ownSwarmKey(): string | undefined {
    return network.peerKey() || undefined;
  }

  /** This phone's X-Wing key for `/device.json`, or nothing when it cannot be read. */
  async function xwingField(): Promise<{ [DRIVE_FIELD_XWING]?: string }> {
    const [keyErr, key] = await deps.drives.xwingPublicKey();
    if (keyErr) {
      log("error", { where: "xwing.key", err: keyErr.message });
      return {};
    }
    return { [DRIVE_FIELD_XWING]: key };
  }

  /** The record this phone writes into a drive. With `driveKey`, it carries this
   * phone's identity signature for that drive. Without, it is unsigned. */
  async function deviceJson(name: string, driveKey?: string): Promise<Buffer> {
    const base = {
      name,
      swarmKey: ownSwarmKey(),
      identityKey: ownDrive.key,
      ...(await xwingField()),
    };
    if (driveKey === undefined) {
      const [boxErr, boxKey] = await deps.drives.boxPublicKey();
      if (boxErr) {
        log("error", { where: "box.key", err: boxErr.message });
        return Buffer.from(JSON.stringify(base));
      }
      return Buffer.from(JSON.stringify({ ...base, [DRIVE_FIELD_BOX]: boxKey }));
    }
    const [signErr, signed] = await deps.drives.signAsIdentity(identityMessage(driveKey));
    if (signErr) return Buffer.from(JSON.stringify(base));
    return Buffer.from(
      JSON.stringify({
        ...base,
        identityPublicKey: signed.publicKey,
        identitySig: signed.signature,
      }),
    );
  }

  async function ensureOwnDriveIdentity() {
    const text = await readText(ownDrive, DRIVE_PATH_DEVICE);
    // The swarm key is random per boot, so rewrite whenever it differs.
    if (text === null || !text.includes(`"swarmKey":"${ownSwarmKey()}"`)) {
      await ownDrive.put(DRIVE_PATH_DEVICE, await deviceJson(state.name));
    }
  }

  function watchDrive(drive: Drive, folderId: string, label: string, cause: PhotoChangedCause) {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const handler = () => {
      log("drive.change", {
        drive: short(drive.key),
        length: drive.stats().length,
        folder: short(folderId),
      });
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const rt = runtimes.get(folderId);
        // A member whose join was approved since we last ran is now a member —
        // re-read the registry and upgrade reader → member in-session (issue
        // #52) instead of waiting for a restart.
        if (rt && rt.record.role !== "creator") void resumeReturn(rt).catch(answerErr("return"));
        if (rt && rt.record.role === "reader") {
          // Best-effort background upgrade; never block the watcher. Guard the
          // promise so a rejection (e.g. registry read failing) can't become an
          // unhandled rejection that crashes the process.
          void upgradePendingRole(rt).catch((e) =>
            log("error", { where: "upgradePendingRole", folder: short(folderId), err: errText(e) }),
          );
        }
        // The Admin's drive changed (or first replicated in after we joined
        // with only the invite's name): take the album name from it.
        if (rt && drive === rt.folderDrive) {
          void refreshFormer(rt).catch((e) =>
            log("error", { where: "refreshFormer", err: errText(e) }),
          );
          void refreshViewers(rt)
            .then(async (viewersChanged) => {
              const changed = viewersChanged || (await refreshEarlier(rt));
              if (!changed) return;
              if (rt.record.role !== "creator") {
                await becomeViewerIfListed(rt);
                await refreshMembersFor(rt);
                armFolderWatchers(rt);
              }
              deps.onChanged({ cause: "enroll", folderId });
            })
            .catch((e) =>
              log("error", { where: "refreshViewers", folder: short(folderId), err: errText(e) }),
            );
          void refreshAlbumName(rt).catch((e) =>
            log("error", { where: "refreshAlbumName", folder: short(folderId), err: errText(e) }),
          );
        }
        // The Admin's drive may now hand the album to another phone, or to this one.
        if (rt && drive === rt.folderDrive && rt.record.role !== "creator") {
          void noteWhoJoined(rt).catch((e) =>
            log("error", { where: "noteWhoJoined", folder: short(folderId), err: errText(e) }),
          );
          void notePutAway(rt).catch((e) =>
            log("error", { where: "notePutAway", folder: short(folderId), err: errText(e) }),
          );
        }
        // Any drive's change: the next Admin's lists may arrive after the note that names them.
        if (rt && rt.record.role !== "creator") {
          void advanceAdmin(rt).catch((e) =>
            log("error", { where: "advanceAdmin", folder: short(folderId), err: errText(e) }),
          );
        }
        // The lost phone's lists may name somebody the copy of them did not.
        if (rt && rt.record.takeovers?.at(-1)?.word.said.from === label) {
          void takeMissedPeople(rt).catch(answerErr("missed"));
        }
        // The Admin's drive may now carry the delete note.
        if (rt && drive === rt.folderDrive && rt.record.role !== "creator") {
          void checkDeleteNote(rt, 2_000).catch((e) =>
            log("error", { where: "checkDeleteNote", folder: short(folderId), err: errText(e) }),
          );
        }
        // The Admin's drive may now say this phone was removed.
        if (rt && drive === rt.folderDrive && rt.record.role !== "creator") {
          void checkRemovedNote(rt, 2_000).catch((e) =>
            log("error", { where: "checkRemovedNote", folder: short(folderId), err: errText(e) }),
          );
        }
        // A member's drive may now carry the note that they left.
        if (rt && rt.record.role === "creator" && rt.memberDrives.get(label) === drive) {
          void dropMemberWhoLeft(rt, label).catch((e) =>
            log("error", { where: "dropMemberWhoLeft", folder: short(folderId), err: errText(e) }),
          );
        }
        // A Collaborator's new drive may now hold what their old one did.
        if (rt && rt.record.role === "creator" && (rt.record.earlier ?? []).length > 0) {
          void dropCaughtUpEarlier(rt)
            .then(async (dropped) => {
              if (dropped) await refreshMembersFor(rt);
            })
            .catch((e) =>
              log("error", {
                where: "dropCaughtUpEarlier",
                folder: short(folderId),
                err: errText(e),
              }),
            );
        }
        if (rt) void dropIn(rt);
        if (rt) void clearCopiedEarlier(rt);
        if (rt && drive === rt.folderDrive) catchUpMembers(rt);
        if (rt && drive !== rt.selfDrive) {
          void refreshHeld(rt, drive.key, drive).catch((e) =>
            log("error", { where: "refreshHeld", err: errText(e) }),
          );
        }
        refreshPresence();
        // A member's `/flags.json` may have changed: the Admin's list is read live, so tell the UI to ask again.
        if (rt && rt.record.role === "creator" && rt.memberDrives.get(label) === drive) {
          deps.onChanged({ cause: "flags", folderId });
        }
        // Drive metadata changed locally or via replication — the gallery is
        // derived, so a refresh always suffices.
        deps.onChanged({ cause, folderId, memberKey: label });
        // Not for this phone's own drive: a pass writes its held marks there, and would start the next one.
        if (rt && drive !== rt.selfDrive) keepSoon(rt);
      }, 400);
    };
    const off = drive.onChange(handler);
    const remove = () => {
      off();
      if (timer) clearTimeout(timer);
    };
    const rt = runtimes.get(folderId);
    rt?.watcherRemoves.add(remove);
  }

  function armFolderWatchers(rt: FolderRuntime) {
    void dropIn(rt);
    void clearCopiedEarlier(rt);
    void startHolding(rt).catch((e) => log("error", { where: "startHolding", err: errText(e) }));
    for (const remove of rt.watcherRemoves) {
      try {
        remove();
      } catch {
        // already removed
      }
    }
    rt.watcherRemoves.clear();
    watchDrive(
      rt.folderDrive,
      rt.record.id,
      rt.folderDrive.key,
      rt.record.role === "creator" ? "enroll" : "add",
    );
    // A creator's own drive *is* the folder drive; watching it twice would
    // push every change twice.
    if (rt.selfDrive && rt.selfDrive !== rt.folderDrive) {
      watchDrive(rt.selfDrive, rt.record.id, rt.selfDrive.key, "enroll");
    }
    for (const [key, drive] of rt.memberDrives) {
      if (rt.keptAt.has(key)) continue;
      watchDrive(drive, rt.record.id, key, "add");
    }
    // Arming drops a change still waiting to be read, which may have been the note of a new Admin.
    if (rt.record.role !== "creator") void advanceAdmin(rt).catch(answerErr("advance"));
  }

  /** Networking held back while the identity drive is not clean. Each call
   * waits in order and runs once `replayHeld` finds the drive clean. */
  const heldNetwork: Array<() => void> = [];
  /** Set by `settleIdentity` when the identity drive lists a path it should not. */
  let identityOddPaths = false;
  /** Albums moved off the identity drive this session; joined once it is clean. */
  const movedAlbumKeys: string[] = [];

  /** True while the identity drive still needs work, so nothing may go on the network. */
  function identityDirty(): boolean {
    if (!ownDrive) return true;
    if (state.identityClearOwed === true || state.identityChecked !== true) return true;
    return identityOddPaths;
  }

  /** Runs `run` now, or holds it until the identity drive is clean. */
  function whenClean(run: () => void): void {
    if (identityDirty()) heldNetwork.push(run);
    else run();
  }

  function replayHeld(): void {
    for (const run of heldNetwork.splice(0)) run();
  }

  /** Joins a topic; serves it unless told otherwise. */
  function joinTopic(topic: Buffer, opts?: { server?: boolean }) {
    whenClean(() => network.join(hex(topic), { server: opts?.server !== false }));
  }

  function leaveTopic(keyHex: string) {
    network.leave(keyHex);
  }

  /** Watches the topic: looks it up again whenever the drive has no peer. */
  function rediscover(topic: Buffer, drive: Drive) {
    whenClean(() =>
      network.findPeers(hex(topic), () => drive.stats().peers > 0, {
        drive: drive.key,
        peers: () => drive.stats().peers,
      }),
    );
  }

  interface KeysStartingWithOptions {
    first: Uint8Array | undefined;
  }

  /** The album's keys with the one its drives use first, since `albumKeys[0]` opens them. */
  function keysStartingWith(
    keys: readonly AlbumKey[],
    options: KeysStartingWithOptions,
  ): AlbumKey[] {
    const firstHex = options.first ? Buffer.from(options.first).toString("hex") : undefined;
    const front = keys.filter((k) => k.key.toLowerCase() === firstHex);
    return parseAlbumKeys([...front, ...keys.filter((k) => k.key.toLowerCase() !== firstHex)]);
  }

  /** The key a drive of this album opens with: the newest for its current drives; for an earlier drive, the
   * key its entry names, and none when it names none (it was never encrypted). Undefined for a plain album
   * or a key this phone does not hold. */
  function albumKeyOf(record: FolderRecord, pick: AlbumKeyPick = {}): Uint8Array | undefined {
    if (pick.earlier) {
      if (!pick.keyId) return undefined;
      const held = (record.albumKeys ?? []).find((k) => k.id === pick.keyId);
      if (!held) {
        log("albumKey.missing", { folder: short(record.id), keyId: pick.keyId });
        return undefined;
      }
      return Buffer.from(held.key, "hex");
    }
    const newest = record.albumKeys?.[0];
    return newest ? Buffer.from(newest.key, "hex") : undefined;
  }

  /** The key a gone album's drives open with: its newest key, undefined for a plain album. */
  function goneAlbumKey(gone: GoneRecord): Uint8Array | undefined {
    const first = gone.albumKeys?.[0];
    return first ? Buffer.from(first.key, "hex") : undefined;
  }

  /** True when the album is encrypted: it has a keyring, album keys, damaged album keys, or an earlier drive with a key id. */
  function albumEncrypted(record: FolderRecord): boolean {
    return Boolean(
      record.keyring ||
      record.albumKeys?.length ||
      record.damagedAlbumKeys ||
      (record.earlier ?? []).some((e) => e.keyId !== undefined),
    );
  }

  /** True when the phone can open an earlier drive: it is unencrypted (no keyId) or the phone holds its album key. */
  function holdsEarlierKey(record: FolderRecord, keyId: string | undefined): boolean {
    return keyId === undefined || (record.albumKeys ?? []).some((k) => k.id === keyId);
  }

  /** False when the drive is an earlier drive whose album key this phone does not hold. */
  function holdsDriveKey(record: FolderRecord, driveKey: string): boolean {
    const entry = record.earlier?.find((e) => e.key === driveKey);
    return holdsEarlierKey(record, entry?.keyId);
  }

  /** The album key a member drive opens with: the one its earlier entry or past-drive record names, else the newest. */
  function driveAlbumKey(record: FolderRecord, driveKey: string): Uint8Array | undefined {
    const entry = record.earlier?.find((e) => e.key === driveKey);
    if (entry) return albumKeyOf(record, { keyId: entry.keyId, earlier: true });
    const pastKeyId = record.pastKeyIds?.[driveKey];
    if (pastKeyId === PLAIN_KEY_ID) return undefined;
    if (pastKeyId) return albumKeyOf(record, { keyId: pastKeyId, earlier: true });
    return albumKeyOf(record);
  }

  /** Opens a drive by key, joining its swarm topic first so peers serve its
   * blocks (a remote `drive.ready()` otherwise waits forever). */
  async function openDriveWithTopic(
    keyHex: string,
    options: OpenWithTopicOptions = {},
  ): Promise<Drive> {
    const [openErr, drive] = await openWithTopic(joinPorts, {
      key: keyHex,
      server: options.server !== false,
      albumKey: options.albumKey,
    });
    if (openErr) throw openErr;
    return drive;
  }

  async function readRegistryIn(drive: Drive): Promise<RegistryFile> {
    return readRegistry(drive, { log });
  }

  interface StillMemberOptions {
    /** The drive with the Admin's lists. */
    lists: Drive;
    selfKey: string;
  }

  /** A Collaborator whom the Admin's list did not name: only its newest version, read in full, makes them a Viewer. */
  async function isStillMember(record: FolderRecord, options: StillMemberOptions) {
    const { lists, selfKey } = options;
    if (record.role !== "member") return false;
    const waited = { timeoutMs: 5_000, older: false } as const;
    try {
      const text = await lists.readSmall(DRIVE_PATH_MEMBERS, MAX_PEER_JSON_BYTES, waited);
      return isEnrolled(parseRegistry(text ?? null), selfKey);
    } catch (thrown: unknown) {
      log("registry.unread", { folder: short(record.id), err: errText(thrown) });
      return true;
    }
  }

  async function readRemovedIn(drive: Drive): Promise<RemovedFile["removed"]> {
    const asked = { path: DRIVE_PATH_REMOVED, log, maxBytes: MAX_REMOVED_BYTES };
    return parseRemoved(await readRecord(drive, asked));
  }

  /** Admin: adds to the list of deleted photos. Throws when it cannot be read: written as if it were empty, every photo on it would come back. */
  async function listDeleted(drive: Drive, options: { ids: string[] }): Promise<void> {
    const waited = { timeoutMs: 10_000, older: false } as const;
    const text = await drive.readSmall(DRIVE_PATH_REMOVED, MAX_REMOVED_BYTES, waited);
    const removed = parseRemoved(text ?? null);
    for (const id of options.ids) {
      removed[id] = { memberKey: id.slice(0, id.indexOf(":")), removedAt: Date.now() };
    }
    await drive.put(DRIVE_PATH_REMOVED, Buffer.from(JSON.stringify({ version: 1, removed })));
  }

  /** An album we joined is named by its Admin's `/folder.json`; until that
   * replicates in we show the invite's name (or a placeholder). */
  function nameErr(rt: FolderRuntime) {
    return (e: unknown) =>
      log("error", { where: "refreshAlbumName", folder: short(rt.record.id), err: errText(e) });
  }

  /** The kind is not known, or needs a newer Justus: nothing is added and nothing is fetched ahead. */
  function isKindUnknown(record: FolderRecord): boolean {
    return record.kind === "unread" || record.kind === "newer";
  }

  /**
   * Reads the album's kind until it is one this app knows. True when it changed for the page. An album without a
   * kind counts as one of smaller copies, and is read too: a version from before the kinds does not save it.
   */
  async function readKind(rt: FolderRuntime, options = { timeoutMs: 2_000 }): Promise<boolean> {
    const before = rt.record.kind;
    if (before === "copies" || before === "originals") return false;
    const waited = { timeout: options.timeoutMs };
    const text = await readText(rt.folderDrive, DRIVE_PATH_FOLDER, waited).catch(() => undefined);
    const read = parseAlbumKind(text ?? undefined);
    if (read === "unread" || read === before || rt.record.kind !== before) return false;
    patchRecord(rt, { kind: read });
    return before !== undefined || read !== "copies";
  }

  /**
   * What an add waits for. An album without a saved kind is looked at once per start, 2 seconds at most: it holds
   * smaller copies, unless a version from before the kinds dropped the kind. After that it takes copies.
   */
  async function readKindToAdd(rt: FolderRuntime): Promise<void> {
    if (isKindUnknown(rt.record)) {
      await readKind(rt);
      return;
    }
    rt.kindLook ??= readKind(rt);
    await rt.kindLook;
  }

  /** Albums whose kind is being read, by local id. */
  const readingKind = new Set<string>();

  /** The kind can arrive late: it is looked for again whenever somebody connects and when the album is listed. */
  async function refreshKind(rt: FolderRuntime): Promise<void> {
    const { id } = rt.record;
    if (readingKind.has(id)) return;
    readingKind.add(id);
    try {
      const isNew = await readKind(rt, { timeoutMs: 30_000 });
      if (isNew && runtimes.get(id) === rt) deps.onChanged({ cause: "enroll", folderId: id });
    } finally {
      readingKind.delete(id);
    }
  }

  function refreshUnreadKinds(): void {
    for (const rt of runtimes.values()) {
      if (rt.record.kind === "unread" && !rt.locked) void refreshKind(rt).catch(nameErr(rt));
    }
  }

  async function refreshAlbumName(rt: FolderRuntime) {
    await refreshKind(rt);
    if (rt.record.role === "creator") return;
    const name = await albumNameUpdate(rt.folderDrive, {
      role: rt.record.role,
      current: rt.record.name,
      log,
    });
    if (name !== undefined) {
      rt.record.name = name;
      const persisted = state.folders.find((f) => f.id === rt.record.id);
      if (persisted) persisted.name = name;
      saveState();
      deps.onChanged({ cause: "add", folderId: rt.record.id });
    }
    // Re-checked on every refresh: an Admin may have written its keyring after this phone followed the hop.
    if (rt.record.albumKeys?.length) await followFolderKeyring(rt, rt.folderDrive);
  }

  /** The albums shown on this phone: every saved album but the archived ones. */
  function shownFolders(): FolderRecord[] {
    return state.folders.filter((f) => f.lifecycle !== "archived");
  }

  /** The album last opened, archived ones too (an archived album's page shows it), else the first shown album. */
  function activeFolderId(): string | null {
    if (state.activeFolderId && state.folders.some((f) => f.id === state.activeFolderId)) {
      return state.activeFolderId;
    }
    const shown = shownFolders();
    return shown.length > 0 ? shown[0].id : null;
  }

  function activeRuntime(): FolderRuntime | null {
    const id = activeFolderId();
    return id ? (runtimes.get(id) ?? null) : null;
  }

  /** The named album's runtime, or the active one when no id is given. */
  function runtimeFor(folderId?: string): FolderRuntime | null {
    return folderId ? (runtimes.get(folderId) ?? null) : activeRuntime();
  }

  /** Spool dir for a folder (per-folder so switching active never serves stale
   * bytes from another folder). */
  function spoolDirFor(folderId: string): string {
    return path.join(deps.cacheDir, "photos", folderId);
  }

  /** Base file names under the photos dir of a drive (sans the dir prefix);
   * empty when the drive isn't downloaded yet. */
  async function drivePhotoKeys(drive: Drive): Promise<string[]> {
    const keys: string[] = [];
    try {
      const list = drive.list(DRIVE_PATH_PHOTOS);
      for await (const entry of list) {
        keys.push(entry.path.slice(DRIVE_PATH_PHOTOS.length + 1));
      }
    } catch {
      // Drive not downloaded yet — empty.
    }
    return keys;
  }

  /** Key of the drive this device writes to in `rt` (see `selfDrive`). */
  function selfKeyOf(rt: FolderRuntime): string {
    return rt.selfDrive.key;
  }

  /** Key of the drive that holds the album's lists: the Admin's own drive. It is the share key until the Admin hands the album over. */
  function adminKeyOf(rt: FolderRuntime): string {
    return rt.folderDrive.key;
  }

  /** This device's drive inside the album with `shareKey` (#195). One per
   * album, on its own namespace, so the same share key always reopens the
   * same drive and a photo added here never shows up in another album. It is
   * served on its own topic so the Admin and members can open it by key. */
  function openSelfDrive(
    shareKey: string,
    options: SelfDriveOptions & { selfNs?: string } = {},
  ): Promise<Drive> {
    return openSelfDriveIn(options.selfNs ?? `member/${shareKey}`, { albumKey: options.albumKey });
  }

  function openSelfDriveIn(ns: string, options: SelfDriveOptions = {}): Promise<Drive> {
    const albumKeyHex = options.albumKey
      ? Buffer.from(options.albumKey).toString("hex")
      : undefined;
    let opening = selfDrives.get(ns);
    if (opening && selfDriveKeys.get(ns) !== albumKeyHex) {
      return Promise.reject(new Error("own drive is open with another album key"));
    }
    if (!opening) {
      opening = (async () => {
        const drive = await deps.drives.openOwn(ns, { albumKey: options.albumKey });
        // Presence reads the swarm key from here, and it changes every boot.
        await drive.put(DRIVE_PATH_DEVICE, await deviceJson(state.name, drive.key));
        joinTopic(topicOf(drive));
        rediscover(topicOf(drive), drive);
        return drive;
      })();
      opening.catch(() => {
        selfDrives.delete(ns);
        selfDriveKeys.delete(ns);
      });
      selfDrives.set(ns, opening);
      selfDriveKeys.set(ns, albumKeyHex);
    }
    return opening;
  }

  async function loadMemberDrive(rt: FolderRuntime, keyHex: string, name?: string) {
    if (!holdsDriveKey(rt.record, keyHex)) return;
    await openMemberDrive(rt, { key: keyHex, name, albumKey: driveAlbumKey(rt.record, keyHex) });
  }

  /** Opens an earlier drive of the album with the key its entry names. */
  async function loadEarlierDrive(rt: FolderRuntime, entry: EarlierEntry) {
    if (!holdsEarlierKey(rt.record, entry.keyId)) return;
    await openMemberDrive(rt, {
      key: entry.key,
      name: entry.name,
      albumKey: albumKeyOf(rt.record, { keyId: entry.keyId, earlier: true }),
    });
  }

  async function openMemberDrive(rt: FolderRuntime, target: MemberDriveTarget) {
    const { key: keyHex, name, albumKey } = target;
    if (rt.memberDrives.has(keyHex)) return;
    if (keyHex === selfKeyOf(rt)) return;
    try {
      const drive = await openDriveWithTopic(keyHex, { server: false, albumKey });
      if (rt.memberDrives.has(keyHex)) {
        await deps.drives.release(drive);
        return;
      }
      rt.memberDrives.set(keyHex, drive);
      if (name) rt.memberNameCache.set(keyHex, name);
      watchDrive(drive, rt.record.id, keyHex, "add");
    } catch (e) {
      const message = errMsg(e);
      console.error(`[justus] failed to open member drive ${keyHex.slice(0, 12)}: ${message}`);
    }
  }

  /** Opens a Viewer's drive as it was at `version`, so what they added after
   * they became a Viewer is never read. A copy never changes: no watcher. */
  async function openKeptDrive(rt: FolderRuntime, keyHex: string, version: number, name: string) {
    if (!holdsDriveKey(rt.record, keyHex)) return;
    whenClean(() => network.join(deps.drives.discoveryKeyOf(keyHex), { server: false }));
    const [openErr, drive] = await deps.drives.openAt(keyHex, version, {
      timeoutMs: 10_000,
      albumKey: driveAlbumKey(rt.record, keyHex),
    });
    if (openErr) {
      log("error", {
        where: "openKeptDrive",
        drive: short(keyHex),
        version,
        err: errText(openErr),
      });
      return;
    }
    rt.memberDrives.set(keyHex, drive);
    rt.keptAt.set(keyHex, version);
    rt.memberNameCache.set(keyHex, name);
    // Nothing else tells a computer that these photos can be fetched now.
    keepSoon(rt);
  }

  /** On a Collaborator's phone: the Admin has moved this phone's person to the
   * Viewers, so the phone reads like a Viewer's from now on. */
  async function becomeViewerIfListed(rt: FolderRuntime) {
    const listed = () => rt.record.role === "member" && rt.viewers[selfKeyOf(rt)] !== undefined;
    if (!listed()) return;
    const adminName = await adminNameOf(rt);
    if (!listed()) return;
    patchRecord(rt, { role: "reader", driveKey: "", pending: false });
    roleChangePush(rt, "member", "reader", adminName);
  }

  /** Re-reads the Admin's Viewer list. True when it changed. A changed list re-runs presence, which opens each new Viewer's drive (their name, swarm key and holding record) and lets go of drives of people no longer listed. */
  async function refreshViewers(rt: FolderRuntime): Promise<boolean> {
    const file = await readViewers(rt.folderDrive, { log });
    const same =
      JSON.stringify(Object.entries(file.viewers).sort()) ===
      JSON.stringify(Object.entries(rt.viewers).sort());
    rt.viewers = file.viewers;
    if (!same) refreshPresence();
    return !same;
  }

  /** Admin: reads whether a drive says that its person left. One that could not be read is looked at again, with more time. */
  async function lookForLeave(rt: FolderRuntime, drive: Drive): Promise<LeftNoteRead> {
    const place = { kind: "left", albumId: rt.record.id, driveKey: drive.key } as const;
    const timeoutMs = unreadNotes.has(place) ? 20_000 : 2_000;
    const note = await readLeftNote(drive, { log, timeoutMs });
    if (note.kind !== "unread") unreadNotes.drop(place);
    else if (!closed) unreadNotes.keep(place);
    return note;
  }

  /** A note could not be read before, and its drive did not change since. */
  async function lookAtNoteAgain(place: NotePlace): Promise<void> {
    const { kind, albumId, driveKey } = place;
    const rt = runtimes.get(albumId);
    const isAdmin = rt?.record.role === "creator";
    if (!rt || closed || isAdmin !== (kind === "left")) return unreadNotes.drop(place);
    if (kind === "deleted") {
      if (rt.folderDrive.key !== driveKey) return unreadNotes.drop(place);
      await checkDeleteNote(rt, 20_000).catch(answerErr("deletedNote"));
      return;
    }
    const viewer = rt.viewers[driveKey] && viewerDeviceDrives.get(driveKey)?.drive;
    if (!viewer && !rt.memberDrives.has(driveKey)) return unreadNotes.drop(place);
    if (viewer) await dropViewerWhoLeft(rt, driveKey, viewer).catch(answerErr("leaveNote"));
    else await dropMemberWhoLeft(rt, driveKey).catch(answerErr("leaveNote"));
  }

  /** Admin: a member whose drive says they left (after they joined) goes through the members machine, which takes them off the people list. */
  async function dropMemberWhoLeft(rt: FolderRuntime, memberKey: string): Promise<void> {
    if (isHandedOn(rt.record)) return;
    const drive = rt.memberDrives.get(memberKey);
    if (!drive) return;
    const note = await lookForLeave(rt, drive);
    if (note.kind !== "left" || mayNotLeaveYet(rt, { key: memberKey })) return;
    const actor = await sendToMember(rt, memberKey, drive, (a) =>
      a.send({ type: "leftNoteRead", payload: { leftAt: note.leftAt } }),
    );
    await actor?.settled();
  }

  /** Admin: a Viewer whose own drive says they left (after they were listed) goes through the members machine, which takes them off the Viewers list. */
  async function dropViewerWhoLeft(
    rt: FolderRuntime,
    viewerKey: string,
    drive: Drive,
  ): Promise<void> {
    if (rt.record.role !== "creator" || isHandedOn(rt.record)) return;
    const note = await lookForLeave(rt, drive);
    if (note.kind !== "left" || mayNotLeaveYet(rt, { key: viewerKey })) return;
    const actor = await sendToMember(rt, viewerKey, drive, (a) =>
      a.send({ type: "leftNoteRead", payload: { leftAt: note.leftAt } }),
    );
    await actor?.settled();
  }

  function dropViewersWhoLeft(keyHex: string, drive: Drive) {
    for (const rt of runtimes.values()) {
      if (rt.record.role !== "creator" || !rt.viewers[keyHex]) continue;
      void dropViewerWhoLeft(rt, keyHex, drive).catch((e) =>
        log("error", { where: "dropViewerWhoLeft", err: errText(e) }),
      );
    }
  }

  /** Reads the Admin's list of earlier drives, on her own phone too: a saved
   * list that lost an entry gets it back. True when it changed. */
  async function refreshEarlier(rt: FolderRuntime): Promise<boolean> {
    const { folderDrive } = rt;
    const text = await readText(folderDrive, DRIVE_PATH_EARLIER);
    // The album changed drives during the read: the old list would drop the photos only the new one names.
    if (rt.folderDrive !== folderDrive) return refreshEarlier(rt);
    // Not here yet is not "none". An Admin who ends the last entry writes an empty list.
    if (text === null) return false;
    let isReadable = true;
    const earlier = parseEarlier(text, () => {
      isReadable = false;
      log("earlier.unsupported", {});
    });
    if (!isReadable) return false;
    const before = JSON.stringify(rt.record.earlier ?? []);
    if (JSON.stringify(earlier) === before) return false;
    rt.record.earlier = earlier.length > 0 ? earlier : undefined;
    const persisted = state.folders.find((f) => f.id === rt.record.id);
    if (persisted) persisted.earlier = rt.record.earlier;
    saveState();
    return true;
  }

  /** The people the lists name, whose live drives this phone should have open. */
  function listedDrives(
    rt: FolderRuntime,
    registry: { members: Record<string, { key: string; name: string }> },
  ): { key: string; name: string }[] {
    // A removed phone keeps each other drive as it was when it heard.
    if (rt.record.notice?.kind === "removed") return [];
    const entries = Object.values(registry.members).map((m) => ({
      key: m.key,
      name: m.name,
    }));
    for (const e of rt.record.earlier ?? []) {
      if (e.keptVersion !== undefined) continue;
      if (!entries.some((x) => x.key === e.key)) entries.push(e);
    }
    return entries;
  }

  const oneCatchUpPerAlbum = oneAtATime();
  const catchUpWaiting = new Set<string>();
  /** Opens any listed person's drive that is missing here, and lets go of one that
   * is no longer listed. Runs when the Admin's drive changes and when a phone
   * connects; one run in progress and one waiting per album. */
  function catchUpMembers(rt: FolderRuntime): void {
    const id = rt.record.id;
    if (catchUpWaiting.has(id)) return;
    catchUpWaiting.add(id);
    void oneCatchUpPerAlbum(id, async () => {
      catchUpWaiting.delete(id);
      if (runtimes.get(id) !== rt) return;
      if (rt.record.lifecycle === "leaving" || rt.record.lifecycle === "deleting") return;
      const text = await readText(rt.folderDrive, DRIVE_PATH_MEMBERS);
      // Not here yet is not "nobody".
      if (text === null) return;
      const registry = parseRegistry(text);
      const listed = new Set(listedDrives(rt, registry).map(({ key }) => key));
      const self = selfKeyOf(rt);
      const { viewers } = await readViewers(rt.folderDrive, { log });
      const isRemoved = rt.record.notice?.kind === "removed";
      const lists = { members: registry.members, viewers, earlier: rt.record.earlier };
      const copies = isRemoved ? [] : copiesOnLists(lists).map(({ key }) => key);
      const isMissing = [...listed, ...copies].some((key) => {
        return key !== self && !rt.memberDrives.has(key);
      });
      const isGone = [...rt.memberDrives.keys()].some(
        (key) => !listed.has(key) && !rt.keptAt.has(key),
      );
      if (!isMissing && !isGone) return;
      await refreshMembersFor(rt);
      deps.onChanged({ cause: "enroll", folderId: id });
    }).catch((e) => log("error", { where: "catchUpMembers", folder: short(id), err: errText(e) }));
  }

  async function refreshMembersFor(rt: FolderRuntime) {
    void refreshServing(rt);
    await refreshViewers(rt);
    await refreshEarlier(rt);
    const text = await readText(rt.folderDrive, DRIVE_PATH_MEMBERS);
    const registry = parseRegistry(text);
    const frozen = rt.record.notice?.kind === "removed" ? rt.record.keptUntil : undefined;
    const isUnread = text === null && frozen === undefined;
    const entries = listedDrives(rt, registry);
    const live = new Set(entries.map((e) => e.key));
    live.add(selfKeyOf(rt));
    // A Collaborator made a Viewer keeps their photos up to the version the
    // Admin recorded; their drive is read as a copy at that version.
    // A moved album keeps such a copy in its earlier drives.
    const kept = [
      ...Object.entries(frozen ?? {}).map(([key, keptVersion]) => ({
        key,
        keptVersion,
        name: nameOf(rt, key) ?? registry.members[key]?.name ?? UNKNOWN_DEVICE,
      })),
      ...copiesOnLists({
        members: registry.members,
        viewers: rt.viewers,
        earlier: rt.record.earlier,
      }),
    ];
    for (const [key, drive] of [...rt.memberDrives]) {
      const keptVersion = kept.find((v) => v.key === key)?.keptVersion;
      const stays =
        keptVersion !== undefined
          ? rt.keptAt.get(key) === keptVersion
          : live.has(key) && !rt.keptAt.has(key);
      // A list that is not here yet takes nobody out.
      if (stays || isUnread) continue;
      rt.memberDrives.delete(key);
      rt.keptAt.delete(key);
      rt.memberNameCache.delete(key);
      try {
        await deps.drives.release(drive);
      } catch {
        // already closed (teardown): expected, quiet
      }
    }
    for (const v of kept) {
      if (rt.memberDrives.has(v.key)) continue;
      await openKeptDrive(rt, v.key, v.keptVersion, v.name);
      // Presence skipped this Viewer while their live drive stood in as a member.
      refreshPresence();
    }
    for (const entry of entries) {
      await loadMemberDrive(rt, entry.key, entry.name);
      // A member who left while this phone was off: their note is already here.
      if (rt.record.role === "creator" && rt.memberDrives.has(entry.key)) {
        void dropMemberWhoLeft(rt, entry.key).catch((e) =>
          log("error", {
            where: "dropMemberWhoLeft",
            folder: short(rt.record.id),
            err: errText(e),
          }),
        );
      }
    }
    // Seed the content index from whatever drives are currently reachable. A
    // drive that is offline is skipped (its entries are already indexed from
    // when it was reachable) — never evicted.
    await seedContentIndex(rt);
    await refreshFormer(rt);
    refreshHeldOfEveryone(rt);
    if (await dropCaughtUpEarlier(rt)) await refreshMembersFor(rt);
    void noteWhoJoined(rt).catch((e) =>
      log("error", { where: "noteWhoJoined", folder: short(rt.record.id), err: errText(e) }),
    );
  }

  const oneJoinPassPerAlbum = oneAtATime();

  /** Not the Admin: names the people the Admin let in after this phone, from her lists. */
  function noteWhoJoined(rt: FolderRuntime): Promise<void> {
    return oneJoinPassPerAlbum(rt.record.id, async () => {
      const { record } = rt;
      if (record.notice) return;
      if (record.lifecycle === "leaving" || record.lifecycle === "deleting") return;
      const registry = await readRegistryIn(rt.folderDrive);
      const viewers = await readViewers(rt.folderDrive, { log });
      const next = nextWhoJoined(
        {
          ...(record.joinedUpTo === undefined ? {} : { joinedUpTo: record.joinedUpTo }),
          ...(record.whoJoined ? { whoJoined: record.whoJoined } : {}),
        },
        {
          selfKey: selfKeyOf(rt),
          adminKey: adminKeyOf(rt),
          people: listedPeople(registry, viewers.viewers),
        },
      );
      if (next === undefined) return;
      for (const target of [record, state.folders.find((f) => f.id === record.id)]) {
        if (!target) continue;
        target.joinedUpTo = next.joinedUpTo;
        if (next.whoJoined) target.whoJoined = next.whoJoined;
      }
      saveState();
      deps.onChanged({ cause: "enroll", folderId: record.id });
    });
  }

  /** Not the Admin: reads whether the Admin put this phone's ask away, from the Admin's drive, and saves it. */
  async function notePutAway(rt: FolderRuntime): Promise<void> {
    if (rt.locked) return;
    const { record } = rt;
    const read = await readPutAwayAsks(rt.folderDrive);
    if (!read.ok) return;
    // No ask waiting (`askedToAdd` unset) never matches, so a stale `askPutAway` clears here too.
    const putAway = read.asks[selfKeyOf(rt)] === record.askedToAdd ? record.askedToAdd : undefined;
    if (putAway === record.askPutAway) return;
    setAskPutAway(rt, putAway);
    deps.onChanged({ cause: "enroll", folderId: record.id });
  }

  function setAskPutAway(rt: FolderRuntime, askedAt: number | undefined): void {
    for (const target of [rt.record, state.folders.find((f) => f.id === rt.record.id)]) {
      if (!target) continue;
      if (askedAt === undefined) delete target.askPutAway;
      else target.askPutAway = askedAt;
    }
    saveState();
  }

  const clearingEarlier = new Set<string>();

  /** Deletes this phone's copy of an earlier Collaborator drive's photo bytes once his new drive holds the same files. One pass at a time per album. */
  async function clearCopiedEarlier(rt: FolderRuntime): Promise<void> {
    const id = rt.record.id;
    if (mayAdminNotDelete(rt.record)) return;
    if ((rt.record.earlier ?? []).length === 0 || rt.record.notice?.kind === "removed") return;
    if (clearingEarlier.has(id)) return;
    clearingEarlier.add(id);
    try {
      const registry = await readRegistryIn(rt.folderDrive);
      for (const e of rt.record.earlier ?? []) {
        if (e.keptVersion !== undefined || rt.record.formerSelf?.includes(e.key)) continue;
        const next = successorOf(rt, withAdmin(rt, registry.members), e);
        const oldDrive = rt.memberDrives.get(e.key);
        const newDrive = next && currentDrive(rt, next.key);
        if (!oldDrive || !newDrive || rt.keptAt.has(e.key)) continue;
        await clearOldDrive(oldDrive, { folderId: id, why: "copied", copiedTo: newDrive });
      }
    } catch (e) {
      log("error", { where: "clearCopiedEarlier", folder: short(id), err: errText(e) });
    } finally {
      clearingEarlier.delete(id);
    }
  }

  const droppingEarlier = new Set<string>();

  /** Admin: a person whose new drive is in the album and lists every photo of
   * their old one that was not deleted no longer needs the old one as a source. That
   * includes this phone's own old drive, when a handover came before the last
   * Admin dropped it. Drops it from the album's earlier list. True when
   * something was dropped. */
  async function dropCaughtUpEarlier(rt: FolderRuntime): Promise<boolean> {
    const earlier = rt.record.earlier ?? [];
    if (rt.record.role !== "creator" || earlier.length === 0) return false;
    if (isHandedOn(rt.record) || mayAdminNotDelete(rt.record)) return false;
    if (droppingEarlier.has(rt.record.id)) return false;
    droppingEarlier.add(rt.record.id);
    const { folderDrive } = rt;
    try {
      const registry = await readRegistryIn(folderDrive);
      const people = withAdmin(rt, registry.members);
      const removed = Object.keys(await readRemovedIn(folderDrive));
      const removedIds = (key: string) =>
        new Set(removed.filter((k) => k.startsWith(`${key}:`)).map((k) => k.slice(key.length + 1)));
      const done = new Set<string>();
      for (const e of earlier) {
        if (e.keptVersion !== undefined || pastAdminKeys(rt.record).includes(e.key)) continue;
        const oldDrive = rt.memberDrives.get(e.key);
        const next = provenSuccessorOf(rt, people, e);
        const newDrive = next && currentDrive(rt, next.key);
        if (!oldDrive || !newDrive) continue;
        const ownDeletes = await readDeleted(newDrive, { timeoutMs: 2_000, log });
        const deleted = new Set([
          ...removedIds(e.key),
          ...removedIds(next.key),
          ...(ownDeletes ?? []),
        ]);
        // Photo by photo, never by count: a new photo would make up for one that was not copied, and the clear below would take its last copy.
        if (!(await holdsAllPhotos(newDrive, { of: oldDrive, deleted }))) continue;
        // Cleared first: once off the list nothing visits this drive again, and a removed person's phone could still ask for its photos.
        const why = { folderId: rt.record.id, why: "copied" } as const;
        if (await clearOldDrive(oldDrive, why)) done.add(e.key);
      }
      if (done.size === 0) return false;
      // A Remove or a refresh changed the list meanwhile: the next pass works from the new one.
      if (rt.folderDrive !== folderDrive || rt.record.earlier !== earlier) return false;
      const rest = earlier.filter((e) => !done.has(e.key));
      const file: EarlierFile = { version: 1, earlier: rest };
      await folderDrive.put(DRIVE_PATH_EARLIER, Buffer.from(JSON.stringify(file)));
      const persisted = state.folders.find((f) => f.id === rt.record.id);
      for (const target of persisted ? [rt.record, persisted] : [rt.record]) {
        target.earlier = rest.length > 0 ? rest : undefined;
      }
      saveState();
      deps.onChanged({ cause: "enroll", folderId: rt.record.id });
      return true;
    } catch (e) {
      log("error", { where: "dropCaughtUpEarlier", folder: short(rt.record.id), err: errText(e) });
      return false;
    } finally {
      droppingEarlier.delete(rt.record.id);
    }
  }

  /** Records a photo in the content index so a later re-add dedupes even when
   * the owning drive is momentarily unreachable (issue #43). Idempotent on
   * (sha256, driveKey, id). */
  function indexPhoto(p: IndexedPhoto) {
    const arr = contentIndex.get(p.sha256) ?? [];
    if (arr.some((e) => e.driveKey === p.driveKey && e.id === p.id && e.folderId === p.folderId)) {
      return;
    }
    arr.push(p);
    contentIndex.set(p.sha256, arr);
  }

  /** Drops a photo from the content index once it is removed. */
  function pruneIndex(photoId: string, driveKey: string) {
    for (const arr of contentIndex.values()) {
      const i = arr.findIndex((e) => e.id === photoId && e.driveKey === driveKey);
      if (i >= 0) arr.splice(i, 1);
    }
  }

  /** Best-effort (re)build of the content index from the drives we can currently
   * see. Drives that throw on `list` (unreachable / not downloaded) are skipped,
   * leaving their already-indexed entries intact — that is the whole point of the
   * index: dedupe must not depend on every peer being reachable at add time. */
  async function seedContentIndex(rt: FolderRuntime) {
    const role = rt.record.role;
    const drives: Drive[] = [];
    if (role === "creator" || role === "member") drives.push(rt.selfDrive);
    if (role === "reader" || role === "member") drives.push(rt.folderDrive);
    for (const d of rt.memberDrives.values()) drives.push(d);
    // An unreachable drive is skipped, not evicted: its entries are already indexed.
    const scans = await Promise.all(
      drives.map(async (d): Promise<DriveScan | undefined> => {
        try {
          const entries = await listPhotosInTime(d);
          if (entries !== "timeout") return { key: d.key, entries };
          log("error", { where: "drive.scan", drive: short(d.key), err: "list timed out" });
        } catch (e) {
          log("error", { where: "drive.scan", drive: short(d.key), err: errText(e) });
        }
        return undefined;
      }),
    );
    const listed = scans.filter((scan) => scan !== undefined);
    const derived = deriveGallery(listed, {}, (k) => nameOf(rt, k) ?? state.name);
    for (const p of derived) {
      if (!p.sha256) continue;
      indexPhoto({
        id: p.id,
        driveKey: p.driveKey,
        folderId: rt.record.id,
        name: p.name,
        mime: p.mime,
        size: p.size,
        addedAt: p.addedAt,
        sha256: p.sha256,
        ext: p.ext,
        ...(p.hasThumb ? { hasThumb: true as const } : {}),
      });
    }
  }

  /** Options for `catchUpFormerSelf`. */
  interface CatchUpFormerSelfOptions {
    old: Drive;
    key: string;
    /** Where the photos go. */
    to: Drive;
  }

  /** Options for `clearFormerDrive`. */
  interface ClearFormerDriveOptions extends ClearFormerSelfOptions {
    key: string;
  }

  /** Options for `clearFormerSelf`. */
  interface ClearFormerSelfOptions {
    /** Called once this phone's photos are on its current drive, before the old bytes are cleared. */
    endCatchUp?: () => void;
  }

  /** The follower whose enrolment arrived after the join copies its photos here. */
  async function catchUpFormerSelf(
    runtime: FolderRuntime,
    options: CatchUpFormerSelfOptions,
  ): Promise<void> {
    const removed = await readRemovedIn(runtime.folderDrive);
    const prefix = `${options.key}:`;
    const removedIds = new Set<string>();
    for (const id of Object.keys(removed)) {
      if (id.startsWith(prefix)) removedIds.add(id.slice(prefix.length));
    }
    if (runtime.record.kind !== "originals") {
      await copyOwnEntries(options.old, options.to, removedIds);
      return;
    }
    const own = await readDeleted(options.to, { timeoutMs: 2_000, log });
    const deleted = new Set([...removedIds, ...(own ?? [])]);
    const leftOut = await bringAlong({ from: options.old, to: options.to, deleted });
    const before = runtime.record.photosLeftOut ?? [];
    const others = before.filter(({ driveKey }) => driveKey !== options.key);
    // Only this drive's are found again, also one whose line was put away already.
    const known = new Map(
      before.flatMap((photo) => (photo.driveKey === options.key ? [[photo.id, photo]] : [])),
    );
    saveLeftOut(runtime, [...others, ...leftOut.map((photo) => known.get(photo.id) ?? photo)]);
  }

  function saveLeftOut(rt: FolderRuntime, photos: LeftOutPhoto[]): void {
    patchRecord(rt, { photosLeftOut: photos.length > 0 ? photos : undefined });
  }

  const returnRuns = createReturnRuns<FolderRuntime>({
    bringBack: (rt) => bringLeftOutBack(rt).catch(bringBackErr(rt)),
    onReturned(rt) {
      if (canBringBack(rt)) deps.onChanged({ cause: "enroll", folderId: rt.record.id });
    },
  });

  function canBringBack(rt: FolderRuntime): boolean {
    return (
      runtimes.get(rt.record.id) === rt && rt.record.role === "member" && !freezesAlbum(rt.record)
    );
  }

  /** Gets this phone's own photos that were left out from the phones that are connected now. */
  async function bringLeftOutBack(rt: FolderRuntime): Promise<void> {
    const driveKeys = new Set(rt.record.photosLeftOut?.map(({ driveKey }) => driveKey));
    for (const key of driveKeys) if (canBringBack(rt)) await bringBackFrom(rt, { key });
  }

  interface BringBackFromOptions {
    /** This phone's old drive. */
    key: string;
  }

  async function bringBackFrom(rt: FolderRuntime, options: BringBackFromOptions): Promise<void> {
    const { key } = options;
    const { id: folderId } = rt.record;
    const to = rt.selfDrive;
    const albumKey = driveAlbumKey(rt.record, key);
    const [openError, from] = await deps.drives.open(key, { timeoutMs: 2_000, albumKey });
    if (openError) throw openError;
    function mayGoOn(): boolean {
      return canBringBack(rt) && rt.selfDrive === to;
    }
    function takeOff(id: string): void {
      const isOther = (photo: LeftOutPhoto) => photo.id !== id || photo.driveKey !== key;
      saveLeftOut(rt, (rt.record.photosLeftOut ?? []).filter(isOther));
      deps.onChanged({ cause: "add", folderId });
    }
    try {
      await bringBack({
        from,
        to,
        photos: (rt.record.photosLeftOut ?? []).filter(({ driveKey }) => driveKey === key),
        // Blocked people count too: it is this person's own photo, and a block does not stop drives between members.
        isNoted: (id) => connectedHolderOf(rt, id) === "yes",
        mayGoOn,
        inTurn: (step) => onePhotoChange(folderId, step),
        async onBack(id) {
          holding.takeOffList({ folderId, driveKey: key, id });
          await noteHeld(rt, id);
          takeOff(id);
        },
        onPickedAgain: takeOff,
      });
      if (mayGoOn()) await clearOldDrive(from, { folderId, why: "own", copiedTo: to });
    } finally {
      await deps.drives.release(from).catch(() => {});
    }
  }

  /** The person picked a photo again that was left out: it is in the album now. */
  function takePickedOffLeftOut(rt: FolderRuntime, picked: Pick<Photo, "sha256">): void {
    const { sha256 } = picked;
    const { id: folderId, photosLeftOut = [] } = rt.record;
    const rest = photosLeftOut.filter((photo) => !sha256 || photo.sha256 !== sha256);
    if (rest.length === photosLeftOut.length) return;
    saveLeftOut(rt, rest);
    deps.onChanged({ cause: "add", folderId });
  }

  function bringAllLeftOutBack(): void {
    for (const rt of runtimes.values()) {
      if (!rt.record.photosLeftOut || rt.record.role !== "member") continue;
      void returnRuns.start(rt);
    }
  }

  function bringBackErr(rt: FolderRuntime) {
    return (thrown: unknown) =>
      log("error", { where: "return.fetch", folder: short(rt.record.id), err: errText(thrown) });
  }

  /** One former drive of a Collaborator's phone: the photo bytes its current drive holds are cleared. */
  async function clearFormerDrive(
    runtime: FolderRuntime,
    options: ClearFormerDriveOptions,
  ): Promise<void> {
    const { key } = options;
    const [openErr, old] = await deps.drives.open(key, {
      timeoutMs: 2_000,
      albumKey: driveAlbumKey(runtime.record, key),
    });
    if (openErr || !old) {
      log("error", { where: "move.clear", folder: short(runtime.record.id), drive: short(key) });
      return;
    }
    try {
      if (key === runtime.record.formerSelf?.[0]) {
        const caughtUp = await catchUpFormerSelf(runtime, { old, key, to: runtime.selfDrive }).then(
          () => undefined,
          (thrown: unknown) => thrown,
        );
        if (caughtUp !== undefined) {
          log("error", {
            where: "move.caughtup",
            folder: short(runtime.record.id),
            err: errText(caughtUp),
          });
        }
        options.endCatchUp?.();
      }
      await clearOldDrive(old, {
        folderId: runtime.record.id,
        why: "own",
        copiedTo: runtime.selfDrive,
      });
    } finally {
      await deps.drives.release(old).catch(() => {});
    }
  }

  /** A Collaborator's phone just enrolled in the moved album: its own old drives lose the photo bytes its current drive holds too. */
  async function clearFormerSelf(
    runtime: FolderRuntime,
    options: ClearFormerSelfOptions = {},
  ): Promise<void> {
    const formerDrives = (runtime.record.formerSelf ?? []).filter(
      (key) => key !== selfKeyOf(runtime),
    );
    // One drive at a time, newest first: its catch-up copy finishes before older drives are cleared.
    for (const key of formerDrives) await clearFormerDrive(runtime, { ...options, key });
  }

  /** Re-derive a pending `reader` folder's role when the creator has since
   * approved the join: if this device is now listed in the folder's registry,
   * flip `reader` → `member` in-session and announce the upgrade (issue #52).
   * Returns true when an upgrade happened. No-op for non-reader folders or
   * folders still awaiting approval. Cheap — reads a single registry file. */
  async function upgradePendingRole(rt: FolderRuntime): Promise<boolean> {
    if (rt.record.role !== "reader" || rt.record.moved || rt.record.notice?.kind === "removed")
      return false;
    // The lists can still name the drive of a new phone that was refused.
    if (rt.record.ofPerson) return false;
    const isStillReader = () => rt.record.role === "reader" && rt.record.notice?.kind !== "removed";
    // Before the first await: the watcher's refreshViewers drops this phone
    // from rt.viewers meanwhile.
    const wasViewer = rt.upgradingViewer === true || rt.viewers[selfKeyOf(rt)] !== undefined;
    if (wasViewer) rt.upgradingViewer = true;
    const adminName = wasViewer ? await adminNameOf(rt) : undefined;
    const reading = { log, timeoutMs: 2_000, before: undefined };
    const { members, viewers, areNewest } = await readServingLists(rt.folderDrive, reading);
    // An older list can still name somebody who is a Viewer by now. `refreshServing` looks again once the rest is here.
    if (!areNewest) return false;
    const selfKey = selfKeyOf(rt);
    if (!members?.includes(selfKey) || viewers?.includes(selfKey)) {
      rt.upgradingViewer = false;
      return false;
    }
    // A second watcher tick may have flipped the role while we waited.
    if (!isStillReader()) return false;
    rt.upgradingViewer = false;
    patchRecord(rt, { role: "member", driveKey: selfKey, pending: false });
    try {
      await forgetAddAsk(rt);
      await refreshMembersFor(rt);
    } finally {
      awaitingEnrolment.delete(rt.record.id);
    }
    const endCatchUp = startCatchUp(rt.record.id);
    const cleared = clearFormerSelf(rt, { endCatchUp })
      .finally(endCatchUp)
      .catch((e) =>
        log("error", { where: "move.clear", folder: short(rt.record.id), err: errText(e) }),
      );
    if (rt.record.kind === "originals") {
      void returnRuns.start(rt, { after: cleared });
    }
    await pruneJoinRequests();
    if (wasViewer) roleChangePush(rt, "reader", "member", adminName);
    else deps.onChanged({ cause: "enroll", folderId: rt.record.id, memberKey: selfKey });
    return true;
  }

  // --- Answering requests and removing people: ports for src/members/. ---

  /** What decides whether a removed person's ask is refused. */
  function returnFacts(rt: FolderRuntime) {
    return {
      removals: rt.record.removals,
      unknownRemovals: rt.record.unknownRemovals,
      invited: new Set(rt.record.invited),
      linkTimes: rt.record.invite?.links,
    };
  }

  /** Admin: a person removed before this phone knew who they are is blocked by identity as soon as it learns. */
  async function claimUnknownRemovals(rt: FolderRuntime): Promise<void> {
    for (const key of Object.keys(rt.record.unknownRemovals ?? {})) {
      // Its Remove is not finished yet: `moveOwedAlbum` does all of it.
      if (rt.record.moveOwed?.includes(key)) continue;
      const identity = presence.identities.get(key);
      if (!identity) continue;
      if (await dropIfLetBackIn(rt, { key, identity })) continue;
      const [noteError] = await addRemovedPerson(rt.folderDrive, { key, identity, log });
      // Still kept by key: the next time identities are read tries again.
      if (noteError) continue;
      keepRemoval(rt, { key, identity });
      log("removed.identityLearned", { folder: short(rt.record.id), identity: short(identity) });
    }
  }

  /**
   * Admin: somebody removed before this phone knew who they are can have been let in again since, with another
   * drive. Then the old entry says nothing about them any more and goes. False when the Remove still counts.
   */
  async function dropIfLetBackIn(
    runtime: FolderRuntime,
    options: AcceptedPerson,
  ): Promise<boolean> {
    const { key, identity } = options;
    const holders = holdersOf(runtime.record, servingOptionsOf(runtime));
    const { members } = await readRegistryIn(runtime.folderDrive);
    const removedAt = runtime.record.unknownRemovals?.[key]?.at ?? 0;
    const isBack = [...Object.values(members), ...Object.values(runtime.viewers)].some((person) => {
      return person.key !== key && holders[person.key] === identity && person.addedAt > removedAt;
    });
    if (!isBack) return false;
    const [error] = await dropRemovedPerson(runtime.folderDrive, { key, identity: undefined, log });
    if (error) return false;
    takeBackRemoval(runtime, { key, identity });
    return true;
  }

  /** Albums that `resumeReturn` is looking at now, by local id. */
  const returning = new Set<string>();

  /**
   * The way back in for a phone that says "removed" while it is in the album, with the drive it has: the lists of
   * an earlier Remove can arrive after the accept that followed it. The lists here name the drive again then.
   */
  async function wronglyRemoved(runtime: FolderRuntime): Promise<JoinVia | undefined> {
    const { invite, notice, selfNs, shareKey } = runtime.record;
    const isWrong = ownNote(runtime.record)?.state === "in" && notice?.kind === "removed";
    if (!isWrong || !invite?.owner) return undefined;
    const removed = await readRemovedPeople(runtime.folderDrive, { log, timeoutMs: 5_000 });
    if (removed === undefined || removed.includes(selfKeyOf(runtime))) return undefined;
    const { code, owner } = invite;
    return { invite: { code, owner }, selfNs: selfNs ?? `member/${shareKey}` };
  }

  /** An accept has arrived for an album this phone has, but the lists here did not name it then: tries again. */
  async function resumeReturn(rt: FolderRuntime): Promise<void> {
    const ask = state.asks.find(
      (each) => each.status === "accepted" && each.shareKey === rt.record.shareKey,
    );
    if (ask) return completeAccepted(ask);
    const { id } = rt.record;
    if (returning.has(id)) return;
    returning.add(id);
    try {
      // An accept that looked needless when it came: this phone had not heard of a Remove before it.
      const listed = await listedKeys(rt);
      const via = listed.has(selfKeyOf(rt))
        ? await wronglyRemoved(rt)
        : await listedAsk(rt, { listed });
      if (via && (await takeUpAccept(rt, via))) await upgradePendingRole(rt);
    } finally {
      returning.delete(id);
    }
  }

  /**
   * The newest note about this phone's person says "out". Nobody gives them the album then, so the lists here can
   * be from before that Remove. An accept that is newer brings an "in" note with it.
   */
  function isNotedOut(runtime: FolderRuntime): boolean {
    return ownNote(runtime.record)?.state === "out";
  }

  /** Who this device is in the album: itself, or the person whose computer or new phone it is, by each of their phones. */
  function ownPhonesIn(record: FolderRecord): string[] {
    const saved = record.ofPerson ?? record.asPerson;
    if (saved === undefined) return [ownDrive.key];
    // Saved before this device knew all the phones that were lost before.
    return [...new Set([whoseDevice(saved).person, ...newPhones.phonesFor(ownDrive.key)])];
  }

  /** The Admin's note that counts for this device. */
  function ownNote(record: FolderRecord): MembershipNote | undefined {
    return noteOfPerson(record.notes ?? {}, { phones: ownPhonesIn(record) });
  }

  /** By which phone this device shows that it is in the album. */
  function personIn(record: FolderRecord): string {
    return ownNote(record)?.identity ?? ownPhonesIn(record)[0] ?? ownDrive.key;
  }

  /** Every drive the album's lists name, as they are here now. */
  async function listedKeys(runtime: FolderRuntime): Promise<Set<string>> {
    const { members } = await readRegistryIn(runtime.folderDrive);
    return new Set([...Object.keys(runtime.viewers), ...Object.keys(members)]);
  }

  interface ListedAskOptions {
    listed: ReadonlySet<string>;
  }

  /** The ask of this phone, through any link of this album, whose drive the lists name. */
  async function listedAsk(
    runtime: FolderRuntime,
    options: ListedAskOptions,
  ): Promise<JoinVia | undefined> {
    const { invite, askedCodes = [] } = runtime.record;
    if (!invite?.owner) return undefined;
    const { owner } = invite;
    for (const code of [invite.code, ...askedCodes]) {
      const selfNs = `ask/${code}`;
      const key = await deps.drives.keyOf(selfNs);
      if (options.listed.has(key)) return { invite: { code, owner }, selfNs };
    }
    return undefined;
  }

  /** The album's link is now the one in `via`. The code it had is kept: the lists may still come to name its drive. */
  function withAskOf(runtime: FolderRuntime, via: JoinVia) {
    const { invite, askedCodes = [] } = runtime.record;
    const { code } = via.invite;
    const others = [invite?.code, ...askedCodes].filter((each) => each !== code);
    const kept = [...new Set(others)].flatMap((each) => each ?? []);
    return {
      invite: { ...invite, ...via.invite },
      askedCodes: kept.length > 0 ? kept.slice(0, MAX_PAST_KEYS) : undefined,
    };
  }

  /**
   * The Admin accepted this phone for an album it has already, mostly after a Remove. The album stops being a
   * read-only copy, and goes on with the drive this phone asked with. False until the lists that arrived here
   * name that drive. Somebody who never left the album is not listed with it, so their accept is done at once.
   */
  async function takeUpAccept(runtime: FolderRuntime, via: JoinVia): Promise<boolean> {
    await withTimeout(runtime.folderDrive.update(), 5_000);
    await refreshViewers(runtime);
    if (isNotedOut(runtime)) return false;
    const listed = await listedKeys(runtime);
    const isListed = listed.has(selfKeyOf(runtime));
    const isRemoved = runtime.record.notice?.kind === "removed";
    const askKey = await deps.drives.keyOf(via.selfNs);
    const isOtherDrive = askKey !== selfKeyOf(runtime);
    const isStillIn = isListed && !listed.has(askKey);
    if (isStillIn && isOtherDrive) {
      if (isRemoved) return false;
      // The lists can be from before a Remove and this accept: `resumeReturn` looks again when they change.
      patchRecord(runtime, withAskOf(runtime, via));
      return true;
    }
    const mayHaveOther = isOtherDrive || isRemoved;
    if (!isListed && mayHaveOther) {
      const listedVia = listed.has(askKey) ? via : await listedAsk(runtime, { listed });
      if (!listedVia || !(await goOnWithDrive(runtime, listedVia))) return false;
    }
    if (isRemoved) {
      patchRecord(runtime, { notice: undefined, keptUntil: undefined });
      log("removed.letBackIn", { folder: short(runtime.record.id) });
    }
    if (isListed && !isRemoved) return true;
    await refreshMembersFor(runtime);
    armFolderWatchers(runtime);
    return true;
  }

  /**
   * The Admin let this phone in with another drive than the one it had. Its photos are copied over before the
   * album goes on with that drive: an app closed half-way still has the accept, and starts again from there.
   * False when they were removed again meanwhile.
   */
  async function goOnWithDrive(runtime: FolderRuntime, via: JoinVia): Promise<boolean> {
    const { record } = runtime;
    const fresh = await openSelfDrive(record.shareKey, {
      selfNs: via.selfNs,
      albumKey: albumKeyOf(record),
    });
    await clearLeftNote(fresh, { log });
    const old = runtime.selfDrive;
    // One photo that cannot be read keeps nobody out: `upgradePendingRole` tries once more.
    await catchUpFormerSelf(runtime, { old, key: old.key, to: fresh }).catch((thrown: unknown) =>
      log("error", { where: "return.copy", folder: short(record.id), err: errText(thrown) }),
    );
    // The copy can take long: a new Remove may have come meanwhile. A removed notice alone can be about the old drive.
    if (isNotedOut(runtime)) return false;
    await refreshViewers(runtime);
    if (!(await listedKeys(runtime)).has(fresh.key)) return false;
    const earlier = (record.formerSelf ?? []).filter((key) => key !== fresh.key);
    const former = [...new Set([selfKeyOf(runtime), ...earlier])];
    runtime.selfDrive = fresh;
    patchRecord(runtime, {
      role: "reader",
      driveKey: "",
      selfNs: via.selfNs,
      formerSelf: former.slice(0, MAX_PAST_KEYS),
      ...withAskOf(runtime, via),
      notice: undefined,
      keptUntil: undefined,
      // It was let in by itself, and does not only look on for its person any more.
      ...(record.ofPerson && { ofPerson: undefined, asPerson: record.ofPerson }),
    });
    void refreshServing(runtime);
    return true;
  }

  /** What answering a request in `rt` needs from this store. */
  function respondPorts(rt: FolderRuntime): RespondPorts {
    return {
      folderDrive: rt.folderDrive,
      log,
      viewers: () => rt.viewers,
      keepViewers: (viewers) => {
        rt.viewers = viewers;
      },
      recordAnswer: (identity, options: RecordAnswerOptions) => {
        const trail = answerTrail(rt, identity);
        const isOutOwed = rt.record.outOwed?.includes(identity) ?? false;
        const wasIn = rt.record.notes?.[identity]?.state === "in" || trail.answer === "accepted";
        if (options.seat) {
          const news = { type: "acceptStarted", payload: options.seat } as const;
          const standings = tellPerson(standingsIn(rt.record), { identity, news });
          // `setAnswer` saves both in one go.
          for (const target of [rt.record, state.folders.find(({ id }) => id === rt.record.id)]) {
            if (!target) continue;
            target.standings = standings;
            // Let in again: an "out" still owed for an earlier leave would end this accept.
            const owed = (target.outOwed ?? []).filter((each) => each !== identity);
            target.outOwed = owed.length > 0 ? owed : undefined;
          }
        }
        const answeredAt = trail.answer === "accepted" ? trail.declinedAsk : undefined;
        const askedAt = options.seat && (askTimes.get(options.seat.key) ?? answeredAt);
        setAnswer(rt, identity, options.answer);
        if (askedAt !== undefined) keepAskTime(rt, { identity, askedAt });
        return () => {
          // Their "in" can be on its way already, also through the helper: only an "out" ends it there.
          const isSaidIn = !wasIn && rt.record.notes?.[identity]?.state === "in";
          if (isOutOwed || isSaidIn) patchRecord(rt, { outOwed: withOutsOwed(rt, [identity]) });
          tell(rt, { identity, news: { type: "seatFailed" } });
          setAnswer(rt, identity, undefined);
          restoreAnswerTrail(rt, identity, trail);
          if (isSaidIn) void learnRemoved().catch(answerErr("notes"));
        };
      },
      rememberDeclinedAsk: (asked) => rememberDeclinedAsk(rt, asked),
      denyForSession: (key) => {
        deniedRequesters.add(key);
      },
      seatFor: (identity, options: SeatForOptions) => {
        const moving = identity === undefined ? undefined : rt.record.moving?.[identity];
        return {
          color: pickColor(
            takenColors(options.registry, rt.viewers, movingColors(rt, identity)),
            moving?.color,
          ),
          addedAt: moving?.addedAt,
          joinedAs: moving?.name,
        };
      },
      loadMemberDrive: async (key, options: LoadMemberDriveOptions) => {
        await loadMemberDrive(rt, key, options.name);
        return rt.memberDrives.get(key);
      },
      identityOfDrive,
      async forgetFormer(identity, options) {
        const { key } = options;
        await forgetFormer(rt, { identity, key });
        if (identity !== undefined) await listEarlierDrives(rt, { identity, key });
      },
      changed: (change) => deps.onChanged({ ...change, folderId: rt.record.id }),
      deliverAnswers: (identity) => {
        void deliverAnswers(identity).catch(answerErr("deliver"));
      },
      readRequests: () => readRequestsFromPeers(rt),
      isRefusedReturn: (request) => isRefusedReturn(request, returnFacts(rt)),
      readRegistry: () => readRegistryIn(rt.folderDrive),
      requester: (key) => ({
        identity: requesterIdentity.get(key),
        viaInvite: inviteRequesters.has(key),
      }),
    };
  }

  interface MoveOwedOptions {
    key: string;
    /** True marks the move owed; false takes the mark back. */
    owed: boolean;
  }

  /** Sets or clears `options.key`'s owed key move on the runtime's record and the persisted one. */
  function setMoveOwed(rt: FolderRuntime, options: MoveOwedOptions) {
    const { key, owed } = options;
    const persisted = state.folders.find((f) => f.id === rt.record.id);
    for (const target of persisted ? [rt.record, persisted] : [rt.record]) {
      const others = (target.moveOwed ?? []).filter((k) => k !== key);
      if (owed) target.moveOwed = [key, ...others];
      else if (others.length > 0) target.moveOwed = others;
      else delete target.moveOwed;
    }
    saveState();
  }

  /**
   * Ports for the report, list and dismiss steps (flags/flags.ts). The Admin's list reads member drives and the viewer drives this phone opens for `/device.json`.
   * A removed viewer leaves the list, same as a removed member: its drive is no longer read.
   */
  function flagsPorts(rt: FolderRuntime): FlagsPorts {
    const drivePort = (d: Drive, driveKey: string, name: string): FlagDrivePort => ({
      driveKey,
      name,
      readText: () => readFlagsFile(d),
    });
    return {
      own: {
        ...drivePort(rt.selfDrive, selfKeyOf(rt), state.name),
        writeText: async (text) => {
          await rt.selfDrive.put(FLAGS_PATH, Buffer.from(text));
        },
      },
      members: async () => {
        const readers = new Map<string, Drive>(rt.memberDrives);
        const viewerKeys = [
          ...Object.keys(rt.viewers),
          ...Object.values(rt.record.movingUnknown ?? {})
            .filter((entry) => entry.role === "reader")
            .map((entry) => entry.key),
        ];
        for (const key of viewerKeys) {
          if (key === selfKeyOf(rt) || key === adminKeyOf(rt) || readers.has(key)) continue;
          const open = viewerDeviceDrives.get(key);
          if (open) readers.set(key, open.drive);
          else openViewerDevice(rt, key);
        }
        return [...readers].map(([key, d]) => drivePort(d, key, nameOf(rt, key) ?? UNKNOWN_DEVICE));
      },
      isAdmin: rt.record.role === "creator",
      dismissed: () => rt.record.dismissedFlags ?? [],
      saveDismissed: async (ids) => {
        rt.record.dismissedFlags = ids.length > 0 ? ids : undefined;
        const persisted = state.folders.find((f) => f.id === rt.record.id);
        if (persisted) persisted.dismissedFlags = rt.record.dismissedFlags;
        saveState();
      },
      newId: () => crypto.randomUUID(),
      now: () => Date.now(),
    };
  }

  interface GoneOptions {
    /** The drive key they had in the album. */
    key: string;
    identity: string | undefined;
  }

  /** Admin: the end of a Remove or a leave, once the lists are written. Their earlier drives and their place among the people still following an earlier move go too; the album keeps its drives and its invite link. Resolves to why it failed, or undefined. */
  async function finishRemove(
    rt: FolderRuntime,
    options: GoneOptions,
  ): Promise<string | undefined> {
    const { key, identity } = options;
    try {
      await dropEarlierOf(rt, options);
      // A key they have not fetched yet must not be there for them later.
      if (identity !== undefined && rt.record.keyEntries?.[identity.toLowerCase()]) {
        const [entryError] = await deleteKeyEntry(await adminKeyring(rt.record.id), { identity });
        if (entryError) return entryError.message;
        noteKeyEntries(rt.record, { sealed: {}, dropped: [identity] });
      }
    } catch (thrown: unknown) {
      log("error", { where: "finishRemove", folder: short(rt.record.id), err: errText(thrown) });
      return errText(thrown);
    }
    const isTheirs = (id: string, moved: { key: string }) => id === identity || moved.key === key;
    const staying = <T extends { key: string }>(moving: Record<string, T> | undefined) => {
      const left = Object.entries(moving ?? {}).filter(([id, moved]) => !isTheirs(id, moved));
      return left.length > 0 ? Object.fromEntries(left) : undefined;
    };
    patchRecord(rt, {
      moving: staying(rt.record.moving),
      movingUnknown: staying(rt.record.movingUnknown),
    });
    if (rt.record.handover?.to.key === key && !rt.record.handover.written) {
      patchRecord(rt, { handover: undefined });
      log("handover.cancelled", { folder: short(rt.record.id) });
    }
    setMoveOwed(rt, { key, owed: false });
    return undefined;
  }

  /** Admin: takes a person's own drives off the album's earlier list, so the photos on them leave the album too. */
  async function dropEarlierOf(rt: FolderRuntime, options: GoneOptions): Promise<void> {
    const { key, identity } = options;
    const earlier = rt.record.earlier ?? [];
    const rest: typeof earlier = [];
    for (const entry of earlier) {
      const isOwn =
        rt.record.formerSelf?.includes(entry.key) || pastAdminKeys(rt.record).includes(entry.key);
      const isTheirs =
        entry.key === key ||
        (!isOwn && identity !== undefined && (await identityOfMember(rt, entry.key)) === identity);
      if (!isTheirs) rest.push(entry);
    }
    if (rest.length === earlier.length) return;
    const file: EarlierFile = { version: 1, earlier: rest };
    await rt.folderDrive.put(DRIVE_PATH_EARLIER, Buffer.from(JSON.stringify(file)));
    patchRecord(rt, { earlier: rest.length > 0 ? rest : undefined });
  }

  interface StartRemovalOptions extends MarkRemovalOptions {
    key: string;
    /** The other drive keys the album lists them under, marked in the same save: a Remove stopped after the first place still takes the rest. */
    alsoTheirs: readonly string[];
  }

  /** Admin: saves a Remove before its first list changes. Kept by drive key until it is finished, also when it is known who they are: after a restart only the key is sure to be known. */
  function startRemoval(rt: FolderRuntime, options: StartRemovalOptions): void {
    const { key, alsoTheirs, identity, at } = options;
    const owed = rt.record.moveOwed ?? [];
    const before = owed.includes(key) ? rt.record.unknownRemovals?.[key] : undefined;
    const removal = before ?? { name: options.name || "Unknown device", at };
    const places = [key, ...alsoTheirs];
    const moveOwed = [...places, ...owed.filter((each) => !places.includes(each))];
    // The Remove can be the first to read whose drive it is: whoever it was saved for goes too.
    const others = places
      .flatMap((each) => [rt.record.holders?.[each] ?? [], presence.identities.get(each) ?? []])
      .flat()
      .filter((each) => each !== identity);
    const holders = holdersOf(rt.record, servingOptionsOf(rt));
    const withoutPlace = others.filter(
      (each) => !hasPlace(rt.record, { identity: each, holders, going: moveOwed }),
    );
    const going = [...withoutPlace, ...(identity === undefined ? [] : [identity])];
    patchRecord(rt, {
      moveOwed,
      // With the marks, in one save: from here on they get nothing, also after a restart.
      standings: going.reduce(
        (standings, each) =>
          tellPerson(standings, { identity: each, news: { type: "removeStarted" } }),
        standingsIn(rt.record),
      ),
      outOwed: withOutsOwed(rt, withoutPlace),
      unknownRemovals: {
        ...rt.record.unknownRemovals,
        ...Object.fromEntries(places.map((each) => [each, removal])),
      },
      ...(identity !== undefined && {
        removals: { ...rt.record.removals, [identity]: removal },
      }),
    });
    cutOffRemoved();
  }

  /** Admin: they are in the album, after a Remove that wrote nothing or because they were let in again. */
  function takeBackRemoval(rt: FolderRuntime, options: GoneOptions): void {
    const { key, identity } = options;
    const { [key]: _byKey, ...unknown } = rt.record.unknownRemovals ?? {};
    const { [identity ?? ""]: _byIdentity, ...known } = rt.record.removals ?? {};
    const owed = (rt.record.moveOwed ?? []).filter((each) => each !== key);
    patchRecord(rt, {
      moveOwed: owed.length > 0 ? owed : undefined,
      unknownRemovals: Object.keys(unknown).length > 0 ? unknown : undefined,
      removals: Object.keys(known).length > 0 ? known : undefined,
    });
  }

  /** Admin: keeps who was removed, by identity once that is known and by drive key until then. A Remove from an earlier version saved neither. */
  function keepRemoval(rt: FolderRuntime, options: GoneOptions): void {
    const { key, identity } = options;
    const { [key]: byKey, ...unknown } = rt.record.unknownRemovals ?? {};
    const byIdentity = identity === undefined ? undefined : rt.record.removals?.[identity];
    const removal = byKey ??
      byIdentity ?? { name: nameOf(rt, key) ?? UNKNOWN_DEVICE, at: Date.now() };
    if (identity === undefined) {
      patchRecord(rt, { unknownRemovals: { ...unknown, [key]: removal } });
      return;
    }
    patchRecord(rt, {
      removals: { ...rt.record.removals, [identity]: removal },
      unknownRemovals: Object.keys(unknown).length > 0 ? unknown : undefined,
    });
  }

  /** Admin: what is left of a Remove once the lists and the removed note are written. Resolves to why it failed, or undefined. */
  async function endRemoval(rt: FolderRuntime, options: GoneOptions): Promise<string | undefined> {
    const unsigned = await writeOutNote(rt, options);
    if (unsigned) return unsigned;
    // Whoever the Admin removes gets nothing new from anybody, also when that takes in somebody who stayed: they ask again.
    const stillOwed = await signOutsOwed(rt, { areSuspectsOut: options.identity === undefined });
    if (stillOwed) return stillOwed;
    // Before the mark goes: a Remove still marked is finished without it, a finished one is never looked at again.
    keepRemoval(rt, options);
    await signForFormerKeys(rt);
    return finishRemove(rt, options);
  }

  /** What removing a person from `rt` needs from this store. `alsoTheirs`: their other places in the album, still to be taken. */
  function removePorts(rt: FolderRuntime, alsoTheirs: readonly string[] = []): RemoveMemberPorts {
    return {
      folderDrive: rt.folderDrive,
      log,
      keepViewers: (viewers) => {
        rt.viewers = viewers;
      },
      markMoveOwed(key, removal) {
        startRemoval(rt, { key, alsoTheirs, ...removal });
        // The lists of the phone this one took over from do not bring them back.
        setSeen(rt, { key, isSeen: true });
      },
      clearMoveOwed: (key, options) => {
        for (const each of [key, ...alsoTheirs]) {
          takeBackRemoval(rt, { key: each, identity: options.identity });
          if (options.identity !== undefined) {
            tell(rt, { identity: options.identity, news: { type: "removeTakenBack" } });
          }
        }
      },
      leaving: (key) => formerSnapshot(rt, key),
      identityOf: (key) => identityOfMember(rt, key),
      clearAnswer: async (identity) => {
        dropWaysBackIn(rt, { identity });
        if (identity === undefined) return;
        const spared = await acceptedWithOwnPlace(rt);
        // A signed "in" note says this phone met them itself: only an unknown Remove can be about them.
        const { notes = {} } = rt.record;
        const ended = acceptedWithoutPlace(rt).filter((each) => {
          return !spared.has(each) && notes[each]?.state !== "in";
        });
        endAccepts(rt, { ended });
      },
      noteFormer: (leaving, options: NoteFormerOptions) =>
        noteFormer(
          rt,
          leaving && { ...leaving, album: deps.drives.discoveryKeyOf(rt.record.shareKey) },
          options.identity,
        ),
      denyForSession: (key) => {
        deniedRequesters.add(key);
      },
      finishRemove: async (key, options) => {
        const failed = await endRemoval(rt, { key, identity: options.identity });
        if (failed) scheduleOwedMove(rt, 0);
        return failed;
      },
      refreshMembers: async () => {
        await refreshMembersFor(rt);
        armFolderWatchers(rt);
      },
      changed: (change) => deps.onChanged({ ...change, folderId: rt.record.id }),
      refreshViewers: async () => {
        await refreshViewers(rt);
        return rt.viewers;
      },
      readRegistry: () => readRegistryIn(rt.folderDrive),
      isSelf: (key) => key === selfKeyOf(rt) || key === ownDrive.key,
      stillMoving: (key) =>
        Object.values(rt.record.moving ?? {}).some((m) => m.key === key) ||
        Object.values(rt.record.movingUnknown ?? {}).some((m) => m.key === key),
      moveOwed: (key) => (rt.record.moveOwed ?? []).includes(key),
    };
  }

  // --- Members machine: one person already in an album, on the Admin's phone. ---

  type MembershipActor = ReturnType<typeof membershipMachine.create>;
  /** One actor per album and person, kept only while a change for them is being saved. */
  const memberships = new Map<string, MembershipActor>();
  /** Why the last Make Collaborator for a person failed, so the caller gets the same refusal as before. */
  const lastRefusal = new Map<string, EitherResult<{ ok: boolean }>>();

  /** Admin: gives a colour seat to everyone the lists hold without one (albums from before seats
   * existed). Reads both lists again inside the one-change-at-a-time lock and writes a file only
   * when something changed. */
  async function fillMissingColors(rt: FolderRuntime): Promise<void> {
    if (isHandedOn(rt.record)) return;
    await refreshViewers(rt);
    const registry = await readRegistryIn(rt.folderDrive);
    const filled = fillColors(registry, { version: 1, viewers: rt.viewers });
    if (filled.membersChanged) {
      await rt.folderDrive.put(DRIVE_PATH_MEMBERS, Buffer.from(JSON.stringify(filled.registry)));
    }
    if (filled.viewersChanged) {
      await rt.folderDrive.put(DRIVE_PATH_VIEWERS, Buffer.from(JSON.stringify(filled.viewers)));
    }
    if (filled.membersChanged || filled.viewersChanged) {
      await refreshMembersFor(rt);
      deps.onChanged({ cause: "enroll", folderId: rt.record.id });
    }
  }

  /** Admin: a Viewer becomes a Collaborator. */
  async function makeCollaboratorNow(rt: FolderRuntime, key: string) {
    await refreshViewers(rt);
    const registry = await readRegistryIn(rt.folderDrive);
    setSeen(rt, { key, isSeen: false });
    const [upErr] = await makeViewerMember(rt.folderDrive, {
      viewers: { version: 1, viewers: rt.viewers },
      registry,
      memberKey: key,
    });
    const id = `${rt.record.id}/${key}`;
    if (upErr) {
      lastRefusal.set(
        id,
        upErr.kind === "no-such-viewer"
          ? err(PhotoError.NOT_FOUND, "No such Viewer")
          : upErr.kind === "already-enrolled"
            ? err(PhotoError.ALREADY_ENROLLED, upErr.message)
            : err(ErrorCode.HOST_ERROR, `Cannot let the Viewer add photos: ${upErr.message}`),
      );
      return Either.left({ reason: upErr.message });
    }
    lastRefusal.delete(id);
    await refreshMembersFor(rt);
    deps.onChanged({ cause: "enroll", folderId: rt.record.id, memberKey: key });
    return Either.right();
  }

  interface DropInvitationOptions {
    identity: string;
  }

  interface OwnPlaceOptions {
    /** The drive they ask with. */
    key: string;
    identity: string;
    viaInvite: boolean;
  }

  interface DropWaysBackInOptions {
    /** Unset when nothing on this phone says who the person is. */
    identity: string | undefined;
    /** The drive key of the person going, when they are still among the drives here. */
    going?: string;
  }

  /** Admin: someone removed or gone gets back in only by a new tap. When it is not known who they are, the open
   * invitations of everyone not known to be in the album end, as any could be theirs; those friends are invited again. */
  function dropWaysBackIn(runtime: FolderRuntime, options: DropWaysBackInOptions): void {
    const { identity } = options;
    const { record } = runtime;
    const { answers = {}, invited = [], offerOwed = {}, heldAsks = {} } = record;
    const everyone = [answers, offerOwed, heldAsks].flatMap((byIdentity) =>
      Object.keys(byIdentity),
    );
    // The person going is still among the drives here, and who they are can arrive while the album looks for it.
    const staying = [...runtime.memberDrives.keys()].filter(
      (key) => key !== options.going && !record.moveOwed?.includes(key),
    );
    const holders = holdersOf(record, servingOptionsOf(runtime));
    const placed = Object.keys(holders).filter((key) => {
      return key !== options.going && !record.moveOwed?.includes(key);
    });
    const inAlbum = new Set([
      ...staying.map((key) => presence.identities.get(key)),
      ...placed.map((key) => holders[key]),
    ]);
    const couldBeTheirs = [...new Set([...everyone, ...invited])].filter(
      (each) => !inAlbum.has(each),
    );
    if (identity === undefined) {
      const accepted = couldBeTheirs.filter((each) => answers[each] === "accepted");
      // Somebody let in whose drive is not known either: their note goes on giving them the album.
      const { notes = {}, moving = {} } = record;
      const noted = Object.keys(notes).filter((each) => {
        return notes[each]?.state === "in" && !inAlbum.has(each) && moving[each] === undefined;
      });
      endAccepts(runtime, { ended: [...new Set([...accepted, ...noted])] });
    } else if (answers[identity] === "accepted") {
      setAnswer(runtime, identity, undefined);
    }
    for (const each of identity === undefined ? couldBeTheirs : [identity]) {
      dropInvitation(runtime, { identity: each });
    }
  }

  /** Admin: everybody accepted who holds no drive that stays in the album. */
  function acceptedWithoutPlace(runtime: FolderRuntime): string[] {
    const { record } = runtime;
    const holders = holdersOf(record, servingOptionsOf(runtime));
    const staying = Object.keys(holders).filter((key) => !record.moveOwed?.includes(key));
    const placed = new Set([
      ...staying.map((key) => holders[key]),
      ...Object.keys(record.moving ?? {}),
    ]);
    return Object.entries(record.answers ?? {}).flatMap(([identity, answer]) => {
      return answer === "accepted" && !placed.has(identity) ? [identity] : [];
    });
  }

  interface EndAcceptsOptions {
    /** The identities whose accept ends. */
    ended: readonly string[];
  }

  /**
   * Admin, at a Remove: these accepts end, as the person removed may have asked under that identity too. An "in"
   * note already signed for one goes on giving them the album, so its "out" is owed.
   */
  function endAccepts(runtime: FolderRuntime, options: EndAcceptsOptions): void {
    const { ended } = options;
    if (ended.length === 0) return;
    for (const identity of ended) setAnswer(runtime, identity, undefined);
    const noted = new Set(ended.filter((each) => runtime.record.notes?.[each]?.state === "in"));
    patchRecord(runtime, {
      outOwed: withOutsOwed(runtime, [...noted]),
      standings: ended.reduce(
        (standings, identity) =>
          tellPerson(standings, {
            identity,
            news: { type: noted.has(identity) ? "removeStarted" : "acceptEnded" },
          }),
        standingsIn(runtime.record),
      ),
    });
    cutOffRemoved();
  }

  /**
   * Admin, at the Remove of somebody known: whoever v0.6.0 accepted while their phone was off has a drive on the
   * lists that no device file names yet. Their ask, on their own identity drive, says which one it is. That is
   * only their word, so it keeps their accept and nothing else.
   */
  async function acceptedWithOwnPlace(runtime: FolderRuntime): Promise<Set<string>> {
    const waiting = acceptedWithoutPlace(runtime);
    if (waiting.length === 0) return new Set();
    const { id, name, shareKey, invite, retiredInvites = [] } = runtime.record;
    const codes = [invite?.code, ...retiredInvites].flatMap((code) => code ?? []);
    const read = await Promise.all(
      codes.map((inviteCode) => {
        const reading = readJoinRequests(driveOutboxOf, {
          identities: waiting,
          folder: { id, name, shareKey, inviteCode },
          openSealed: (sealed) => deps.drives.openSealed(sealed),
          log,
        });
        return withTimeout(reading, 3_000);
      }),
    );
    const listed = new Set([
      ...Object.keys((await readRegistryIn(runtime.folderDrive)).members),
      ...Object.keys(runtime.viewers),
    ]);
    const known = holdersOf(runtime.record, servingOptionsOf(runtime));
    const requests = read.flatMap((each) => each?.requests ?? []);
    return new Set(
      requests.flatMap(({ identity, request: { requesterKey }, viaInvite }) => {
        const isFree = listed.has(requesterKey) && known[requesterKey] === undefined;
        return viaInvite && isFree ? [identity] : [];
      }),
    );
  }

  /**
   * Admin: whether an ask is for a place that is still listed for them, though their accept ended. Without this
   * they could never ask again. Never for a place that is known to be somebody else's.
   */
  function asksForOwnPlace(runtime: FolderRuntime, ask: OwnPlaceOptions): boolean {
    if (!ask.viaInvite || runtime.record.answers?.[ask.identity] !== undefined) return false;
    const holder = holdersOf(runtime.record, servingOptionsOf(runtime))[ask.key];
    return holder === undefined || holder === ask.identity;
  }

  interface AnswerOwnPlaceOptions {
    key: string;
    approve: boolean;
  }

  /**
   * Admin: how to answer such an ask. A No leaves the place on the lists when nobody is known to hold it: the
   * asker may have named the drive of somebody else, who must not go for that. Undefined for any other ask.
   */
  function ownPlaceOf(
    runtime: FolderRuntime,
    options: AnswerOwnPlaceOptions,
  ): OwnPlace | undefined {
    const { key, approve } = options;
    const identity = requesterIdentity.get(key);
    if (runtime.record.role !== "creator" || identity === undefined) return undefined;
    const ask = { key, identity, viaInvite: inviteRequesters.has(key) };
    if (!asksForOwnPlace(runtime, ask)) return undefined;
    const isTheirs = holdersOf(runtime.record, servingOptionsOf(runtime))[key] === identity;
    const goes = approve || isTheirs;
    return { takeOff: () => (goes ? takePlaceOff(runtime, { key }) : Promise.resolve()) };
  }

  interface TakePlaceOffOptions {
    /** The drive to take off. */
    key: string;
  }

  /** Admin: takes a drive off whichever list has it. */
  async function takePlaceOff(runtime: FolderRuntime, options: TakePlaceOffOptions): Promise<void> {
    const { key } = options;
    await refreshViewers(runtime);
    if (runtime.viewers[key]) {
      const viewers = { version: 1, viewers: runtime.viewers } as const;
      setSeen(runtime, { key, isSeen: true });
      const [error, next] = await removeViewer(runtime.folderDrive, { viewers, viewerKey: key });
      if (error) log("error", { where: "takePlaceOff", err: error.message });
      else runtime.viewers = next.viewers;
    }
    const { members } = await readRegistryIn(runtime.folderDrive);
    if (!members[key]) return;
    setSeen(runtime, { key, isSeen: true });
    const [error] = await removeAlbumMember(runtime.folderDrive, { memberKey: key, log });
    if (error) log("error", { where: "takePlaceOff", err: error.message });
  }

  /** Admin: ends a friend's invitation, sent or still waiting, so nothing lets them in without a new tap. */
  function dropInvitation(runtime: FolderRuntime, options: DropInvitationOptions): void {
    const { identity } = options;
    const { record } = runtime;
    // Still being sent, it would be saved as an open invite once their phone answers.
    const sending = `${identity}:${record.invite?.code}`;
    if (offerWaiters.has(sending)) takenBackOffers.add(sending);
    for (const target of [record, state.folders.find((folder) => folder.id === record.id)]) {
      if (!target) continue;
      const left = (target.invited ?? []).filter((invited) => invited !== identity);
      target.invited = left.length > 0 ? left : undefined;
      target.offerOwed = dropOwed(target.offerOwed, identity);
      target.heldAsks = withoutHeld(target.heldAsks, [identity]);
      target.invitedRoles = keepInvitedRoles(target.invitedRoles, target.invited, target.offerOwed);
    }
    saveState();
  }

  interface MarkLeftOptions {
    key: string;
    drive: Drive;
    /** Another drive of theirs is off the lists already, and said so. */
    isToldAlready?: boolean;
  }

  /** Admin: another drive of somebody who left goes too. */
  async function markOtherLeft(rt: FolderRuntime, options: DriveKeyOptions): Promise<void> {
    const { key } = options;
    const held = rt.memberDrives.get(key) ?? viewerDeviceDrives.get(key)?.drive;
    const albumKey = driveAlbumKey(rt.record, key);
    const drive = held ?? (await openDriveWithTopic(key, { server: false, albumKey }));
    try {
      await markLeftNow(rt, { key, drive, isToldAlready: true });
    } finally {
      if (!held) await deps.drives.release(drive).catch(() => {});
    }
  }

  /** Admin: a person whose drive says they left is taken off whichever list holds them and noted as left. */
  async function markLeftNow(rt: FolderRuntime, options: MarkLeftOptions) {
    const { key, drive, isToldAlready } = options;
    const leaver = (await albumPeople(rt)).find((p) => p.key === key)?.name;
    const registry = await readRegistryIn(rt.folderDrive);
    const holders = holdersOf(rt.record, servingOptionsOf(rt));
    const identity = (await identityOfDrive(drive)) ?? holders[key];
    // Before the lists: a leave cut short here is found again while they are still listed.
    const unfinished = await finishRemove(rt, { key, identity });
    if (unfinished) return Either.left({ reason: unfinished });
    // Before the lists too: a phone stopped in between still knows whose "out" to sign.
    if (identity !== undefined) {
      const news = { type: "leaveRead" } as const;
      const standings = tellPerson(standingsIn(rt.record), { identity, news });
      patchRecord(rt, { standings, outOwed: withOutsOwed(rt, [identity]) });
      // Before the lists: whoever reads them without the leaver finds why, also when this phone stops in between.
      const isStillIn = (await listedIdentities(rt, { except: key })).includes(identity);
      const [unlisted] = isStillIn
        ? [null]
        : await addRemovedPerson(rt.folderDrive, { key, identity, log });
      if (unlisted) return Either.left({ reason: unlisted.reason });
    } else {
      dropWaysBackIn(rt, { identity, going: key });
    }
    setSeen(rt, { key, isSeen: true });
    if (registry.members[key]) {
      await noteFormer(rt, markLeft(await formerSnapshot(rt, key)), identity);
      const [removeErr] = await removeAlbumMember(rt.folderDrive, { memberKey: key, log });
      if (removeErr) {
        log("error", { where: "dropMemberWhoLeft", err: removeErr.message });
        return Either.left({ reason: removeErr.message });
      }
      if (identity !== undefined) setAnswer(rt, identity, undefined);
      dropWaysBackIn(rt, { identity, going: key });
    } else {
      const snapshot = await formerSnapshot(rt, key);
      // Re-read right before the write: a Viewer seated during the awaits above
      // must not be overwritten by the stale copy.
      const fresh = await readViewers(rt.folderDrive, { log });
      const [removeErr, next] = await removeViewer(rt.folderDrive, {
        viewers: fresh,
        viewerKey: key,
      });
      if (removeErr) {
        log("error", { where: "dropViewerWhoLeft", err: removeErr.message });
        return Either.left({ reason: removeErr.message });
      }
      await noteFormer(rt, markLeft(snapshot), identity);
      rt.viewers = next.viewers;
      if (identity !== undefined) setAnswer(rt, identity, undefined);
      dropWaysBackIn(rt, { identity, going: key });
    }
    // Every phone still has their "in" note, which would go on giving them the album.
    const unsigned =
      identity === undefined ? await signOutsOwed(rt) : await writeOutNote(rt, { key, identity });
    if (unsigned) log("error", { where: "signLeaverOut", err: unsigned });
    else if (identity !== undefined) dropOutOwed(rt, { identity });
    if (leaver !== undefined && !isToldAlready) {
      const whoLeft = [...(rt.record.whoLeft ?? []), peerName(leaver, leaver)];
      for (const target of [rt.record, state.folders.find((f) => f.id === rt.record.id)]) {
        if (target) target.whoLeft = whoLeft;
      }
      saveState();
    }
    await refreshMembersFor(rt);
    deps.onChanged({ cause: "enroll", folderId: rt.record.id, memberKey: key });
    return Either.right();
  }

  const onePerPerson = oneAtATime();
  /** Filing an ask and pruning the outbox take turns, so a prune cannot drop a
   * just-filed ask and filing cannot bring back a cancelled one. */
  const outboxTurn = oneAtATime();

  /** Finds the person's actor and sends it one event, one caller at a time per person, so a second caller finds the change the first started. */
  function sendToMember(
    rt: FolderRuntime,
    key: string,
    drive: Drive | undefined,
    send: (actor: MembershipActor) => void,
  ) {
    return onePerPerson(`${rt.record.id}/${key}`, async () => {
      const actor = await membershipOf(rt, key, drive);
      if (actor) send(actor);
      return actor;
    });
  }

  /** What a caller hears when the machine did not take Make Collaborator. */
  function membershipRefusal(actor: MembershipActor): EitherResult<{ ok: boolean }> {
    const name = actor.state.name;
    if (name === "markingAsLeft" || name === "leftAlbum")
      return err(PhotoError.NOT_FOUND, "They left the album");
    return err(ErrorCode.HOST_ERROR, "Another change for them is still being saved");
  }

  function membershipPort(
    rt: FolderRuntime,
    key: string,
    drive: Drive | undefined,
  ): MembershipPort {
    return {
      makeCollaborator: () => oneChangePerAlbum(rt.record.id, () => makeCollaboratorNow(rt, key)),
      markLeft: () =>
        oneChangePerAlbum(rt.record.id, async () => {
          if (!drive) return Either.left({ reason: "No drive to read" });
          const others = otherDrivesOf(rt, { key });
          const left = await markLeftNow(rt, { key, drive });
          // The drives of the phone it replaced say nothing by themselves.
          for (const other of others) await markOtherLeft(rt, { key: other });
          return left;
        }),
    };
  }

  /** The person's actor, started from the Admin's lists (the registry wins); undefined when neither lists them. A change in flight keeps its actor; otherwise the lists are read again, since Make Viewer and Remove change them outside the machine. */
  async function membershipOf(
    rt: FolderRuntime,
    key: string,
    drive?: Drive,
  ): Promise<MembershipActor | undefined> {
    const id = `${rt.record.id}/${key}`;
    const existing = memberships.get(id);
    const name = String(existing?.state.name);
    if (name === "makingCollaborator" || name === "markingAsLeft") return existing;
    await refreshViewers(rt);
    const registry = await readRegistryIn(rt.folderDrive);
    memberships.delete(id);
    const listed = registry.members[key] ?? rt.viewers[key];
    if (!listed) return undefined;
    const actor = membershipMachine.create({
      port: membershipPort(rt, key, drive ?? rt.memberDrives.get(key)),
      start: { role: registry.members[key] ? "member" : "reader", joinedAt: listed.addedAt },
    });
    memberships.set(id, actor);
    return actor;
  }

  // --- Archive, delete for everyone (#186). ---------------------------------

  type LifecycleActor = ReturnType<typeof albumLifecycleMachine.create>;
  /** One actor per album, built when first needed. */
  const lifecycles = new Map<string, LifecycleActor>();

  /** Sets the saved lifecycle mark on the runtime's record and the persisted one. */
  function markLifecycle(rt: FolderRuntime, mark: FolderRecord["lifecycle"]) {
    for (const target of [rt.record, state.folders.find((f) => f.id === rt.record.id)]) {
      if (!target) continue;
      if (mark === undefined) delete target.lifecycle;
      else target.lifecycle = mark;
    }
    // Before anything is deleted for it: the person's computers keep the album as it is.
    if (mark === "leaving" || mark === "deleting") {
      computerAlbums.albumGone({ id: rt.record.id, shareKey: rt.record.shareKey });
    }
    saveState();
  }

  function lifecyclePort(rt: FolderRuntime): AlbumLifecyclePort {
    return {
      adminListsYou: async () => {
        if (rt.record.role === "member") {
          // A Collaborator the Admin made a Viewer leaves as a Viewer: watch the Viewers list.
          await refreshViewers(rt);
          becomeViewerIfListed(rt);
          return true;
        }
        if (rt.record.role !== "reader" || rt.record.notice?.kind === "removed") return false;
        // This phone's copy of the Admin's list can trail the Admin's accept: look again before concluding the Admin does not list us.
        return listedWithin({
          isListed: async () => {
            await refreshViewers(rt);
            return rt.viewers[selfKeyOf(rt)] !== undefined;
          },
          tries: 12,
          waitMs: 250,
        });
      },
      writeLeftNote: async () => {
        // A locked album has no key to write its note with: the copy is still left.
        if (rt.locked) return Either.right();
        const [error] = await writeLeftNote(rt.selfDrive, { at: Date.now() });
        return error ? Either.left(error) : Either.right();
      },
      writeDeleteNote: async () => {
        // A locked album has no key to write its note with: the copy is still removed.
        if (rt.locked) return Either.right();
        // A restart while deleting keeps the first list: the members are not loaded then.
        if (rt.record.toDrop === undefined) await listToDrop(rt);
        const [error] = await writeDeleteNote(rt.folderDrive, {
          adminName: state.name,
          at: Date.now(),
        });
        return error ? Either.left(error) : Either.right();
      },
      removeCopy: (keep) => removeAlbumCopy(rt, keep),
      forget: () =>
        forgetDrives(
          rt.folderDrive,
          rt.selfDrive,
          rt.record.selfNs ?? `member/${rt.record.shareKey}`,
        ),
    };
  }

  /** Admin: saves who has the album, before the delete note tells them to drop it. */
  async function listToDrop(rt: FolderRuntime): Promise<void> {
    // After a restart while deleting, nobody's drive is open yet: open them, or no entry knows who it is.
    await refreshViewers(rt);
    for (const entry of listedDrives(rt, await readRegistryIn(rt.folderDrive))) {
      await loadMemberDrive(rt, entry.key, entry.name);
    }
    // Verifies who each one is from their drives here: only a known phone can come off.
    await resolveSwarmKeys();
    const toDrop: ToDrop = {};
    for (const person of await albumPeople(rt)) {
      // Nothing of this person's drive is here: their phone never got the album.
      const identity = presence.identities.get(person.key);
      if (person.self || identity === undefined) continue;
      toDrop[person.key] = { name: person.name, identity };
    }
    if (Object.keys(toDrop).length > 0) patchRecord(rt, { toDrop });
  }

  /** Drops what a Member kept after leaving: the album's drive goes, this phone's own drive in it is released (not deleted: the same invite reopens the same key). Never rejects. */
  async function forgetDrives(album: Drive, self: Drive, selfNs: string): Promise<void> {
    leaveTopic(hex(topicOf(self)));
    leaveTopic(hex(topicOf(album)));
    selfDrives.delete(selfNs);
    selfDriveKeys.delete(selfNs);
    try {
      await deps.drives.release(self);
    } catch (e) {
      log("error", { where: "forget.release", drive: short(self.key), err: errText(e) });
    }
    try {
      await deps.drives.purge(album.key);
    } catch (e) {
      log("error", { where: "forget.purge", drive: short(album.key), err: errText(e) });
    }
  }

  /** Removes this phone's copy of an album: the runtime, the other members'
   * drives and, unless `keep` names them, this phone's own drives. Never rejects;
   * safe to run twice. */
  async function removeAlbumCopy(rt: FolderRuntime, keep: Keep): Promise<void> {
    const id = rt.record.id;
    const keys = new Set<string>([
      ...openOrSavedDrives(rt),
      ...(rt.record.earlier ?? []).map((e) => e.key),
    ]);
    const own = new Map<string, Drive>([
      [rt.selfDrive.key, rt.selfDrive],
      [rt.folderDrive.key, rt.folderDrive],
    ]);
    drivesPutAway.set(id, openOrSavedDrives(rt));
    try {
      await unmountRuntime(rt);
    } catch (e) {
      log("error", { where: "removeAlbumCopy.unmount", folder: short(id), err: errText(e) });
    }
    if (keep === "deleteNote" && rt.record.role !== "creator") {
      keys.add(rt.selfDrive.key);
      leaveTopic(hex(topicOf(rt.selfDrive)));
      selfDrives.delete(rt.record.selfNs ?? `member/${rt.record.shareKey}`);
      selfDriveKeys.delete(rt.record.selfNs ?? `member/${rt.record.shareKey}`);
      const [error] = await rt.folderDrive
        .keepOnly(DRIVE_PATH_DELETED)
        .catch((e): [Error, null] => [e instanceof Error ? e : new Error(errText(e)), null]);
      // Not known in time: the note may be here, and the next start keeps only it.
      if (error && !isTimeout(error)) {
        keys.add(rt.folderDrive.key);
        leaveTopic(hex(topicOf(rt.folderDrive)));
      } else {
        keptDeleteNotes.add(id);
      }
    } else if (keep === "nothing") {
      for (const [key, drive] of own) {
        keys.add(key);
        leaveTopic(hex(topicOf(drive)));
      }
      selfDrives.delete(rt.record.selfNs ?? `member/${rt.record.shareKey}`);
      selfDriveKeys.delete(rt.record.selfNs ?? `member/${rt.record.shareKey}`);
    } else if (
      rt.record.role === "creator" &&
      keep === "deleteNote" &&
      rt.folderDrive.key !== ownDrive.key
    ) {
      await clearDeletedAlbum(rt.folderDrive, { log });
    } else {
      // The Admin's album drive is read-only here; only this phone's own drive holds its photos.
      const mine = rt.record.role === "creator" ? rt.folderDrive : rt.selfDrive;
      await deleteOwnPhotos(mine, { log });
    }
    keys.delete(ownDrive.key);
    // A past Admin's drive is still served so phones that were off can follow the hop.
    for (const past of rt.pastAdmins ?? []) keys.delete(past.key);
    for (const key of keys) {
      try {
        const albumKey = rt.savedDrives?.get(key) ?? driveAlbumKey(rt.record, key);
        await deps.drives.purge(key, { albumKey });
      } catch (e) {
        log("error", { where: "removeAlbumCopy.purge", drive: short(key), err: errText(e) });
      }
    }
    for (const [sha, arr] of contentIndex) {
      const rest = arr.filter((e) => e.folderId !== id);
      if (rest.length === 0) contentIndex.delete(sha);
      else contentIndex.set(sha, rest);
    }
    endRuntime(id);
  }

  /** Deletes this device's copy of an old drive's photo bytes (everything, or what `copiedTo` holds too), but only once the saved state is up to date: a restart from an older one would go back to these bytes. Until a save works it waits, so the space still comes back. Logged, never thrown; true when the clear succeeded. */
  async function clearOldDrive(
    drive: Drive,
    options: {
      folderId: string;
      why: "moved" | "followed" | "start" | "own" | "copied";
      copiedTo?: Drive;
    },
  ): Promise<boolean> {
    const { folderId } = options;
    while (isSaveOwed && !saveState()) {
      log("error", {
        where: "move.clear",
        folder: short(folderId),
        drive: short(drive.key),
        err: "waits until the state is saved",
      });
      await new Promise<void>((resolve) => waitingForSave.add(resolve));
    }
    const [err, cleared] = await clearMovedPhotos(drive, { copiedTo: options.copiedTo });
    if (err) {
      log("error", {
        where: "move.clear",
        folder: short(folderId),
        drive: short(drive.key),
        err: err.message,
      });
    } else if (cleared > 0 || options.why !== "start") {
      log("move.cleared", {
        folder: short(folderId),
        drive: short(drive.key),
        why: options.why,
        cleared,
      });
    }
    return !err;
  }

  /** Ends the waits of the running follow-clears; called when the store closes. */
  const clearUnreadWakers = new Set<() => void>();
  /** Records with a follow-clear running: a start-up that is tried again does not run a second one. */
  const clearingUnread = new Set<FolderRecord>();

  /** Old drives the new album no longer reads: clears this phone's copy. Waits for
   * the new Admin's `/earlier.json`; without it nothing is known to be unread.
   * The keys stay on the saved record until every clear succeeded, so a restart or
   * a failure is retried at the next start. Retried on each write of the new drive
   * (a replicated `/earlier.json` or a clear that failed on a peer), with a timer as
   * fallback; every give-up is logged. Never awaited by the join. */
  async function clearUnreadDrives(record: FolderRecord, newAdmin: Drive): Promise<void> {
    if (clearingUnread.has(record)) return;
    clearingUnread.add(record);
    await runClearUnread<Drive>(
      {
        now: () => Date.now(),
        wait: async () => {
          await nextDriveChange(newAdmin, {
            fallbackMs: CLEAR_UNREAD_RETRY_MS,
            wakers: clearUnreadWakers,
          });
          if (!closed) await sleep(CLEAR_UNREAD_GAP_MS);
        },
        log,
        listed: () => !closed && state.folders.includes(record),
        unread: () => record.unreadDrives ?? [],
        forget: () => {
          delete record.unreadDrives;
          saveState();
        },
        settle: async () => {
          await Promise.race([newAdmin.update().catch(() => undefined), sleep(2_000)]);
        },
        readKeep: async () =>
          parseEarlier(await readText(newAdmin, DRIVE_PATH_EARLIER, { timeout: 1_000 })).map(
            (e) => e.key,
          ),
        open: async (key) => {
          const [openErr, drive] = await deps.drives.open(key, {
            timeoutMs: 2_000,
            albumKey: driveAlbumKey(record, key),
          });
          return [openErr ?? undefined, drive ?? undefined] as const;
        },
        clear: (drive) => clearOldDrive(drive, { folderId: record.id, why: "followed" }),
        release: (drive) => void deps.drives.release(drive).catch(() => {}),
      },
      { folder: short(record.id) ?? "", short, maxMs: CLEAR_UNREAD_MAX_MS },
    ).finally(() => clearingUnread.delete(record));
  }

  /** This phone follows the album to its new key: its record is replaced by the
   * one the join makes under the same local id. The caller clears the old album's
   * drive with `clearRetiredDrive` once that record is saved. */
  async function retireMovedAlbum(rt: FolderRuntime): Promise<void> {
    const id = rt.record.id;
    try {
      await unmountRuntime(rt);
      leaveTopic(hex(topicOf(rt.folderDrive)));
    } catch (e) {
      log("error", { where: "retireMovedAlbum", folder: short(id), err: errText(e) });
    }
    for (const [sha, arr] of contentIndex) {
      const rest = arr.filter((e) => e.folderId !== id);
      if (rest.length === 0) contentIndex.delete(sha);
      else contentIndex.set(sha, rest);
    }
    state.folders = state.folders.filter((f) => f.id !== id);
    endRuntime(id);
    lifecycles.delete(id);
    log("move.followed", { folder: short(id) });
  }

  interface ClearRetiredDriveOptions {
    folderId: string;
  }

  /** The drive of an album this phone followed to its new key: its bytes are cleared, then it is released (never purged). */
  async function clearRetiredDrive(old: Drive, options: ClearRetiredDriveOptions): Promise<void> {
    await clearOldDrive(old, { folderId: options.folderId, why: "followed" });
    await deps.drives.release(old).catch(() => {});
  }

  /**
   * What a member's phone keeps of a deleted album to get to know somebody it never met. Always, not only when
   * the lists named somebody unknown: whoever was let in just before the delete was not in the lists read last.
   */
  function stillToMeet({ record }: FolderRuntime): Pick<GoneRecord, "admin" | "toMeet"> {
    const { invite, notes = {} } = record;
    if (invite?.owner === undefined) return {};
    return { admin: invite.owner, toMeet: { notes, standings: standingsIn(record) } };
  }

  /** Moves an album from the saved list to the gone records. */
  function moveToGone(
    rt: FolderRuntime,
    kind: GoneRecord["kind"],
    adminName?: string,
    selfNs?: string,
    listedIn?: "viewers",
    passOn?: true,
  ) {
    const id = rt.record.id;
    const served = servingAlbum(rt)?.serving;
    const people = served ? peopleServed(served) : [];
    const drives = drivesNow(rt);
    // Kept to know the Admin's word that the leave was seen, and to tell the Admin if the album is deleted before.
    const { invite, notes } = rt.record;
    computerAlbums.albumGone({ id, shareKey: rt.record.shareKey });
    const waitsFor =
      kind === "waitingForAdminToSeeYouLeft" && invite?.owner
        ? { admin: invite.owner, ownNote: notes?.[ownDrive.key] }
        : {};
    const meets = passOn ? stillToMeet(rt) : {};
    const inviteCodes =
      kind === "deletedForEveryone"
        ? deletedCodes([rt.record.invite?.code, ...(rt.record.retiredInvites ?? [])])
        : [];
    state.folders = state.folders.filter((f) => f.id !== id);
    state.gone = [
      ...state.gone.filter((g) => g.id !== id),
      {
        id,
        name: rt.record.name,
        shareKey: rt.record.shareKey,
        kind,
        people,
        drives,
        ...waitsFor,
        ...meets,
        ...(rt.record.albumKeys?.length ? { albumKeys: rt.record.albumKeys } : {}),
        ...(adminName === undefined ? {} : { adminName }),
        ...(selfNs === undefined ? {} : { selfNs }),
        ...(listedIn === undefined ? {} : { listedIn }),
        ...(passOn === undefined ? {} : { passOn }),
        ...(inviteCodes.length > 0 ? { inviteCodes } : {}),
        ...(Object.keys(rt.record.toDrop ?? {}).length > 0 ? { toDrop: rt.record.toDrop } : {}),
        at: Date.now(),
      },
    ];
    if (state.activeFolderId === id) state.activeFolderId = shownFolders()[0]?.id ?? null;
    endRuntime(id);
    lifecycles.delete(id);
    saveState();
    deps.onChanged({ cause: "remove", folderId: id });
  }

  function onLifecycleState(rt: FolderRuntime, name: string, payload: unknown) {
    const id = rt.record.id;
    switch (name) {
      case "archived":
        markLifecycle(rt, "archived");
        if (state.activeFolderId === id) {
          state.activeFolderId = shownFolders()[0]?.id ?? null;
          saveState();
        }
        deps.onChanged({ cause: "remove", folderId: id });
        return;
      case "shownInYourAlbums":
        if (rt.record.lifecycle === undefined) return;
        markLifecycle(rt, undefined);
        patchRecord(rt, { toDrop: undefined });
        deps.onChanged({ cause: "add", folderId: id });
        return;
      case "leavingAlbum":
        markLifecycle(rt, "leaving");
        return;
      case "deletingForEveryone":
        markLifecycle(rt, "deleting");
        return;
      case "deletedForEveryone":
        moveToGone(rt, "deletedForEveryone");
        for (const identity of connectedIdentities()) {
          void deliverAnswers(identity).catch(answerErr("deliver"));
        }
        return;
      case "waitingForAdminToSeeYouLeft": {
        const actor = lifecycles.get(id);
        const selfNs = rt.record.selfNs ?? `member/${rt.record.shareKey}`;
        const list = rt.record.role === "reader" ? "viewers" : "members";
        // The Admin reads there that this phone left, also when it left before anybody asked for the drive.
        goneSelfDrives.set(id, rt.selfDrive.key);
        moveToGone(
          rt,
          "waitingForAdminToSeeYouLeft",
          undefined,
          selfNs,
          list === "viewers" ? list : undefined,
        );
        if (actor) {
          lifecycles.set(id, actor);
          watchForAdmin(id, actor, rt.folderDrive, rt.selfDrive, list);
          tellLeaveSeen(id);
        }
        return;
      }
      case "leftAlbum": {
        const removed = rt.record.notice?.kind === "removed";
        const admin = adminToTellDeleted(rt.record);
        const drives = drivesNow(rt);
        finishLeave(id);
        if (admin) noteDeleted({ ...rt.record, drives }, { admin });
        else if (removed) log("copyDeleted.noAdmin", { folder: id });
        return;
      }
      case "deletedByAdmin": {
        const drives = drivesNow(rt);
        const adminName =
          isTextJSON(payload) && typeof payload.adminName === "string"
            ? payload.adminName
            : DEFAULT_ASK_OWNER;
        moveToGone(
          rt,
          "deletedByAdmin",
          adminName,
          undefined,
          undefined,
          keptDeleteNotes.delete(id) ? true : undefined,
        );
        const admin = rt.record.invite?.owner;
        if (admin) noteDeleted({ ...rt.record, drives }, { admin });
        return;
      }
    }
  }

  /** Albums put away by v0.6.0 do not say who was in them, and those people must still get its notes. Saved, so it is looked up once. */
  async function fillGonePeople(): Promise<void> {
    const ports = { drives: deps.drives, identityOf: identityOfDrive };
    const unfilled = state.gone.filter(({ kind, people }) => {
      return people === undefined && kind !== "waitingForAdminToHearYouDeleted";
    });
    for (const album of unfilled) {
      const { id, kind, toDrop } = album;
      const people = await gonePeopleOnDisk(ports, { albumKey: goneAlbumKey(album), toDrop });
      // Looked for again: the notice can have been dismissed meanwhile, which replaces the record.
      const saved = state.gone.find((g) => g.id === id && g.kind === kind);
      if (closed || !saved) continue;
      saved.people = people;
      saveState();
      log("gone.people", { album: short(id), n: people.length });
      servingMayHaveChanged();
    }
  }

  /** Nothing of a left album is on this phone any more: its saved records go. */
  function finishLeave(id: string) {
    const deletedMeanwhile = leftThenDeleted.delete(id)
      ? state.gone.find((g) => g.id === id && g.admin)
      : undefined;
    const remove = waitingWatchers.get(id);
    waitingWatchers.delete(id);
    remove?.();
    lifecycles.delete(id);
    const shown = state.folders.find((f) => f.id === id);
    const wasShown = shown !== undefined;
    if (shown) computerAlbums.albumGone({ id, shareKey: shown.shareKey });
    state.folders = state.folders.filter((f) => f.id !== id);
    state.gone = state.gone.filter((g) => g.id !== id);
    endRuntime(id);
    if (state.activeFolderId === id) state.activeFolderId = shownFolders()[0]?.id ?? null;
    saveState();
    if (wasShown) deps.onChanged({ cause: "remove", folderId: id });
    if (deletedMeanwhile?.admin) noteDeleted(deletedMeanwhile, { admin: deletedMeanwhile.admin });
  }

  /** Albums a Member left whose Admin deleted them before seeing the leave. */
  const leftThenDeleted = new Set<string>();

  /** Album id to the drives it had open when its copy began to go. */
  const drivesPutAway = new Map<string, string[]>();

  /**
   * The drives of an album that is put away. Only those it had open: its lists can name a drive of another album,
   * which opens there and not here, as each album has its own key.
   */
  function drivesNow(runtime: FolderRuntime): string[] {
    return drivesPutAway.get(runtime.record.id) ?? openOrSavedDrives(runtime);
  }

  /**
   * Found by the album's own keys, as its lists can name a drive of another album. None for an album without a key.
   * Never this phone's own, of any time it was in the album: one that starts anew under the same key would not
   * match what others hold of it.
   */
  async function drivesOnDisk(runtime: FolderRuntime): Promise<Map<string, Uint8Array>> {
    const { record, folderDrive } = runtime;
    const kept = new Set([folderDrive.key, record.shareKey, ...(record.adminChain ?? [])]);
    const found = new Map<string, Uint8Array>();
    async function findUnder(albumKey: Uint8Array): Promise<void> {
      for (const { key, isOwn } of await deps.drives.drivesUnder(albumKey)) {
        if (!isOwn && !kept.has(key)) found.set(key, albumKey);
      }
    }
    await Promise.all(
      (record.albumKeys ?? []).map(({ key }) => findUnder(Buffer.from(key, "hex"))),
    );
    return found;
  }

  function openOrSavedDrives(runtime: FolderRuntime): string[] {
    return [...new Set([...runtime.memberDrives.keys(), ...(runtime.savedDrives?.keys() ?? [])])];
  }

  interface NoteDeletedOptions {
    admin: string;
  }

  /** This phone deleted its copy of a removed or deleted album: keeps a record and tells the Admin's phone. */
  function noteDeleted(
    record: Pick<GoneRecord, "id" | "name" | "shareKey" | "drives">,
    options: NoteDeletedOptions,
  ) {
    const { admin } = options;
    const { id, name, shareKey, drives } = record;
    state.gone.push({
      id,
      name,
      shareKey,
      ...(drives === undefined ? {} : { drives }),
      kind: "waitingForAdminToHearYouDeleted",
      admin,
      at: Date.now(),
    });
    saveState();
    log("copyDeleted.noted", { folder: record.id, admin: short(admin) });
    lookFor(admin);
    void tellAdminYouDeleted(admin).catch(answerErr("copyDeleted"));
  }

  /** Tells `identity`, the Admin, once on each proven connection to it, that this phone deleted its copy. */
  async function tellAdminYouDeleted(identity: string): Promise<void> {
    if (closed || !setupDone) return;
    for (const g of [...state.gone]) {
      if (g.kind !== "waitingForAdminToHearYouDeleted" || g.admin !== identity) continue;
      await tellIdentity(invitePorts, {
        identity,
        message: { kind: "copyDeleted", album: deps.drives.discoveryKeyOf(g.shareKey) },
        timeoutMs: 2_000,
      });
      log("copyDeleted.sent", { admin: short(identity) });
    }
  }

  /** Drops delete records older than the hold and looks for the Admins of the rest. */
  function resumeDeleted() {
    const now = Date.now();
    const before = state.gone.length;
    state.gone = state.gone.filter(
      (g) => g.kind !== "waitingForAdminToHearYouDeleted" || now - g.at < COPY_DELETED_HOLD_MS,
    );
    if (state.gone.length !== before) {
      saveState();
      log("copyDeleted.expired", { n: before - state.gone.length });
    }
    const admins = new Set<string>();
    for (const g of state.gone) {
      if (g.kind === "waitingForAdminToHearYouDeleted" && g.admin) admins.add(g.admin);
    }
    for (const a of admins) lookFor(a);
  }

  /** Albums a Member left, waiting for the Admin's member list to drop this phone: the stop function of each watcher. */
  const waitingWatchers = new Map<string, () => void>();

  /** Watches the Admin's drive for the list (members or viewers) that drops this phone (or a delete note), and tells the actor. */
  function watchForAdmin(
    id: string,
    actor: LifecycleActor,
    album: Drive,
    self: Drive,
    list: "members" | "viewers",
  ) {
    waitingWatchers.get(id)?.();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let checking = false;
    const check = async () => {
      if (checking || closed || actor.state.name !== "waitingForAdminToSeeYouLeft") return;
      checking = true;
      try {
        const deleted = await readDeleteNote(album, { log, timeoutMs: 2_000 });
        if (deleted) {
          leftThenDeleted.add(id);
          actor.send({ type: "deleteHeard", payload: deleted });
          return;
        }
        // Text that is missing reads as "no file": an unreplicated drive is not a drop.
        const pathOf = (which: "members" | "viewers") =>
          which === "viewers" ? DRIVE_PATH_VIEWERS : DRIVE_PATH_MEMBERS;
        const text = await readText(album, pathOf(list), { timeout: 2_000 });
        if (!adminDroppedYou(text, self.key, list)) return;
        // Moved to the other list (a role change), not gone: keep waiting for the left note to be read.
        const other = list === "viewers" ? "members" : "viewers";
        const asked = { path: pathOf(other), timeoutMs: 2_000 };
        const [unread, otherText] = await readNoteText(album, asked);
        if (unread) {
          // It can name this phone: dropped by mistake, the photos here go. Nothing on that drive has to change before it can be read.
          if (timer) clearTimeout(timer);
          if (!closed && waitingWatchers.get(id) === stop) timer = setTimeout(run, 30_000);
          return;
        }
        if (adminListsYou(otherText ?? null, self.key, other)) return;
        actor.send({ type: "adminSawYouLeave" });
      } finally {
        checking = false;
      }
    };
    function stop(): void {
      off();
      if (timer) clearTimeout(timer);
    }
    const run = () =>
      void check().catch((e) =>
        log("error", { where: "watchForAdmin", album: short(id), err: errText(e) }),
      );
    const off = album.onChange(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(run, 400);
    });
    waitingWatchers.set(id, stop);
    run();
  }

  /** Tells the actor of an album this phone left that the Admin's "out" note is here. The Admin stops giving a leaver the lists, so the note may be the only word. */
  function tellLeaveSeen(id: string): void {
    const isSeen = state.gone.some((gone) => gone.id === id && gone.ownNote?.state === "out");
    // After the actor's own change is done: it may be the one that called.
    if (isSeen) queueMicrotask(() => lifecycles.get(id)?.send({ type: "adminSawYouLeave" }));
  }

  /** A note about an album this phone left. False when it left no such album. */
  function hearLeaveSeen(wire: MembershipNote, options: { sender: string }): boolean {
    const gone = state.gone.find(({ kind, shareKey }) => {
      return kind === "waitingForAdminToSeeYouLeft" && discoveryKeyOf(shareKey) === wire.album;
    });
    if (!gone) return false;
    const { id, shareKey, admin, ownNote } = gone;
    const self = ownDrive.key;
    const note = leaveSeenIn(wire, {
      album: { shareKey, admin: admin?.toLowerCase(), notes: ownNote ? { [self]: ownNote } : {} },
      sender: options.sender,
      self,
      verify: verifyNote,
      discoveryKeyOf,
    });
    if (note) {
      gone.ownNote = note;
      saveState();
      tellLeaveSeen(id);
    }
    return true;
  }

  /** A note about a deleted album in which somebody is still to be met. False when there is no such album. */
  function hearNoteOfDeleted(wire: MembershipNote, options: { sender: string }): boolean {
    const gone = state.gone.find(({ shareKey, toMeet }) => {
      return toMeet !== undefined && discoveryKeyOf(shareKey) === wire.album;
    });
    if (!gone?.toMeet) return false;
    const { shareKey, admin, toMeet } = gone;
    const [error, received] = receiveNote(wire, {
      album: { shareKey, admin: admin?.toLowerCase(), notes: toMeet.notes },
      sender: options.sender,
      self: ownDrive.key,
      verify: verifyNote,
      discoveryKeyOf,
    });
    if (error || !received.isKept) return true;
    const { identity, notes } = received;
    const { state: says, counter } = wire;
    const news = { type: "noteHeard", payload: { says, counter } } as const;
    gone.toMeet = { notes, standings: tellPerson(toMeet.standings, { identity, news }) };
    saveState();
    cutOffRemoved();
    servingMayHaveChanged(identity);
    void giveNotes(identity).catch(answerErr("notes"));
    return true;
  }

  /** The album's actor, started from the saved mark (and a delete note already read). */
  function lifecycleOf(rt: FolderRuntime, deleteNote?: { adminName: string }): LifecycleActor {
    const existing = lifecycles.get(rt.record.id);
    if (existing) return existing;
    const start = lifecycleStart({
      role: rt.record.role,
      saved: rt.record.lifecycle ?? "shown",
      ...(deleteNote ? { deleteNote } : {}),
    });
    const actor = albumLifecycleMachine.create({ port: lifecyclePort(rt), start });
    lifecycles.set(rt.record.id, actor);
    actor.on("change", {
      fn: (snapshot) => onLifecycleState(rt, snapshot.path[0] ?? "", snapshot.payload),
    });
    return actor;
  }

  /** Reads the album's delete note (not the Admin's own) and, if the Admin deleted it, removes this phone's copy. */
  async function checkDeleteNote(rt: FolderRuntime, timeoutMs: number): Promise<void> {
    if (rt.record.role === "creator" || mayAdminNotDelete(rt.record)) return;
    const place = { kind: "deleted", albumId: rt.record.id, driveKey: rt.folderDrive.key } as const;
    const asked = { path: DRIVE_PATH_DELETED, timeoutMs };
    const [unread, text] = await readNoteText(rt.folderDrive, asked);
    if (!unread) unreadNotes.drop(place);
    else if (!closed) unreadNotes.keep(place);
    if (unread) log("error", { where: "checkDeleteNote", err: unread.reason });
    const note = parseDeleteNote(text ?? null);
    if (!note) return;
    // A computer lets an album go only when its person's phone says so. Until then it keeps what it has.
    if (isKeptForPerson(rt.record)) return hearRemoved(rt);
    const actor = lifecycleOf(rt, note);
    const name = actor.state.name;
    if (name !== "shownInYourAlbums" && name !== "archived") return;
    actor.send({ type: "roleSeen", payload: { role: rt.record.role } });
    actor.send({ type: "deleteHeard", payload: note });
  }

  const checkingRemoved = new Set<string>();

  /** Reads the Admin's removed note; if it lists this phone, the album turns read-only. */
  async function checkRemovedNote(rt: FolderRuntime, timeoutMs: number): Promise<void> {
    if (rt.record.role === "creator" || rt.record.notice?.kind === "removed") return;
    const id = rt.record.id;
    if (checkingRemoved.has(id)) return;
    checkingRemoved.add(id);
    try {
      const keys = await readRemovedPeople(rt.folderDrive, { log, timeoutMs });
      if (keys?.includes(selfKeyOf(rt))) await hearRemoved(rt);
    } finally {
      checkingRemoved.delete(id);
    }
  }

  /** The Admin's list or a signed note says this phone was removed. Both may arrive: the first one counts. */
  async function hearRemoved(rt: FolderRuntime): Promise<void> {
    if (rt.record.role === "creator" || rt.record.notice?.kind === "removed") return;
    await markRemoved(rt);
  }

  /** The Admin's drive as the album shows it: on a computer whose person's album ended, as it was before. */
  function shownAdminDrive(rt: FolderRuntime): Drive {
    const { key } = rt.folderDrive;
    return (rt.keptAt.has(key) ? rt.memberDrives.get(key) : undefined) ?? rt.folderDrive;
  }

  interface EndsGivenAlbumOptions {
    driveKey: string;
    paths: ReadonlySet<string>;
  }

  /**
   * Computer: whether this version of the drive ends the album for its person, by the Admin's delete note or the
   * person's "I left". The note is written before the photos are deleted, so whoever sees them gone sees it too.
   */
  function endsGivenAlbum(record: FolderRecord, options: EndsGivenAlbumOptions): boolean {
    if (!isKeptForPerson(record)) return false;
    const { paths, driveKey } = options;
    const isLeft = driveKey === record.personDrive && paths.has(DRIVE_PATH_LEFT);
    const holder = presence.identities.get(driveKey) ?? record.holders?.[driveKey];
    // A new phone cannot end an album for its person before the old one had its time to say no.
    if (isLeft && !(holder && newPhones.mayNotDelete(holder))) return true;
    return paths.has(DRIVE_PATH_DELETED);
  }

  /** Computer: at which version each drive is kept, now that the album ends: before anything was deleted for that. */
  async function versionsToKeep(rt: FolderRuntime): Promise<Record<string, number>> {
    const { record } = rt;
    const drives = new Map([...rt.memberDrives, [rt.folderDrive.key, rt.folderDrive] as const]);
    const found = await Promise.all(
      [...drives].map(async ([key, drive]) => {
        const at = rt.keptAt.get(key);
        if (at !== undefined) return [key, at] as const;
        let isEnded = false;
        // Clears nothing: it only looks at what the newest version has.
        const [error] = await drive.clearDeleted({
          timeoutMs: 2_000,
          keepsAll(paths) {
            isEnded = endsGivenAlbum(record, { driveKey: key, paths });
            return true;
          },
        });
        const whole = record.wholeVersions?.[key];
        const goesBack = (isEnded || error !== null) && whole !== undefined;
        return [key, goesBack ? whole : drive.version()] as const;
      }),
    );
    return Object.fromEntries(found);
  }

  /** This phone was removed: the album stays on it, read-only, with the photos it has. */
  async function markRemoved(rt: FolderRuntime) {
    const versions = isKeptForPerson(rt.record) ? await versionsToKeep(rt) : undefined;
    if (rt.record.notice?.kind === "removed") return;
    const { invite } = rt.record;
    invitedWhileIn.delete(`${invite?.owner}:${invite?.code}`);
    const persisted = state.folders.find((f) => f.id === rt.record.id);
    const keptUntil: Record<string, number> = {};
    for (const [key, drive] of rt.memberDrives) {
      if (key === selfKeyOf(rt)) continue;
      keptUntil[key] = rt.keptAt.get(key) ?? drive.version();
    }
    Object.assign(keptUntil, versions);
    for (const target of persisted ? [rt.record, persisted] : [rt.record]) {
      target.role = "reader";
      target.driveKey = "";
      target.pending = false;
      target.notice = { kind: "removed" };
      target.keptUntil = keptUntil;
    }
    // The next listing serves the videos this phone holds in full again.
    endVideos(rt);
    await forgetAddAsk(rt);
    await refreshMembersFor(rt);
    armFolderWatchers(rt);
    log("removed.heard", {
      folder: short(rt.record.id),
      kept: Object.keys(keptUntil).length,
    });
    deps.onChanged({ cause: "enroll", folderId: rt.record.id });
  }

  /** Sends one input to the album's actor and answers when it is at rest. */
  async function changeLifecycle(
    rt: FolderRuntime,
    type: "archive" | "restore" | "deleteForEveryone" | "leave",
  ): Promise<EitherResult<{ ok: boolean }>> {
    const actor = lifecycleOf(rt);
    const name = actor.state.name;
    if (name !== "shownInYourAlbums" && name !== "archived") {
      return err(PhotoError.ALBUM_NOT_CHANGED, "The album is being changed");
    }
    actor.send({ type: "roleSeen", payload: { role: rt.record.role } });
    actor.send({ type });
    await actor.settled();
    const snapshot = actor.snapshot();
    const reason = snapshot.context.error;
    if (reason !== null && snapshot.path[0] === "shownInYourAlbums") {
      return err(PhotoError.ALBUM_NOT_CHANGED, reason);
    }
    return ok({ ok: true });
  }

  async function unmountRuntime(rt: FolderRuntime) {
    for (const remove of rt.watcherRemoves) {
      try {
        remove();
      } catch {
        // already removed
      }
    }
    rt.watcherRemoves.clear();
    for (const route of rt.mounted) stopServing(route);
    rt.mounted.clear();
    // Issue #95: tear down this folder's member-drive swarm joins (and close
    // the drives) on unmount so a folder switch or re-enroll doesn't leak one
    // join per member. The device-identity `ownDrive` join is never present
    // here — `loadMemberDrive` skips selfKey — so it is preserved across
    // folder switches.
    for (const drive of rt.memberDrives.values()) {
      leaveTopic(drive.discoveryKey);
      try {
        await deps.drives.release(drive);
      } catch {
        // already closed (teardown): expected, quiet
      }
    }
    rt.memberDrives.clear();
    rt.memberNameCache.clear();
    formats.forgetAlbum(rt.record.id);
    const spool = spoolDirFor(rt.record.id);
    try {
      fs.rmSync(spool, { recursive: true, force: true });
    } catch {
      // already gone
    }
  }

  /**
   * A listing no page asked for lacks a photo the last page was shown: an open page lists the album
   * again, and that listing tells of the delete. With no page open nobody hears this, and the delete
   * is told to the next page.
   */
  function havePageList(rt: FolderRuntime, seen: { seq: number; gallery: Gallery }) {
    const { seq, gallery } = seen;
    const shown = rt.listing;
    if (!shown || seq <= shown.seq || !gallery.complete) return;
    const listed = new Set(gallery.photos.map((d) => `${d.driveKey}:${d.id}`));
    const isGone = [...shown.photos.keys()].some((key) => !listed.has(key));
    if (isGone) deps.onChanged({ cause: "remove", folderId: rt.record.id });
  }

  interface KeepListedOptions {
    from: Listing | undefined;
    driveKey: string;
  }

  /** The photos of one drive that a listing no longer had count as listed again, so the next one is compared with them too. */
  function keepListed(rt: FolderRuntime, options: KeepListedOptions): void {
    const { from, driveKey } = options;
    const { listing } = rt;
    if (!from || !listing) return;
    const theirs = [...from.photos].filter(([, photo]) => photo.driveKey === driveKey);
    rt.listing = { ...listing, photos: new Map([...theirs, ...listing.photos]) };
  }

  /** Tells the screen about photos someone else deleted since this album was last listed. */
  function tellScreenOfDeletes(
    rt: FolderRuntime,
    seen: {
      seq: number;
      selfKey: string;
      gallery: Gallery;
      sources: ReadonlyMap<string, object>;
      adminName: string | undefined;
    },
  ) {
    const { seq, selfKey, gallery, sources, adminName } = seen;
    // A listing that started before the stored one is stale: no swap, no diff.
    if (rt.listing !== undefined && seq <= rt.listing.seq) return;
    // A listing that missed a drive keeps the last full one as the baseline, so a delete seen meanwhile is still told.
    if (rt.listing !== undefined && !gallery.complete) return;
    const prev = rt.listing;
    rt.listing = {
      seq,
      role: rt.record.role,
      notice: rt.record.notice?.kind,
      complete: gallery.complete,
      sources,
      photos: new Map(
        gallery.photos.map((d) => [
          `${d.driveKey}:${d.id}`,
          {
            id: d.id,
            driveKey: d.driveKey,
            name: d.name,
            adderName: d.memberName,
            ...(d.video ? { video: true as const } : {}),
          },
        ]),
      ),
    };
    const now = rt.listing;
    void (async () => {
      const own = rt.held.get(selfKey);
      const ctx = {
        removed: gallery.removed,
        selfKey,
        adminName,
        deletedHere: rt.deletedHere,
        heldHere: rt.ownHeldRead === selfKey && own?.kind === "reports" ? own.ids : undefined,
        previewHere: (driveKey: string, id: string) =>
          (own?.kind === "reports" && own.previews.has(id)) ||
          fs.existsSync(
            path.join(
              spoolDirFor(rt.record.id),
              spoolNameFor(driveKey, id, `thumb${RENDITION_EXT}`),
            ),
          ),
        left: new Set<string>(),
      };
      // Nothing went: skip the note reads.
      if (goneSince(prev, now, ctx).length === 0) return;
      // The Admin deleting the album empties the Admin's drive; that is not a photo delete either.
      const deleteNote = { path: DRIVE_PATH_DELETED, timeoutMs: 2_000 };
      const [unread, text] = await readNoteText(rt.folderDrive, deleteNote);
      if (parseDeleteNote(text ?? null)) return;
      // Nobody can tell yet: the photos of the Admin stay in the list to compare with, and a later listing tells of them.
      if (unread) {
        ctx.left.add(rt.folderDrive.key);
        keepListed(rt, { from: prev, driveKey: rt.folderDrive.key });
      }
      // A member who left takes their photos with them; that is not a delete. Nor is it told as one while nobody can tell.
      for (const key of vanishedDrives(prev, now)) {
        const drive = sources.get(key) as Drive | undefined;
        if (key === selfKey || !drive) continue;
        const { kind } = await readLeftNote(drive, { log, timeoutMs: 2_000 });
        if (kind !== "notLeft") ctx.left.add(key);
        if (kind === "unread") keepListed(rt, { from: prev, driveKey: key });
      }
      const goneIds = goneSince(prev, now, ctx);
      if (goneIds.length === 0) return;
      const gone = goneIds.map((g) => g.photo);
      void forgetHeld(
        rt,
        goneIds.map((g) => g.id),
      );
      log("photos.deleted", { folder: rt.record.id, n: gone.length });
      deps.onChanged({
        cause: "deleted",
        folderId: rt.record.id,
        deleted: { albumName: rt.record.name, photos: gone },
      });
    })().catch((e) => log("error", { where: "deletedSince", err: errText(e) }));
  }

  type Person = { key: string; name: string };

  /** The Collaborators and the Admin, who is never in her own list. Her name is left out: only her identity proves an old drive was hers. */
  function withAdmin(rt: FolderRuntime, members: Readonly<Record<string, Person>>): Person[] {
    return [...Object.values(members), { key: adminKeyOf(rt), name: "" }];
  }

  /** The open drive a person in the album has now. */
  function currentDrive(rt: FolderRuntime, key: string): Drive | undefined {
    return key === rt.folderDrive.key ? rt.folderDrive : rt.memberDrives.get(key);
  }

  /** The person whose drive replaced an earlier one: this phone's own current drive for its own, else the same identity. */
  function provenSuccessorOf(rt: FolderRuntime, people: Person[], e: Person): Person | undefined {
    const others = people.filter((m) => m.key !== e.key);
    if (rt.record.formerSelf?.includes(e.key)) return others.find((m) => m.key === selfKeyOf(rt));
    const identity = presence.identities.get(e.key);
    if (identity === undefined) return undefined;
    return others.find((m) => presence.identities.get(m.key) === identity);
  }

  /** As `provenSuccessorOf`, or the same name while the new drive's identity is unknown: it is learned a moment after the drive enrols. */
  function successorOf(rt: FolderRuntime, people: Person[], e: Person): Person | undefined {
    const proven = provenSuccessorOf(rt, people, e);
    if (proven || rt.record.formerSelf?.includes(e.key)) return proven;
    return people.find(
      (m) =>
        m.key !== e.key && m.name !== "" && m.name === e.name && !presence.identities.has(m.key),
    );
  }

  /** After a move a Collaborator's old drive is read until their new one catches up. A photo the new drive already holds (same sha256) is listed once, from the new drive. */
  function withoutCopiedEarlier<P extends { driveKey: string; sha256?: string }>(
    rt: FolderRuntime,
    members: Record<string, { key: string; name: string }>,
    photos: P[],
  ): P[] {
    const hidden = new Map<string, Set<string>>();
    for (const e of rt.record.earlier ?? []) {
      const next = successorOf(rt, withAdmin(rt, members), e);
      if (!next) continue;
      const have = new Set<string>();
      for (const p of photos) if (p.driveKey === next.key && p.sha256) have.add(p.sha256);
      hidden.set(e.key, have);
    }
    if (hidden.size === 0) return photos;
    return photos.filter((p) => !(p.sha256 && hidden.get(p.driveKey)?.has(p.sha256)));
  }

  /** Drives whose deleted photos a phone drops: not a kept (Viewer's) copy, not a drive that left. */
  function liveDrives(rt: FolderRuntime, members: Readonly<Record<string, unknown>>): Set<string> {
    const live = new Set([rt.folderDrive.key, selfKeyOf(rt), ...Object.keys(members)]);
    for (const key of rt.keptAt.keys()) live.delete(key);
    return live;
  }

  type DeleteProof = { removed: Readonly<Record<string, unknown>>; live: ReadonlySet<string> };
  /** The last proof read per album, for the synchronous debug snapshot. */
  const lastProof = new WeakMap<FolderRuntime, DeleteProof>();
  /** Each drive's `/removed.json` as last read, by drive key, so deletes stay hidden when it stops coming. */
  const lastRemoved = new Map<string, string>();
  /** The photos each Collaborator's drive says he deleted, by drive key. Only ever grows. */
  const ownDeletes = new WeakMap<FolderRuntime, Map<string, ReadonlySet<string>>>();
  function ownDeletesOf(rt: FolderRuntime): Map<string, ReadonlySet<string>> {
    const known = ownDeletes.get(rt);
    if (known !== undefined) return known;
    const fresh = new Map<string, ReadonlySet<string>>();
    ownDeletes.set(rt, fresh);
    return fresh;
  }

  async function deleteProof(rt: FolderRuntime): Promise<DeleteProof> {
    const registry = await readRegistryIn(rt.folderDrive);
    const proof = {
      removed: withOwnDeletes(await readRemovedIn(rt.folderDrive), ownDeletesOf(rt)),
      live: liveDrives(rt, registry.members),
    };
    lastProof.set(rt, proof);
    return proof;
  }

  /** The ids the person's phone still says it holds that the Admin deleted. */
  function stillToDropIn(rt: FolderRuntime, key: string, proof: DeleteProof | undefined): string[] {
    if (proof === undefined || freezesAlbum(rt.record)) return [];
    return stillToDrop({ report: rt.held.get(key), ...proof });
  }

  function isFetchingIndex(rt: FolderRuntime): boolean {
    return [...rt.indexFetches.values()].includes("running");
  }

  /** Whether the screen hears now that more of the album's file indexes came: soon at first, and less and less often. All drives together, as each time the whole album is listed. */
  function isTimeForIndexNews(rt: FolderRuntime): boolean {
    const now = Date.now();
    const { toldAt = now, pauseMs = INDEX_NEWS_MS } = rt.indexNews ?? {};
    if (now - toldAt < pauseMs) return false;
    rt.indexNews = { toldAt: now, pauseMs: Math.min(pauseMs * 1.5, MAX_INDEX_NEWS_MS) };
    return true;
  }

  /**
   * Fetches the file index a listing lacked, and has the screen list again while it comes and at the end. Once
   * per drive length, so a list that keeps failing for another reason does not push for ever.
   */
  async function fetchUnread(rt: FolderRuntime, { key, drive }: GallerySource): Promise<void> {
    const id = rt.record.id;
    function isWanted(): boolean {
      if (runtimes.get(id) !== rt || freezesAlbum(rt.record)) return false;
      return key === selfKeyOf(rt) || !isBlockedIn(rt, { key });
    }
    if (!isWanted()) return;
    try {
      const { length, peers } = drive.stats();
      const before = rt.indexFetches.get(key);
      const handled = before === "running" || before === length;
      if (peers === 0 || handled) return;
      function tell(): void {
        if (isWanted()) deps.onChanged({ cause: "add", folderId: id, memberKey: key });
      }
      let hasMoreCome = false;
      let checkedAt = Date.now();
      function onMore(): boolean {
        hasMoreCome = true;
        const now = Date.now();
        if (now - checkedAt < INDEX_CHECK_MS) return true;
        checkedAt = now;
        if (!isWanted()) return false;
        if (isTimeForIndexNews(rt)) tell();
        return true;
      }
      if (!isFetchingIndex(rt)) rt.indexNews = { toldAt: Date.now(), pauseMs: INDEX_NEWS_MS };
      rt.indexFetches.set(key, "running");
      // "nothing" also tells: the index may have arrived since the list that failed.
      if ((await drive.fetchIndex({ timeoutMs: INDEX_FETCH_MS, onMore })) === "timedOut") {
        rt.indexFetches.delete(key);
        // The list that this brings starts the next fetch. Without a part nothing would be different.
        if (hasMoreCome) tell();
        return;
      }
      rt.indexFetches.set(key, length);
      tell();
      if (runtimes.get(id) === rt) keepSoon(rt);
    } catch (thrown: unknown) {
      rt.indexFetches.delete(key);
      log("error", { where: "drive.fetchIndex", drive: short(key), err: errText(thrown) });
    }
  }

  /** `isForScreen: false`: no page asked, so photos deleted since the last list stay to be told to the next page. */
  async function listPhotosIn(rt: FolderRuntime, { isForScreen = true } = {}): Promise<Photo[]> {
    const seq = ++rt.listSeq;
    const selfKey = selfKeyOf(rt);
    const removed = rt.record.notice?.kind === "removed";
    const adminDrive = shownAdminDrive(rt);
    const sources = galleryDrives({
      role: rt.record.role,
      folderDrive: adminDrive,
      selfDrive: rt.selfDrive,
      memberDrives: rt.memberDrives,
      removed,
    });
    /* Nobody gives a removed phone anything any more. It can know of a newer version, as the one with its own
     * Remove, whose index never comes: a read that waits for it holds up the photos of every album. */
    const shownNow = (drive: Drive) => (removed ? asItIsHere(drive) : drive);
    const listsDrive = shownNow(adminDrive);
    /* An empty registry here (not read in time) only means that until the next listing a photo
     * copied to a new drive may show twice, and the people who have a photo may be missing. */
    const registryRead = readRegistry(listsDrive, { log, timeoutMs: SCAN_TIMEOUT_MS });
    const listsRead =
      rt.record.givenAs === undefined
        ? undefined
        : readNewestLists(adminDrive, { log, timeoutMs: SCAN_TIMEOUT_MS });
    const readable = sources.map(({ key, drive }) => ({ key, drive: shownNow(drive) }));
    const gallery = await listGallery(readable, {
      removedFrom: listsDrive,
      memberName: (k) => (k === selfKey ? state.name : nameOf(rt, k)),
      log,
      lastEntries: rt.lastEntries,
      lastPart: (rt.lastPart ??= new Map()),
      lastRemoved,
    });
    for (const source of gallery.unread) void fetchUnread(rt, source);
    if (rt.record.kind === "unread") void refreshKind(rt).catch(nameErr(rt));
    const registry = await registryRead;
    const shown = showPhotos(gallery.photos, { kind: rt.record.kind ?? "copies" });
    const derived = withoutCopiedEarlier(rt, registry.members, shown);
    const originalRefs = new Map<string, OriginalRef>();
    const driveByKey = new Map(sources.map((s) => [s.key, s.drive]));

    const people = await albumPeople(rt, { registry, timeoutMs: SCAN_TIMEOUT_MS });
    // The own record is read before any photo says who holds it: no guessing.
    await startHolding(rt).catch((e) => log("error", { where: "startHolding", err: errText(e) }));
    if (isForScreen) {
      tellScreenOfDeletes(rt, {
        seq,
        selfKey,
        gallery,
        sources: driveByKey,
        adminName: people.find((p) => p.admin)?.name,
      });
    } else havePageList(rt, { seq, gallery });
    const photos: Photo[] = [];
    const now = Date.now();
    const holdersOfPhoto = holdersIn(rt, { people, now });
    const listed: { id: string; ext: string; driveKey: string }[] = [];
    const ownHeld = rt.held.get(selfKey);
    const heldIds =
      rt.ownHeldRead === selfKey && ownHeld?.kind === "reports" ? ownHeld.ids : undefined;
    for (const d of derived) {
      const drive = driveByKey.get(d.driveKey);
      if (!drive) continue;
      // A blocked person's photos never reach this phone; a removed phone lists only the photos it holds in full.
      if (d.driveKey !== selfKey && isBlockedIn(rt, { key: d.driveKey })) {
        unservePhoto(rt, d.driveKey, d.id, d.ext);
        continue;
      }
      if (removed && d.driveKey !== selfKey && !heldIds?.has(d.id)) {
        unservePhoto(rt, d.driveKey, d.id, d.ext);
        continue;
      }
      listed.push({ id: d.id, ext: d.ext, driveKey: d.driveKey });
      const holders = holdersOfPhoto({
        id: d.id,
        driveKey: d.driveKey,
        memberName: d.memberName,
        ...(d.original ? { isOriginal: true as const } : {}),
      });
      const original = originalOf(rt, d, drive);
      if (original) originalRefs.set(`${d.driveKey}:${d.id}`, original);
      const originalState = original && (await originalStateOf(original, { rt, holders }));
      photos.push({
        id: d.id,
        ...(await servePhoto(rt, drive, d.driveKey, d)),
        name: d.name,
        mime: d.mime,
        size: d.size,
        addedAt: d.addedAt,
        member: { key: d.driveKey, name: d.memberName },
        ...(d.sha256 ? { sha256: d.sha256 } : {}),
        ...(d.takenAt ? { takenAt: d.takenAt } : {}),
        ...(d.video ? { video: d.video } : {}),
        folderId: rt.record.id,
        mine: d.driveKey === selfKey,
        ...(holders ? { holders } : {}),
        ...(original ? { original: original.facts } : {}),
        ...(originalState ? { originalState } : {}),
        ...(original && holders?.here ? { mark: markOf(holders, { now }) } : {}),
      });
    }
    rt.originals = originalRefs;
    if (rt.record.kind === "originals") {
      holding.listed({ folderId: rt.record.id, photos: [...originalRefs.values()] });
    }
    if (!removed) {
      const checked = listed.filter(({ driveKey, id }) => !originalRefs.has(`${driveKey}:${id}`));
      void checkHeldMarks(rt, { photos: checked, driveByKey }).catch((e) =>
        log("error", { where: "checkHeldMarks", err: errText(e) }),
      );
      void holding.checkNotes(rt.record.id);
    }
    if (!rt.heldBackfilled) {
      rt.heldBackfilled = true;
      if (rt.record.kind === "originals" && isStaying(rt)) {
        void deleteOldMade({
          own: rt.selfDrive,
          others: [rt.folderDrive, ...rt.memberDrives.values()],
        });
      }
      void dropIn(rt);
      void startHolding(rt)
        .then(() => backfillHeld(rt, listed))
        .catch((e) => log("error", { where: "backfillHeld", err: errText(e) }));
    }
    void fetchThumbsIn(
      rt,
      thumbsToFetch({
        photos: photos.map((p) => ({
          id: p.id,
          driveKey: p.member.key,
          addedAt: p.addedAt,
          ...(p.thumbUrl === undefined ? {} : { hasThumb: true as const }),
          holders: p.holders,
        })),
        connected: (k) => memberPresence(presence, k).connected,
      }),
      driveByKey,
    );
    const kept = photos.map((photo, at) => {
      const ext = listed[at]?.ext ?? "";
      return {
        id: photo.id,
        path: `${DRIVE_PATH_PHOTOS}/${photo.id}${ext}`,
        driveKey: photo.member.key,
        size: photo.size,
        addedAt: photo.addedAt,
        isVideo: photo.video !== undefined,
        ...(photo.original ? { isOriginal: true as const } : {}),
        holders: photo.holders,
      };
    });
    const lists = await listsRead;
    // Nothing tells when the bytes of a list came.
    if (rt.record.givenAs && !lists && adminDrive.stats().peers > 0)
      keepAgainLater(rt, KEEP_AGAIN_MS);
    const isAllHeard = lists && isEveryDriveHeard(rt, { lists, adminDrive, driveByKey });
    if (gallery.complete && gallery.unread.length === 0 && isAllHeard) {
      countLacking(rt, { files: kept });
    }
    void keepAllIn(
      rt,
      filesToKeep(kept, {
        connected: (k) => memberPresence(presence, k).connected,
        isWithComputer: (key) => isWithOwnComputer(rt, { key }),
        skipsBigVideos: rt.record.keepAll?.skipsBigVideos === true,
        isUnwanted: (file) => isUnwantedOriginal(rt, file),
      }),
      driveByKey,
    );
    return photos;
  }

  interface HeardDrivesOptions {
    lists: AlbumLists;
    adminDrive: Drive;
    driveByKey: ReadonlyMap<string, Drive>;
  }

  /** Computer: a drive it heard nothing of lists as empty, and somebody who is off can have photos of it. */
  function isEveryDriveHeard(rt: FolderRuntime, options: HeardDrivesOptions): boolean {
    const { lists, adminDrive, driveByKey } = options;
    if (adminDrive.stats().length === 0) return false;
    // Nobody waits for the photos of somebody blocked.
    const wanted = drivesWithPhotos(lists).filter((key) => !isBlockedIn(rt, { key }));
    const drives = wanted.map((key) => driveByKey.get(key));
    const unheard = drives.filter((drive) => {
      return !drive || (drive.stats().length === 0 && !rt.silentDrives?.has(drive.key));
    });
    for (const drive of unheard) {
      if (drive) void hearDrive(rt, drive).catch(answerErr("computer.hear"));
    }
    return unheard.length === 0;
  }

  /**
   * Computer: every phone writes to its drive before it asks to join, so a drive is empty only for who never
   * heard of it. The Admin's phone has all of them open: when it is here and says nothing of one, nobody got a
   * photo from there, as of a person who was let in and never came back. Then the album does not wait for it.
   */
  async function hearDrive(rt: FolderRuntime, drive: Drive): Promise<void> {
    const hearing = (rt.hearingDrives ??= new Set());
    const isAdminHere = () => memberPresence(presence, adminKeyOf(rt)).connected;
    // The album is listed again when somebody connects.
    if (hearing.has(drive.key) || !isAdminHere()) return;
    hearing.add(drive.key);
    await whenHeardOf(drive, { timeoutMs: HEAR_DRIVE_MS });
    hearing.delete(drive.key);
    if (closed || runtimes.get(rt.record.id) !== rt || !isAdminHere()) return;
    const { length, peers } = drive.stats();
    if (length === 0 && peers === 0) return keepAgainLater(rt, KEEP_AGAIN_MS);
    if (length === 0) (rt.silentDrives ??= new Set()).add(drive.key);
    keepSoon(rt);
  }

  interface CountLackingOptions {
    files: (FileToKeep & { holders: PhotoHolders | undefined })[];
  }

  /** Computer: notes which photos of an album from its person's phone it lacks, once it can know. */
  function countLacking(runtime: FolderRuntime, options: CountLackingOptions): void {
    const { files } = options;
    const isUnknown = isKindUnknown(runtime.record) || files.some(({ holders }) => !holders);
    if (!runtime.record.givenAs || isUnknown) return;
    const toKeep = files.filter((file) => {
      return file.holders?.kind === "inAlbum" && !isUnwantedOriginal(runtime, file);
    });
    const lacking = toKeep.filter(({ holders }) => !holders?.here);
    runtime.toKeep = toKeep.length;
    runtime.lacking = new Set(lacking.map(({ driveKey, id }) => `${driveKey}:${id}`));
    if (lacking.length === 0) void clearRetiredOf(runtime).catch(answerErr("computer.retired"));
    tellLacking(runtime);
  }

  /** Computer: tells its person's phone. One that starts over has nothing soon, so all of it is still to save. */
  function tellLacking(runtime: FolderRuntime): void {
    const { record, lacking, toKeep } = runtime;
    if (record.givenAs === undefined || lacking === undefined) return;
    const photosLeft = startOver.isAsked() ? (toKeep ?? 0) : lacking.size;
    computerAlbums.counted(record.givenAs, { photosLeft });
  }

  /** Computer: every photo is here with the album's new drives, so the bytes of the old one can go. */
  async function clearRetiredOf(runtime: FolderRuntime): Promise<void> {
    const { record } = runtime;
    const { retiredDrive: key } = record;
    if (key === undefined || freezesAlbum(record)) return;
    patchRecord(runtime, { retiredDrive: undefined });
    const albumKey = driveAlbumKey(record, key);
    const [, drive] = await deps.drives.open(key, { timeoutMs: 2_000, albumKey });
    if (drive && (await clearOldDrive(drive, { folderId: record.id, why: "followed" }))) {
      return deps.drives.release(drive);
    }
    patchRecord(runtime, { retiredDrive: key });
  }

  /** Says who has a photo, as this phone knows it now: undefined until its own notes were read. */
  function holdersIn(
    rt: FolderRuntime,
    { people, now }: { people: AlbumPerson[]; now: number },
  ): (photo: Parameters<typeof holdersFor>[0]["photo"]) => PhotoHolders | undefined {
    const selfKey = selfKeyOf(rt);
    const shown = peopleOnce(rt, people);
    const keys = new Set(shown.map(({ key }) => key));
    // Of a phone that was replaced the photos stay too, and nobody has that phone any more.
    const replaced = people.flatMap(({ key }) => (keys.has(key) ? [] : [key]));
    const pastAdmins = new Set([...pastAdminKeys(rt.record), ...replaced]);
    const former = { former: rt.former, pastAdmins };
    const isRemoved = rt.record.notice?.kind === "removed";
    const album = isRemoved
      ? { kind: "removed" as const }
      : { kind: "inAlbum" as const, people: shown, ...former };
    const yourColor = people.find((person) => person.self)?.color;
    return (photo) =>
      rt.ownHeldRead === selfKey
        ? holdersFor({
            photo,
            selfKey,
            held: rt.held,
            album,
            presence: (key) => memberPresence(presence, key),
            yourColor,
            now,
          })
        : undefined;
  }

  /** What the page said last about this phone's connection. Until it says: undefined, or false for a computer started as `isUnmetered`. */
  let onMobileData: boolean | undefined = deps.isUnmetered === true ? false : undefined;

  function whyStopKeeping(rt: FolderRuntime): KeepStop | undefined {
    const { keepAll, lifecycle } = rt.record;
    const isOpen = !closed && runtimes.get(rt.record.id) === rt && !freezesAlbum(rt.record);
    const isShown = isOpen && lifecycle === undefined && !isKindUnknown(rt.record);
    if (!isShown || !keepAll || onMobileData === undefined) return "ended";
    const mayFetch = !onMobileData || keepAll.mobileData;
    return mayFetch ? undefined : "mobileData";
  }

  /**
   * Set only on a computer without mobile data; everywhere else an open page lists the albums. An album
   * not kept in full is left alone, previews too: nobody asked for its photos here, and its page
   * fetches the previews when it is opened.
   */
  const listAgain = deps.isUnmetered
    ? createListAgain({
        async list(id) {
          await readyPromise;
          const rt = runtimes.get(id);
          if (!rt || whyStopKeeping(rt) !== undefined) return;
          log("keepAll.list", { folder: short(id) });
          await listPhotosIn(rt, { isForScreen: false });
        },
        log,
      })
    : undefined;

  /** The album may have photos to fetch now. A start needs no call: nothing can be fetched before somebody's phone is learned. */
  function keepSoon(rt: FolderRuntime) {
    if (rt.record.keepAll) listAgain?.soon(rt.record.id);
  }

  /**
   * Fetches what an album kept in full still lacks, one pass at a time. As with previews, a call while a
   * pass runs is kept, the latest one per album, and runs when the pass ends. Never rejects.
   */
  const keepRuns = new Set<string>();
  const keepsWaiting = new Map<
    string,
    { rt: FolderRuntime; files: FileToKeep[]; driveByKey: ReadonlyMap<string, Drive> }
  >();
  async function keepAllIn(
    rt: FolderRuntime,
    files: FileToKeep[],
    driveByKey: ReadonlyMap<string, Drive>,
  ): Promise<void> {
    const id = rt.record.id;
    if (keepRuns.has(id)) {
      keepsWaiting.set(id, { rt, files, driveByKey });
      return;
    }
    if (whyStopKeeping(rt) === "ended") return;
    keepRuns.add(id);
    const run = await keepFiles(files, {
      driveOf: (k) => driveByKey.get(k),
      whyStop: () => whyStopKeeping(rt),
      whyNotFetch: async (file, { size, isRunning }) => {
        const drive = driveByKey.get(file.driveKey);
        if (!drive) return undefined;
        const original = rt.originals?.get(`${file.driveKey}:${file.id}`);
        // It would be refused once it is here, and a refused one can never be cleared.
        if (original && size !== original.facts.bytes) return "tooLarge";
        return whyNotFetchVideo({
          drive,
          path: file.path,
          size,
          limitBytes: deps.videoFetchBytes,
          freeBytes: () => freeBytesIn(fs, deps.storageDir),
          isRunning,
          log,
        });
      },
      isUnwanted: (file) => isUnwantedOriginal(rt, file),
      async landed(photoId) {
        const file = files.find((each) => each.id === photoId);
        const original = file && rt.originals?.get(`${file.driveKey}:${photoId}`);
        if (original && !(await originals.isGood(original))) return;
        await noteHeld(rt, photoId);
        const { givenAs } = rt.record;
        const isCounted = file && rt.lacking?.delete(`${file.driveKey}:${photoId}`);
        if (givenAs && isCounted) tellLacking(rt);
      },
      log,
    });
    keepRuns.delete(id);
    if (files.length > 0) log("keepAll.pass", { folder: short(id), files: files.length, ...run });
    const { stopped, gaveUp } = run;
    if (stopped !== "ended") {
      if (rt.keepAllPaused !== stopped) {
        rt.keepAllPaused = stopped;
        deps.onChanged({ cause: "enroll", folderId: id });
      }
      if (stopped === undefined && gaveUp > 0) keepAgainLater(rt, KEEP_AGAIN_MS);
      // Elsewhere the next look is when a page lists the album.
      if (stopped === "noSpace" && listAgain) keepAgainLater(rt, FULL_DISK_AGAIN_MS);
    }
    const waiting = keepsWaiting.get(id);
    keepsWaiting.delete(id);
    if (waiting) await keepAllIn(waiting.rt, waiting.files, waiting.driveByKey);
  }

  /** Nothing else starts a pass while the phones stay connected and no photo changes. */
  const keepTimers = new Map<string, { timer: ReturnType<typeof setTimeout>; at: number }>();
  function keepAgainLater(rt: FolderRuntime, waitMs: number) {
    const id = rt.record.id;
    const at = Date.now() + waitMs;
    const pending = keepTimers.get(id);
    if (closed || (pending && pending.at <= at)) return;
    if (pending) {
      clearTimeout(pending.timer);
      retryTimers.delete(pending.timer);
    }
    const timer = setTimeout(() => {
      retryTimers.delete(timer);
      keepTimers.delete(id);
      if (whyStopKeeping(rt) === "ended") return;
      deps.onChanged({ cause: "holders", folderId: id });
      keepSoon(rt);
    }, waitMs);
    keepTimers.set(id, { timer, at });
    retryTimers.add(timer);
  }

  /**
   * Fetches missing previews for one album, one pass at a time. A call while a pass runs is kept (the
   * latest one per album) and runs when the pass ends: the pass in flight may have started before a
   * friend's phone connected, and stops at its first timeout, so nothing else would fetch what the
   * new call found. Never rejects.
   */
  const thumbRuns = new Set<string>();
  const thumbsWaiting = new Map<
    string,
    { rt: FolderRuntime; todo: ThumbToFetch[]; driveByKey: ReadonlyMap<string, Drive> }
  >();
  async function fetchThumbsIn(
    rt: FolderRuntime,
    todo: ThumbToFetch[],
    driveByKey: ReadonlyMap<string, Drive>,
  ): Promise<void> {
    const id = rt.record.id;
    if (todo.length === 0) return;
    if (thumbRuns.has(id)) {
      thumbsWaiting.set(id, { rt, todo, driveByKey });
      return;
    }
    if (runtimes.get(id) !== rt || freezesAlbum(rt.record) || isKindUnknown(rt.record)) return;
    thumbRuns.add(id);
    try {
      await fetchThumbs({
        todo,
        driveOf: (k) => driveByKey.get(k),
        maxBytes: PICTURE_LIMITS.grid.bytes,
        landed: (photoId) =>
          runtimes.get(id) === rt && !freezesAlbum(rt.record)
            ? notePreviewed(rt, photoId)
            : Promise.resolve(),
        log,
      });
    } finally {
      thumbRuns.delete(id);
    }
    const waiting = thumbsWaiting.get(id);
    thumbsWaiting.delete(id);
    if (waiting) await fetchThumbsIn(waiting.rt, waiting.todo, waiting.driveByKey);
  }

  /**
   * Serve a photo's display copy and thumbnail on the loopback server. Nothing
   * is downloaded here: each route spools its bytes off the drive the first
   * time the Web layer loads it (see `lazy-media.ts`).
   */
  async function servePhoto(
    rt: FolderRuntime,
    drive: Drive,
    driveKey: string,
    p: { id: string; ext: string; mime: string; hasThumb?: true; original?: OriginalFacts },
  ): Promise<{ url: string; thumbUrl?: string }> {
    const origin = await deps.server.origin();
    const serve = (drivePath: string, spoolName: string, mime: string, display = false) => {
      // `p.id`/`p.ext` derive from untrusted drive photo keys, so the spool
      // name must be filesystem-safe — never interpolate them raw (issue #71).
      const route = `/photos/${rt.record.id}/${spoolName}`;
      const spoolPath = path.join(spoolDirFor(rt.record.id), spoolName);
      const fullLimit = p.hasThumb ? PICTURE_LIMITS.full : PICTURE_LIMITS.camera;
      const limit = display ? fullLimit : PICTURE_LIMITS.grid;
      lazyMedia.serve(route, {
        mime,
        open: async (asked) => {
          if (refusedPictures.has(spoolPath)) throw new Error("the picture is refused");
          const isOthers = driveKey !== selfKeyOf(rt);
          await spoolToFile(drive, {
            drivePath,
            spoolPath,
            ...(isOthers ? { maxBytes: limit.bytes } : {}),
            isWanted: () => !closed && lazyMedia.has(route) && asked.isWanted(),
          });
          // Also one that was here already: an earlier version kept it without a look.
          const checked = isOthers
            ? await checkPictureFile(fs, { path: spoolPath, limit })
            : "good";
          if (checked === "refused") {
            refusedPictures.add(spoolPath);
            fs.rmSync(spoolPath, { force: true });
          }
          if (checked !== "good") throw new Error(`the picture is ${checked}`);
          log("photo.spooled", {
            folder: short(rt.record.id),
            photo: short(p.id),
            display,
            own: driveKey === selfKeyOf(rt),
          });
          if (driveKey !== selfKeyOf(rt)) {
            if (display) {
              void noteHeld(rt, p.id).catch((e) =>
                log("error", { where: "noteHeld", err: errText(e) }),
              );
            } else {
              void notePreviewed(rt, p.id).catch((e) =>
                log("error", { where: "notePreviewed", err: errText(e) }),
              );
            }
          }
          if (isOthers && asked.isForGrid) {
            const inGrid = await checkPictureFile(fs, {
              path: spoolPath,
              limit: PICTURE_LIMITS.cameraInGrid,
            });
            // The file stays: opening the photo has more room.
            if (inGrid !== "good") throw new Error("the photo is only for opening");
          }
          return spoolPath;
        },
      });
      rt.mounted.add(route);
      return `${origin}${route}`;
    };
    /** A video is not spooled: its route reads the ranges the player asks for off the drive (see `video/video-media.ts`). */
    function serveVideo(drivePath: string, options: { spoolName: string }) {
      const route = `/photos/${rt.record.id}/${options.spoolName}`;
      videoMedia.serve(route, {
        readRange: (range) => drive.readRange(drivePath, range),
        whyNotSend({ size, isRunning }) {
          if (driveKey === selfKeyOf(rt)) return Promise.resolve(undefined);
          return whyNotFetchVideo({
            drive,
            path: drivePath,
            size,
            limitBytes: deps.videoFetchBytes,
            freeBytes: () => freeBytesIn(fs, deps.storageDir),
            isRunning,
            log,
          });
        },
        isWhole: () => drive.has(drivePath),
        onWhole: () => {
          if (driveKey === selfKeyOf(rt)) return;
          void noteHeld(rt, p.id).catch((e) =>
            log("error", { where: "noteHeld", err: errText(e) }),
          );
        },
      });
      rt.mounted.add(route);
      return `${origin}${route}`;
    }
    /** An original is streamed from the drive: it has no second copy in the cache. */
    function serveOriginal(original: OriginalRef, options: { spoolName: string }) {
      const route = `/photos/${rt.record.id}/${options.spoolName}`;
      lazyMedia.serve(route, {
        mime: p.mime,
        open(asked) {
          const ref = refOf(original);
          const isWanted = () => !closed && lazyMedia.has(route) && asked.isWanted();
          return formats.open(original, {
            isWanted,
            isListed: () => !closed && lazyMedia.has(route),
            isCleared: () => holding.isCleared(ref),
            async openOriginal() {
              // One that no phone here opens is not fetched, so it stays cleared.
              if (originals.opener.isShowable(original) && !holding.takeOffList(ref)) {
                throw new Error("the original is being cleared");
              }
              return originals.open(original, {
                isWanted: () => isWanted() && !holding.isCleared(ref),
              });
            },
          });
        },
      });
      rt.mounted.add(route);
      return `${origin}${route}`;
    }
    const displayPath = `${DRIVE_PATH_PHOTOS}/${p.id}${p.ext}`;
    const spoolName = spoolNameFor(driveKey, p.id, p.ext);
    const original = originalOf(rt, p, drive);
    let url: string;
    if (original) url = serveOriginal(original, { spoolName });
    else if (p.ext === VIDEO_EXT) url = serveVideo(displayPath, { spoolName });
    else url = serve(displayPath, spoolName, p.mime, true);
    if (!p.hasThumb) return { url };
    const thumbUrl = serve(
      `${DRIVE_PATH_THUMBS}/${p.id}${RENDITION_EXT}`,
      spoolNameFor(driveKey, p.id, `thumb${RENDITION_EXT}`),
      "image/jpeg",
    );
    return { url, thumbUrl };
  }

  interface VersionsOptions {
    versions: ReadonlyMap<string, number>;
  }

  function keepVersions(rt: FolderRuntime, options: VersionsOptions): void {
    const before = rt.record.wholeVersions ?? {};
    const isNews = [...options.versions].some(([key, version]) => before[key] !== version);
    if (!isNews) return;
    patchRecord(rt, { wholeVersions: { ...before, ...Object.fromEntries(options.versions) } });
  }

  /** Drops photos others deleted from this album's cache and storage. One pass at a time per album; never rejects. */
  const dropRuns = new Map<string, { running: Promise<void>; again: boolean }>();
  function dropIn(rt: FolderRuntime): Promise<void> {
    const id = rt.record.id;
    const active = dropRuns.get(id);
    if (active) {
      active.again = true;
      return active.running;
    }
    const run = { again: false, running: Promise.resolve() };
    run.running = (async () => {
      do {
        run.again = false;
        await dropPass(rt);
      } while (run.again);
    })().finally(() => dropRuns.delete(id));
    dropRuns.set(id, run);
    return run.running;
  }

  async function dropPass(rt: FolderRuntime) {
    if (rt.locked) return;
    try {
      if (runtimes.get(rt.record.id) !== rt) return;
      if (freezesAlbum(rt.record)) return;
      const selfKey = selfKeyOf(rt);
      const all = galleryDrives({
        role: rt.record.role,
        folderDrive: rt.folderDrive,
        selfDrive: rt.selfDrive,
        memberDrives: rt.memberDrives,
        removed: false,
      }).filter(
        (s) => s.key !== selfKey && !(rt.record.role === "creator" && s.drive === rt.folderDrive),
      );
      // A kept copy is read-only: only its clearing of every version runs on it, never its clearing of deleted bytes.
      const others = all.filter((s) => !rt.keptAt.has(s.key));
      const kept = all.filter((s) => rt.keptAt.has(s.key));
      let spoolNames: string[] = [];
      try {
        spoolNames = fs.readdirSync(spoolDirFor(rt.record.id));
      } catch {
        // no spool dir yet
      }
      // A JPEG made of an original goes with its photo, as a spooled copy does.
      for (const { drive, id, path: file } of formats.convertedIn(rt.record.id)) {
        const ext = file.slice(`${DRIVE_PATH_PHOTOS}/${id}`.length);
        spoolNames.push(spoolNameFor(drive.key, id, ext));
      }
      const { record } = rt;
      // The photos stay hidden until then.
      const removed = mayAdminNotDelete(record) ? {} : await readRemovedIn(rt.folderDrive);
      // Before the bytes are cleared: that waits for reads under way.
      await endDeletedVideos(rt, removed);
      const result = await dropDeleted({
        others,
        kept,
        selfKey,
        selfDrive: rt.selfDrive,
        removed,
        spoolNames,
        ...(record.ofPerson
          ? { keepsAll: (driveKey, { paths }) => endsGivenAlbum(record, { driveKey, paths }) }
          : {}),
        async beforeClear(driveKey, { paths }) {
          const live = others.find(({ key }) => key === driveKey)?.drive;
          // Only a computer keeps what its person deleted.
          const isOfPerson = driveKey === record.personDrive || isOfOwnPhones(rt, driveKey);
          const isKeptHere = isOfPerson && isSomebodysComputer();
          if (!isKeptHere || live === undefined) return true;
          return keepOwnDeleted(rt, { live, paths, removed });
        },
        forget: (driveKey, id, ext) => {
          forgetPhoto(rt, driveKey, id, ext);
          pruneIndex(id, driveKey);
        },
        removeSpool: (name) =>
          fs.rmSync(path.join(spoolDirFor(rt.record.id), name), { force: true }),
        log: (event, fields) => log(event, { folder: short(rt.record.id), ...fields }),
        timeoutMs: 2_000,
      });
      // Where this computer has a place of its own only its person's photos are looked back for.
      const isLookedBackFor = (key: string) =>
        Boolean(record.ofPerson) || key === record.personDrive;
      const versions = new Map([...result.versions].filter(([key]) => isLookedBackFor(key)));
      if (!freezesAlbum(record)) keepVersions(rt, { versions });
      if (result.isPostponed) putAsideLater(rt);
      if (result.isKept) return await hearRemoved(rt);
      await forgetHeld(rt, result.cleared);
      // A phone whose cache was wiped has a held mark and no cached copy: its record still goes once the bytes do.
      await rt.holding?.done;
      const known = ownDeletesOf(rt);
      const reads = await Promise.all(
        [{ key: selfKey, drive: rt.selfDrive }, ...others]
          .filter((s) => rt.held.get(s.key)?.kind === "reports")
          .map(
            async (s) =>
              [
                s.key,
                await readDeleted(s.drive, {
                  timeoutMs: 1_500,
                  log: (event, fields) => log(event, { folder: short(rt.record.id), ...fields }),
                }),
              ] as const,
          ),
      );
      let grew = false;
      for (const [key, ids] of reads) {
        if (ids === undefined) continue;
        const before = known.get(key) ?? new Set<string>();
        const next = new Set([...before, ...ids]);
        if (next.size > before.size) grew = true;
        known.set(key, next);
      }
      if (grew) deps.onChanged({ cause: "holders", folderId: rt.record.id });
      const own = rt.ownHeldRead === selfKey ? rt.held.get(selfKey) : undefined;
      await forgetHeld(
        rt,
        stillToDrop({
          report: own,
          removed: withOwnDeletes(removed, known),
          live: result.clearedDrives,
        }).filter((id) => !rt.unheld.has(id)),
      );
    } catch (e) {
      log("error", { where: "dropDeleted", folder: short(rt.record.id), err: errText(e) });
    }
  }

  /** Stops playing every video of the album. */
  function endVideos(rt: FolderRuntime): void {
    for (const route of rt.mounted) videoMedia.drop(route);
  }

  /** Stops playing videos that were deleted. A video has no cached copy for `dropDeleted` to find it by. */
  async function endDeletedVideos(
    rt: FolderRuntime,
    removed: Readonly<Record<string, unknown>>,
  ): Promise<void> {
    for (const route of [...rt.mounted].filter((mounted) => videoMedia.has(mounted))) {
      const video = parseSpoolName(route.slice(route.lastIndexOf("/") + 1));
      if (!video) continue;
      const tomb = removed[`${video.driveKey}:${video.id}`] !== undefined;
      if (tomb || (await videoMedia.isGone(route))) {
        forgetPhoto(rt, video.driveKey, video.id, video.ext);
      }
    }
  }

  /** Stop serving a photo's routes; the cached bytes stay. */
  function unservePhoto(rt: FolderRuntime, driveKey: string, id: string, ext: string) {
    for (const name of photoSpoolNames(driveKey, id, ext)) {
      const route = `/photos/${rt.record.id}/${name}`;
      stopServing(route);
      rt.mounted.delete(route);
    }
  }

  function photoSpoolNames(driveKey: string, id: string, ext: string) {
    return [spoolNameFor(driveKey, id, ext), spoolNameFor(driveKey, id, `thumb${RENDITION_EXT}`)];
  }

  /** Stop serving a photo that left the album, and drop its cached bytes. */
  function forgetPhoto(rt: FolderRuntime, driveKey: string, id: string, ext: string) {
    unservePhoto(rt, driveKey, id, ext);
    formats.forget({ folderId: rt.record.id, driveKey, id });
    for (const name of photoSpoolNames(driveKey, id, ext)) {
      try {
        fs.rmSync(path.join(spoolDirFor(rt.record.id), name), { force: true });
      } catch {
        // never spooled
      }
    }
  }

  interface SpoolOptions {
    drivePath: string;
    spoolPath: string;
    maxBytes?: number;
    isWanted: () => boolean;
  }

  /** Copies a photo off its drive to the cache, waiting for its phone while somebody wants the photo. */
  async function spoolToFile(drive: Drive, options: SpoolOptions): Promise<void> {
    const { drivePath, spoolPath, maxBytes = MAX_SPOOL_BYTES, isWanted } = options;
    if (fs.existsSync(spoolPath)) return;
    fs.mkdirSync(path.dirname(spoolPath), { recursive: true });
    // Unique tmp per call so concurrent spools of the same photo never collide;
    // rename is atomic (last write wins, content is identical).
    const tmp = `${spoolPath}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    let ok = false;
    let stream: Awaited<ReturnType<typeof openPhoto>> | undefined;
    try {
      stream = await openPhoto(
        { readRange: (range) => drive.readRange(drivePath, range) },
        { maxBytes, waitMs: COPY_STALL_MS, isWanted },
      );
      if (stream === "empty") fs.writeFileSync(tmp, "");
      else {
        const pumped = pumpToFile(stream, tmp, maxBytes, fs);
        const stopLooking = endWhenUnwanted(stream, { everyMs: COPY_STALL_MS, isWanted });
        await pumped.finally(stopLooking);
      }
      fs.renameSync(tmp, spoolPath);
      ok = true;
    } finally {
      if (!ok) {
        // Ends the fetch too: a stream left open brings the rest of the photo.
        if (stream && stream !== "empty") stream.destroy();
        // A failed or oversized/capped spool (e.g. a malicious photo past
        // MAX_SPOOL_BYTES, or a disk error) must not leave its staging file
        // behind — clean it up so the cache spool dir never accumulates orphan
        // `*.tmp` files (issues #90/#92). The writer opens its destination file
        // asynchronously, so a fast failure can race the open: the synchronous
        // unlink below sees ENOENT (file not yet on disk) while the open still
        // completes and creates it afterwards. Remove it now and again on the
        // next tick to catch that late open — this is the load-dependent CI
        // flake reported in #142.
        try {
          fs.unlinkSync(tmp);
        } catch {
          // already gone
        }
        setImmediate(() => {
          try {
            fs.unlinkSync(tmp);
          } catch {
            // already gone
          }
        });
      }
    }
  }

  async function seedSamplePhotos(drive: Drive) {
    try {
      const list = drive.list(DRIVE_PATH_PHOTOS);
      for await (const _ of list) return; // non-empty — already seeded
    } catch {
      // empty
    }
    const samples = [
      { name: "sunset.jpg", data: SAMPLE_1, mime: "image/jpeg" },
      { name: "peaks.jpg", data: SAMPLE_2, mime: "image/jpeg" },
      { name: "lake.jpg", data: SAMPLE_3, mime: "image/jpeg" },
    ];
    const addedAt = Date.now() - samples.length * 60_000;
    for (const [i, sample] of samples.entries()) {
      const id = newId(deps.crypto);
      await drive.put(`${DRIVE_PATH_PHOTOS}/${id}.jpg`, sample.data, {
        metadata: { addedAt: addedAt + i * 60_000, name: sample.name, mime: sample.mime },
      });
    }
    console.log("[justus] seeded sample photos");
  }

  /** Contain an import path (#93/#97). Normalize `..`/relative
   * segments (path.resolve) and reject anything that escapes an allowed root
   * (the native picker copies selections into `cacheDir`), then reject any
   * symlink component (which could point outside the root). The symlink walk
   * uses lstat so neither the final entry nor an ancestor is followed. Every
   * check runs before any bytes are read. */
  function checkImport(
    filePath: string,
  ): [CoreError, null] | [null, { resolved: string; size: number }] {
    const resolved = path.resolve(filePath);
    const matchedRoot = importRoots.find((root) => isWithinRoot(resolved, root));
    if (!matchedRoot) {
      return err(PhotoError.FORBIDDEN, `Import path escapes allowed roots: ${filePath}`);
    }
    try {
      assertNoSymlink(resolved, matchedRoot);
    } catch {
      return err(PhotoError.FORBIDDEN, `Import path contains a symlink: ${filePath}`);
    }
    let stat: ReturnType<typeof fs.statSync>;
    try {
      stat = fs.statSync(resolved);
    } catch {
      return err(PhotoError.NOT_FOUND, `No file at ${filePath}`);
    }
    if (!stat.isFile()) {
      return err(PhotoError.NOT_FOUND, `Not a file: ${filePath}`);
    }
    return [null, { resolved, size: stat.size }];
  }

  /** `checkImport`, and the whole file's bytes. */
  function readImport(
    filePath: string,
  ):
    | [CoreError, null]
    | [null, { resolved: string; bytes: import("bare-buffer").Buffer; size: number }] {
    const [refused, file] = checkImport(filePath);
    if (refused) return [refused, null];
    try {
      const bytes = fs.readFileSync(file.resolved) as unknown as import("bare-buffer").Buffer;
      return [null, { ...file, bytes }];
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      return err(ErrorCode.HOST_ERROR, `Failed to read file: ${message}`);
    }
  }

  /** Lowercased extension of a file name; `"."` alone counts as none. */
  const extOf = (name: string) => path.extname(name).toLowerCase().replace(/^\.$/, "");

  /** The last stamp this phone gave a photo: adds in one run get strictly increasing stamps. */
  let lastAddedAt = 0;

  function nextAddedAt(): number {
    lastAddedAt = Math.max(Date.now(), lastAddedAt + 1);
    return lastAddedAt;
  }

  const videoJobs = createVideoJobs({
    async remove({ id, folderId }) {
      const [failed] = await store.remove(id, folderId);
      return !failed;
    },
  });
  const unfinishedVideos = createUnfinishedAdds({
    dir: path.join(deps.storageDir, "video-adds"),
    fs,
    path,
    log,
  });

  /** True when this phone may no longer add photos to the album: a reader, or removed from it. */
  function lacksAddRight(rt: FolderRuntime): boolean {
    return rt.record.role === "reader" || rt.record.notice?.kind === "removed";
  }

  /** False while the album is left or deleted. */
  function isOnThisPhone(lifecycle: LifecycleActor | undefined): boolean {
    const name = lifecycle?.state.name ?? "shownInYourAlbums";
    return name === "shownInYourAlbums" || name === "archived";
  }

  /** False once the album is being left or deleted, or this phone was removed from it. */
  function isStaying(rt: FolderRuntime): boolean {
    return isOnThisPhone(lifecycles.get(rt.record.id)) && rt.record.notice?.kind !== "removed";
  }

  /** The drive this phone writes to now, and why it may not (any more). */
  function videoTargetOf(rt: FolderRuntime): VideoTarget {
    const drive = rt.selfDrive;
    const findRefusal = () => {
      if (lacksAddRight(rt)) {
        return refuse("no-right");
      }
      if (isHandedOn(rt.record)) return refuse("handed-over");
      // The album waits for the drive to leave or be deleted, so the video gives way.
      if (!isOnThisPhone(lifecycles.get(rt.record.id))) {
        return refuse("no-right");
      }
      if (isBeingMoved(rt.record)) return refuse("album-moved");
      const isCurrent = runtimes.get(rt.record.id) === rt && rt.selfDrive === drive;
      return isCurrent ? undefined : refuse("album-moved");
    };
    return { drive, findRefusal };
  }

  /** `id`: of the copy, or of the photo when the other album has it already. */
  interface CopiedPhoto {
    id: string;
    copied: boolean;
  }

  interface CopyRequest extends CopyToAlbums {
    cancelSwitch: CancelSwitch;
  }

  interface CopyTurn extends CopyRequest {
    /** The copy gave way as often as it does: photos and people let in now wait for it. */
    keepsTurn: boolean;
  }

  interface RunningCopy {
    from: FolderRuntime;
    drive: Drive;
    target: VideoTarget;
    toFolderId: string;
    cancelSwitch: CancelSwitch;
    keepsTurn: boolean;
  }

  interface AlbumTurn {
    folderId: string;
    cancelSwitch: CancelSwitch;
  }

  interface VideoAddRequest {
    request: VideoRequest;
    cancelSwitch: CancelSwitch;
  }

  /** A photo written now would land on drives a removed person can still read: this Admin owes a key change, or this phone knows of one and has not followed it yet. */
  function isBeingMoved(record: FolderRecord): boolean {
    return needsOwedMove(record) || isFollowingMove(record);
  }

  /** The Admin moved the album and this phone, which knows it, is still on the drives they left. How the request ended does not matter: nobody but a removed person reads those drives now. */
  function isFollowingMove(record: FolderRecord): boolean {
    return state.asks.some(
      (ask) => ask.replaces === record.id && ask.replacedKey === record.shareKey,
    );
  }

  /** Before an add: makes the owed key change now, or gives a move being followed a few seconds to finish. Never call it while holding an album's locks. */
  async function finishMove(folderId: string): Promise<void> {
    await finishOwedMove(folderId);
    const deadline = Date.now() + FOLLOW_WAIT_MS;
    while (!closed && Date.now() < deadline) {
      const rt = runtimes.get(folderId);
      if (!rt || !isStaying(rt) || !isFollowingMove(rt.record)) return;
      await sleep(100);
    }
  }

  function moveOwedRefusal(folderId: string): EitherResult<never> {
    const why = owedFailures.get(folderId) ?? "The album is being changed";
    return err(PhotoError.ALBUM_NOT_CHANGED, why);
  }

  /** Runs `run` in the album's turn. Cancelled while in line, it makes no running copy give way. */
  function inTurnUntilCancelled<T>(run: () => Promise<T>, turn: AlbumTurn): Promise<T> {
    const { folderId, cancelSwitch } = turn;
    const { whenCancelled } = cancelSwitch;
    const inPhotoTurn = () => onePhotoChange(folderId, run, whenCancelled);
    return oneChangePerAlbum(folderId, inPhotoTurn, whenCancelled);
  }

  async function addVideoTo(
    before: FolderRuntime,
    options: VideoAddRequest,
  ): Promise<EitherResult<Photo>> {
    const { request, cancelSwitch } = options;
    await finishMove(before.record.id);
    // Read again: following a move opens the album on new drives.
    const rt = runtimes.get(before.record.id) ?? before;
    if (rt.locked) {
      deleteVideoFiles(request, { fs, checkImport });
      return err(
        PhotoError.INVALID_KEY,
        "This album is locked: its key is missing, so photos cannot be added",
      );
    }
    if (isBeingMoved(rt.record)) {
      deleteVideoFiles(request, { fs, checkImport });
      return moveOwedRefusal(rt.record.id);
    }
    await readKindToAdd(rt);
    // Somebody who may not add is told that first, below.
    const refusedKind = lacksAddRight(rt) ? undefined : refuseUnknownKind(rt.record);
    if (refusedKind) {
      deleteVideoFiles(request, { fs, checkImport });
      return refusedKind;
    }
    const selfKey = selfKeyOf(rt);
    const target = videoTargetOf(rt);
    const [refused, added] = await addVideoFiles(request, {
      cancelSwitch,
      fs,
      checkImport,
      target,
      freeBytes: () => freeBytesIn(fs, deps.storageDir),
      unfinished: unfinishedVideos,
      // The photo lock inside, as everywhere, and before the first byte: a photo that holds it waits for the drive.
      inTurn: (run) => inTurnUntilCancelled(run, { folderId: rt.record.id, cancelSwitch }),
      newId: () => newId(deps.crypto),
      nextAddedAt,
      now: Date.now,
      log,
    });
    if (refused) return [refused, null];
    const { id, ext, size, metadata } = added;
    const { thumb: _, ...shown } = metadata;
    deps.onChanged({ cause: "add", folderId: rt.record.id, memberKey: selfKey });
    return ok({
      id,
      ...(await servePhoto(rt, target.drive, selfKey, { id, ext, ...shown, hasThumb: true })),
      ...shown,
      size,
      member: { key: selfKey, name: state.name },
      folderId: rt.record.id,
      mine: true,
    });
  }

  /** Why nothing may be added to the album now, or undefined. */
  function findAddRefusal(rt: FolderRuntime | null): EitherResult<never> | undefined {
    if (!rt) return err(PhotoError.FOLDER_NOT_FOUND, "The album is not on this phone");
    if (lacksAddRight(rt)) return err(PhotoError.NOT_A_MEMBER, "Readers cannot add photos");
    if (rt.locked) return lockedRefusal();
    if (isHandedOn(rt.record))
      return err(PhotoError.HANDOVER_REFUSED, "The album has been handed over");
    return undefined;
  }

  /** Puts a copy just written to this phone's drive in the index, so adding its bytes again finds it. */
  function indexCopy(album: FolderRuntime, copy: Extract<OwnPhotoCopy, { kind: "copied" }>) {
    const { name, mime, sha256, addedAt } = copy.metadata;
    if (typeof sha256 !== "string") return;
    indexPhoto({
      id: copy.id,
      driveKey: selfKeyOf(album),
      folderId: album.record.id,
      name: typeof name === "string" ? name : copy.id,
      mime: typeof mime === "string" ? mime : "application/octet-stream",
      size: copy.size,
      addedAt: Number(addedAt),
      sha256,
      ext: copy.ext,
      hasThumb: true,
    });
  }

  /** Why a running copy must stop, or undefined. `drive` is the one it reads. */
  function findCopyStop(copy: RunningCopy): CopyStop | undefined {
    const { from, drive, target, toFolderId, cancelSwitch, keepsTurn } = copy;
    const stop = findStop({ cancelSwitch, target });
    // The other album gets new drives: the copy starts again and is written there.
    if (stop) return stop.code === "album-moved" ? { kind: "give-way" } : stop;
    const fromFolderId = from.record.id;
    const current = runtimes.get(fromFolderId);
    const isGoing =
      (!current && !switching.has(fromFolderId)) || !isOnThisPhone(lifecycles.get(fromFolderId));
    if (isGoing) return { kind: "not-found" };
    // The first album got new drives: the photo is copied from there.
    const hasMoved = current !== from || from.selfDrive !== drive;
    const mustGiveWay = beingRemovedFrom.has(toFolderId) || hasMoved;
    const isWaitedFor =
      oneChangePerAlbum.isWaitedFor(toFolderId) || onePhotoChange.isWaitedFor(toFolderId);
    return mustGiveWay || (isWaitedFor && !keepsTurn) ? { kind: "give-way" } : undefined;
  }

  /** What the page hears when a copy was stopped, in the words other refusals have. */
  function stoppedCopy(refusal: VideoRefusal, options: CopyRequest): EitherResult<never> {
    const { toFolderId } = options;
    if (refusal.code === "cancelled") return [toCoreError(refusal), null];
    return findAddRefusal(runtimeFor(toFolderId)) ?? moveOwedRefusal(toFolderId);
  }

  /** Runs inside the locks of the album the copy goes to. Undefined: it gave way to other work and is to start again. */
  async function copyInTurn(
    id: string,
    options: CopyTurn,
  ): Promise<EitherResult<CopiedPhoto> | undefined> {
    const { fromFolderId, toFolderId, cancelSwitch, keepsTurn } = options;
    // Either album may have moved while this copy waited for its turn: it waits for that outside the locks.
    if (isWaitingToSettle(options)) return undefined;
    // Read again: either album may have been left meanwhile.
    const to = runtimeFor(toFolderId);
    const refused = findAddRefusal(to);
    if (refused || !to) return refused ?? lockedRefusal();
    if (isBeingMoved(to.record)) return undefined;
    const from = runtimeFor(fromFolderId);
    if (!from || from.locked || from === to)
      return err(PhotoError.NOT_FOUND, `No photo ${id} to copy`);
    await Promise.all([readKindToAdd(from), readKindToAdd(to)]);
    const target = videoTargetOf(to);
    const running = { from, drive: from.selfDrive, target, toFolderId, cancelSwitch, keepsTurn };
    const copy = await copyOwnPhoto({
      // Only this phone's own drive: another person's photo was shared with that album alone.
      from: running.drive,
      to: target.drive,
      kinds: { from: from.record.kind ?? "copies", to: to.record.kind ?? "copies" },
      id,
      newId: () => newId(deps.crypto),
      nextAddedAt,
      hasRoom(bytes) {
        const free = freeBytesIn(fs, deps.storageDir);
        return free === undefined || free >= bytes + SPARE_BYTES;
      },
      unfinished: unfinishedVideos,
      cancelSwitch,
      findStop: () => findCopyStop(running),
      log,
    });
    log("photo.copied", { folder: short(toFolderId), photo: short(id), outcome: copy.kind });
    switch (copy.kind) {
      case "copied":
        indexCopy(to, copy);
        deps.onChanged({ cause: "add", folderId: toFolderId, memberKey: selfKeyOf(to) });
        return ok({ id: copy.id, copied: true });
      case "already-there":
        return ok({ id, copied: false });
      case "give-way":
        return undefined;
      case "refused":
        return stoppedCopy(copy, options);
      case "not-found":
        return err(PhotoError.NOT_FOUND, `No photo ${id} of this phone's`);
      case "no-small-copy":
        return err(PhotoError.UNSUPPORTED_FORMAT, "The photo has no small copy");
      case "no-room":
        return err(PhotoError.VIDEO_NO_SPACE, "disk full: no room for the copy");
      case "failed":
        return err(ErrorCode.PLUGIN_ERROR, `Could not copy the photo: ${copy.reason}`);
    }
  }

  /** True while a copy between the albums has to wait for one of them to catch up. False once either is being left or deleted: the copy then ends. */
  function isWaitingToSettle(albums: CopyToAlbums): boolean {
    const ids = [albums.fromFolderId, albums.toFolderId];
    const isGoing = ids.some(
      (id) => !switching.has(id) && !(runtimes.has(id) && isOnThisPhone(lifecycles.get(id))),
    );
    return !isGoing && ids.some(isCatchingUp);
  }

  /** Waits until both albums are on the drives they stay on, with this phone's own photos there: before that the photo or its twin is not found. Stop, the app closing, and leaving, deleting or being removed from the album end the wait. Never call it while holding an album's locks. */
  async function settleAlbums(options: CopyRequest): Promise<void> {
    const { toFolderId, cancelSwitch } = options;
    while (!closed && !cancelSwitch.isCancelled()) {
      if (isWaitingToSettle(options)) {
        await sleep(100);
        continue;
      }
      if (findAddRefusal(runtimeFor(toFolderId))) return;
      await Promise.race([finishMove(toFolderId), cancelSwitch.whenCancelled]);
      // Following a move ends with a catch-up.
      if (!isWaitingToSettle(options)) return;
    }
  }

  async function copyOwnPhotoTo(
    id: string,
    options: CopyRequest,
  ): Promise<EitherResult<CopiedPhoto>> {
    const { fromFolderId, toFolderId, cancelSwitch } = options;
    const inTurn = <T>(run: () => Promise<T>) =>
      inTurnUntilCancelled(run, { folderId: toFolderId, cancelSwitch });
    for (let timesGivenWay = 0; !closed; timesGivenWay += 1) {
      await settleAlbums(options);
      if (closed) break;
      if (cancelSwitch.isCancelled()) return stoppedCopy(refuse("cancelled"), options);
      const unlisted = [fromFolderId, toFolderId].find(lacksEnrolment);
      if (unlisted) return moveOwedRefusal(unlisted);
      const to = runtimeFor(toFolderId);
      const refusedEarly = findAddRefusal(to);
      if (refusedEarly) return refusedEarly;
      if (to && isBeingMoved(to.record)) return moveOwedRefusal(toFolderId);
      const turn = { ...options, keepsTurn: timesGivenWay >= MAX_TIMES_GIVEN_WAY };
      const ended = await takeTurn({ cancelSwitch, inTurn }, () => copyInTurn(id, turn));
      if (ended && "kind" in ended) return stoppedCopy(ended, options);
      if (ended) return ended;
    }
    return err(ErrorCode.PLUGIN_ERROR, "Could not copy the photo: the app is closing");
  }

  /** Undefined unless a failed clean-up locked the store and it still takes no writes. */
  async function findLockRefusal(): Promise<EitherResult<never> | undefined> {
    if (!(await deps.drives.isLocked())) return undefined;
    return err(PhotoError.STORE_LOCKED, "Close Justus and open it again to add or clear photos");
  }

  function refuseUnknownKind(record: FolderRecord): EitherResult<never> | undefined {
    if (record.kind === "newer")
      return err(PhotoError.UPDATE_REQUIRED, "This album needs a newer version of Justus");
    if (record.kind === "unread")
      return err(ErrorCode.PLUGIN_ERROR, "The album has not fully arrived yet");
    return undefined;
  }

  /** A smaller copy never goes into an Originals album, and an original with its place and camera data never into another one. */
  function refuseSmallerCopy(rt: FolderRuntime, filePath: string): EitherResult<never> | undefined {
    const { kind } = rt.record;
    const refused = refuseUnknownKind(rt.record);
    if (refused) return refused;
    if (kind === "originals")
      return err(PhotoError.UNSUPPORTED_FORMAT, "This album takes original photos only");
    if (isStagedOriginal(path.resolve(filePath), { stagingFolder }))
      return err(PhotoError.FORBIDDEN, "An original goes into an Originals album only");
    return undefined;
  }

  /** Where the phone's own picker and the upload route put a file for an Originals album. */
  const stagingFolder = originalsFolder(path, deps.cacheDir);
  const originals = createOriginals({
    fs,
    stagingFolder,
    sharedInFolder: path.resolve(path.join(deps.cacheDir, SHARED_IN_DIR)),
    clearedFile: path.join(deps.storageDir, "cleared.json"),
    createHash: () => crypto.createHash("sha-256"),
    freeBytes: () => freeBytesIn(fs, deps.storageDir) ?? Infinity,
    newId: () => newId(deps.crypto),
    nextAddedAt,
    listedIn: originalsIn,
    connectedHolder({ folderId, id }) {
      const rt = runtimes.get(folderId);
      return rt ? connectedHolderOf(rt, id) : "no";
    },
    onHoldersChanged(listener) {
      holdersListeners.add(listener);
      return () => void holdersListeners.delete(listener);
    },
    async noteHeld({ folderId, id }) {
      const rt = runtimes.get(folderId);
      if (rt) await noteHeld(rt, id);
    },
    async deleteOwn({ folderId, id }) {
      const [failed] = (await removeOwnPhoto(folderId, id)) ?? [];
      if (failed) throw failed;
    },
    tell(folderId, original) {
      if (!closed) deps.onChanged({ cause: "original", folderId, original });
    },
    log,
  });

  function originalOf(
    rt: FolderRuntime,
    photo: { id: string; ext: string; original?: OriginalFacts },
    drive: Drive,
  ): OriginalRef | undefined {
    const { id, ext, original: facts } = photo;
    if (!facts) return undefined;
    return { folderId: rt.record.id, id, drive, path: `${DRIVE_PATH_PHOTOS}/${id}${ext}`, facts };
  }

  /** Whether this person, not this phone's own, is in the album now and not blocked. What they said they have outlives that. */
  function isOtherInAlbum(rt: FolderRuntime, key: string): boolean {
    const isListed =
      key === adminKeyOf(rt) || rt.viewers[key] !== undefined || rt.memberDrives.has(key);
    const isOut = rt.keptAt.has(key) && rt.viewers[key] === undefined;
    return isListed && !isOut && key !== selfKeyOf(rt) && !isBlockedIn(rt, { key });
  }

  /** What the phones connected now say about having the photo. */
  function connectedHolderOf(rt: FolderRuntime, id: string): ConnectedHolder {
    const connected = [...rt.held].filter(
      ([key]) => isOtherInAlbum(rt, key) && memberPresence(presence, key).connected,
    );
    if (connected.some(([, report]) => report.kind === "reports" && report.ids.has(id))) {
      return "yes";
    }
    return connected.some(([, report]) => report.kind === "silent") ? "maybe" : "no";
  }

  interface OriginalStateOptions {
    rt: FolderRuntime;
    /** Unset until this phone's own notes were read: then nothing is said about who has it. */
    holders: PhotoHolders | undefined;
  }

  async function originalStateOf(
    original: OriginalRef,
    options: OriginalStateOptions,
  ): Promise<OriginalState | undefined> {
    const { rt, holders } = options;
    const canBeOpened = originals.opener.isShowable(original);
    const isUnshowable = canBeOpened && formats.cannotShow(original);
    if (holding.isCleared(refOf(original))) {
      if (isUnshowable) return "cannotShow";
      // While it is asked whether another phone has it, it is still here.
      const { drive, facts } = original;
      const whole = await drive.wholeHere(original.path, { bytes: facts.bytes });
      return whole === "notHere" ? "cleared" : undefined;
    }
    const isOwn = original.drive === rt.selfDrive;
    const isHere =
      holders === undefined || holders.here || (isOwn && (await original.drive.has(original.path)));
    if (isHere && isUnshowable) return "cannotShow";
    return originals.stateOf(original, { isHere });
  }

  /** An original that was refused or cleared is not fetched again. */
  function isUnwantedOriginal(
    rt: FolderRuntime,
    file: Pick<FileToKeep, "id" | "driveKey">,
  ): boolean {
    const original = rt.originals?.get(`${file.driveKey}:${file.id}`);
    if (original === undefined) return false;
    return originals.opener.isRefused(original) || holding.isCleared(refOf(original));
  }

  const saidYes = createSaidYes({
    fs,
    file: path.join(deps.storageDir, "said-yes.json"),
    clock: createRealClock(),
    log,
  });
  const holding = createHolding({
    cleared: originals.cleared,
    saidYes,
    album(folderId) {
      const rt = runtimes.get(folderId);
      return rt && holdingAlbumOf(rt);
    },
    albums: () => [...runtimes.values()].flatMap((rt) => holdingAlbumOf(rt) ?? []),
    listedIn: originalsIn,
    isGood: originals.isGood,
    discoveryKeyOf,
    newAskId: () => deps.crypto.randomBytes(16).toString("hex"),
    send: (conn, message) => network.sendAnswer(conn, message),
    giveSpaceBack: () => deps.drives.giveSpaceBack(),
    onProgress(progress) {
      if (!closed) deps.onClearing?.(progress);
    },
    onChanged(folderId) {
      if (!closed) deps.onChanged({ cause: "holders", folderId });
    },
    log,
  });

  /** An album of originals this phone is in, as holding and clearing them sees it. */
  function holdingAlbumOf(rt: FolderRuntime): HoldingAlbum | undefined {
    const { id, kind, shareKey } = rt.record;
    const isOpen = () =>
      !closed && runtimes.get(id) === rt && !rt.locked && isStaying(rt) && !freezesAlbum(rt.record);
    if (kind !== "originals" || !isOpen()) return undefined;
    function checkOpen(): void {
      if (!isOpen()) throw new Error("the album is not open");
    }
    return {
      folderId: id,
      album: deps.drives.discoveryKeyOf(shareKey),
      selfKey: selfKeyOf(rt),
      notes: () => ownNotes(rt),
      async readNotes() {
        await startHolding(rt);
        if (ownNotes(rt)) return;
        // A read that failed is kept for the run; somebody who tries again gets another.
        rt.holding = undefined;
        await startHolding(rt);
      },
      async writeNote(photoId, options) {
        checkOpen();
        await writeOwnNote(rt, { id: photoId, ...options });
      },
      async withdrawNote(photoId) {
        checkOpen();
        await withdrawOwnNote(rt, { id: photoId });
      },
      stopServing(photo) {
        const ext = photo.path.slice(`${DRIVE_PATH_PHOTOS}/${photo.id}`.length);
        const route = `/photos/${id}/${spoolNameFor(photo.drive.key, photo.id, ext)}`;
        stopServing(route);
        rt.mounted.delete(route);
      },
      isOnEarlierDrive: ({ drive }) =>
        rt.record.earlier?.some(({ key }) => key === drive.key) === true,
      phones: () => (isOpen() ? askablePhones(rt) : []),
      provePhones,
      marks: () => marksIn(rt),
      lacksPhotos: (listed) => lacksPhotos(rt, listed),
    };
  }

  /** As `HoldingAlbum.lacksPhotos`. A note can outlive its photo, so one alone does not say that a drive is missing. */
  async function lacksPhotos(rt: FolderRuntime, listed: ReadonlySet<string>): Promise<boolean> {
    const noted = [...(ownNotes(rt) ?? [])];
    if (noted.every((id) => listed.has(id) || rt.unheld.has(id))) return false;
    const members = await readText(rt.folderDrive, DRIVE_PATH_MEMBERS, { timeout: 2_000 });
    if (members === null) return true;
    const people = listedDrives(rt, parseRegistry(members)).map(({ key }) => key);
    const openable = people.filter((key) => holdsDriveKey(rt.record, key));
    const drives = new Set([rt.folderDrive.key, ...openable, ...rt.memberDrives.keys()]);
    return [...drives].some(
      (key) => key !== selfKeyOf(rt) && !isBlockedIn(rt, { key }) && !rt.lastEntries.has(key),
    );
  }

  /** The connected phones of people who are in the album and whose identity is proven. */
  function askablePhones(rt: FolderRuntime): { conn: number; identity: string }[] {
    const { serving: people } = servingAlbumOf(rt.record, servingOptionsOf(rt));
    return [...conns].flatMap(([conn, { identityKey: identity, verifiedAs, refused }]) => {
      const isProven = identity !== undefined && verifiedAs === identity && !refused;
      if (!isProven) return [];
      if (identity === ownDrive.key || isDeviceBlocked(identity)) return [];
      return decideServing(identity, people).isServed ? [{ conn, identity }] : [];
    });
  }

  /** An ask waits this long at most for connected phones to prove whose they are. */
  const PROVE_MS = 3_000;
  async function provePhones(): Promise<void> {
    const unproven = [...conns].filter(
      ([, { identityKey, verifiedAs, refused }]) => identityKey !== verifiedAs && !refused,
    );
    await Promise.all(
      unproven.map(([conn]) =>
        withTimeout(verifiedIdentity(conn), PROVE_MS).catch(answerErr("holding.prove")),
      ),
    );
  }

  /** Who else has each original that is on this phone. */
  async function marksIn(rt: FolderRuntime): Promise<ReadonlyMap<string, HolderMark>> {
    const now = Date.now();
    const holdersOfPhoto = holdersIn(rt, { people: await albumPeople(rt), now });
    const marks = new Map<string, HolderMark>();
    for (const { id, drive } of await originalsIn(rt.record.id)) {
      const photo = { id, driveKey: drive.key, memberName: "", isOriginal: true as const };
      const holders = holdersOfPhoto(photo);
      if (holders?.here) marks.set(id, markOf(holders, { now }));
    }
    return marks;
  }

  function storedAlbumOf(rt: FolderRuntime): StoredAlbum {
    const { id, name, kind } = rt.record;
    const drives = new Map(
      [rt.folderDrive, rt.selfDrive, ...rt.memberDrives.values()].map((drive) => [
        drive.key,
        drive,
      ]),
    );
    return {
      folderId: id,
      name,
      kind: kind === "originals" ? kind : "copies",
      isArchived: lifecycles.get(id)?.state.name === "archived",
      async *files() {
        yield* filesHere({
          drives: drives.values(),
          marks: () => (kind === "originals" ? marksIn(rt) : Promise.resolve(undefined)),
        });
        for await (const drive of closedDrivesOf(rt, { open: drives })) {
          yield* filesHere({ drives: [drive], marks: () => Promise.resolve(undefined) });
        }
      },
    };
  }

  /** What people who were removed or left had added stays on this phone, in drives the album no longer opens. */
  async function* closedDrivesOf(
    rt: FolderRuntime,
    options: { open: ReadonlyMap<string, Drive> },
  ): AsyncIterable<Drive> {
    const stored = await drivesOnDisk(rt).catch((thrown: unknown) => {
      log("error", { where: "storage.drivesOnDisk", err: errText(thrown) });
      return new Map<string, Uint8Array>();
    });
    for (const [key, albumKey] of stored) {
      if (options.open.has(key)) continue;
      const [failed, drive] = await deps.drives.open(key, { timeoutMs: 2_000, albumKey });
      if (failed) continue;
      try {
        yield drive;
      } finally {
        await deps.drives.release(drive).catch(answerErr("storage.release"));
      }
    }
  }

  function bytesOnPhone(): number {
    const folder = path.resolve(deps.storageDir);
    const cache = path.resolve(deps.cacheDir);
    const isCacheInside = cache.startsWith(`${folder}/`);
    return sizeOfFolder(fs, { folder }) + (isCacheInside ? 0 : sizeOfFolder(fs, { folder: cache }));
  }

  interface ListShownOptions {
    sources: GallerySource[];
  }

  /** What these drives of an Originals album show. */
  async function listShown(rt: FolderRuntime, options: ListShownOptions): Promise<DerivedPhoto[]> {
    const gallery = await listGallery(options.sources, {
      removedFrom: rt.folderDrive,
      memberName: (key) => nameOf(rt, key) ?? UNKNOWN_DEVICE,
      log,
      lastEntries: rt.lastEntries,
      lastPart: (rt.lastPart ??= new Map()),
    });
    return showPhotos(gallery.photos, { kind: "originals" });
  }

  async function originalsIn(folderId: string): Promise<AlbumOriginal[]> {
    const rt = runtimes.get(folderId);
    if (!rt) return [];
    const { role } = rt.record;
    const { folderDrive, selfDrive, memberDrives } = rt;
    const sources = galleryDrives({ role, folderDrive, selfDrive, memberDrives });
    const shown = await listShown(rt, { sources });
    const driveByKey = new Map(sources.map((source) => [source.key, source.drive]));
    const selfKey = selfKeyOf(rt);
    return shown.flatMap((photo) => {
      const { driveKey, sha256, takenAt, addedAt } = photo;
      const isMine = driveKey === selfKey;
      const drive = driveByKey.get(driveKey);
      const original = drive && originalOf(rt, photo, drive);
      if (!original || (!isMine && isBlockedIn(rt, { key: driveKey }))) return [];
      return [{ ...original, sha256, takenAt, addedAt, isMine }];
    });
  }

  /** The drives whose photos may leave the album. Who was removed keeps the own ones only. */
  function drivesToShare(rt: FolderRuntime): GallerySource[] {
    const { folderDrive, selfDrive, memberDrives, record } = rt;
    if (record.notice?.kind === "removed") return [{ key: selfKeyOf(rt), drive: selfDrive }];
    return galleryDrives({ role: record.role, folderDrive, selfDrive, memberDrives });
  }

  const shareListing = createShareListing<DerivedPhoto[]>({
    async list(folderId) {
      const rt = runtimes.get(folderId);
      return rt ? listShown(rt, { sources: drivesToShare(rt) }) : [];
    },
    now: Date.now,
  });

  /** The Admin deleted it, as far as this phone knows. It asks nobody, as this is read for every photo of a share. */
  async function isDeletedByAdmin(rt: FolderRuntime, photo: DerivedPhoto): Promise<boolean> {
    const { driveKey, id } = photo;
    const read = { timeoutMs: SCAN_TIMEOUT_MS, wait: false } as const;
    const text = await rt.folderDrive
      .readSmall(DRIVE_PATH_REMOVED, MAX_REMOVED_BYTES, read)
      .catch(() => undefined);
    const removed = parseRemoved(text ?? lastRemoved.get(rt.folderDrive.key) ?? null);
    return removed[`${driveKey}:${id}`] !== undefined;
  }

  interface CopyOutOfOptions {
    id: string;
    share: CopyOutShare;
    run: ShareRun;
  }

  /** Everybody in an Originals album may send its photos on. Of all else only the own ones are found. */
  async function copyOutOf(
    rt: FolderRuntime,
    options: CopyOutOfOptions,
  ): Promise<PhotoCopiedOut | OriginalOut> {
    const { id, share, run } = options;
    const { batch, folderId, memberKey = selfKeyOf(rt) } = share;
    const isMine = memberKey === selfKeyOf(rt);
    const isOriginals = rt.record.kind === "originals";
    const target = {
      batch,
      dir: sharedOutDir,
      hasRoom: (bytes: number) =>
        (freeBytesIn(fs, deps.cacheDir) ?? Infinity) >= bytes + SPARE_BYTES,
      writeFile: run.writeFile,
      fs,
      path,
    };
    if (!isOriginals) {
      return isMine
        ? copyOwnPhotoOut({ ...target, from: rt.selfDrive, id })
        : { kind: "not-found" };
    }
    let folder: string;
    // Before the first wait, as in `copyOwnPhotoOut`.
    try {
      folder = openShareFolder(target);
    } catch (thrown: unknown) {
      return refusedCopy(thrown);
    }
    const shown = await shareListing.of(batch, { folderId });
    const photo = shown.find((each) => each.id === id && each.driveKey === memberKey);
    // The list can be of minutes ago. What its adder deleted since is missing when it is read.
    if (!photo || (await isDeletedByAdmin(rt, photo))) return { kind: "not-found" };
    const drive = drivesToShare(rt).find(({ key }) => key === memberKey)?.drive;
    const isShutOut = rt.locked || (!isMine && isBlockedIn(rt, { key: memberKey }));
    if (!drive || isShutOut) return { kind: "not-found" };
    if (run.isCancelled()) return { kind: "failed", reason: "cancelled" };
    const { ext, size, hasThumb: thumb, takenAt, addedAt } = photo;
    if (photo.video !== undefined) {
      if (!isMine) return { kind: "not-found" };
      const entry = {
        path: `${DRIVE_PATH_PHOTOS}/${id}${ext}`,
        size,
        metadata: { thumb, takenAt, addedAt },
      };
      return copyEntryOut(entry, { ...target, folder, from: drive });
    }
    const original = originalOf(rt, photo, drive);
    if (!original) return { kind: "not-found" };
    return copyOriginalOut(
      { ...original, takenAt, addedAt, isMine },
      {
        ...target,
        folder,
        isCancelled: run.isCancelled,
        takeOffList: () => holding.takeOffList(refOf(original)),
        onFetched: () => void noteHeld(rt, id).catch(answerErr("share.noteHeld")),
        digest: (text) => crypto.createHash("sha-256").update(text).digest("hex"),
      },
    );
  }

  /** Adds a staged file as it is. A refused file stays staged, so Retry can use it. */
  async function addOriginalTo(args: AddOriginalArgs): Promise<EitherResult<AddedOriginal>> {
    const { folderId } = args;
    const before = runtimes.get(folderId);
    const refusedEarly = findAddRefusal(before ?? null);
    if (refusedEarly) return refusedEarly;
    await finishMove(folderId);
    return onePhotoChange(folderId, async (): Promise<EitherResult<AddedOriginal>> => {
      // Read again: the album may have been handed over or left while this add waited.
      const rt = runtimes.get(folderId);
      const refused = findAddRefusal(rt ?? null);
      if (refused || !rt) return refused ?? lockedRefusal();
      if (isBeingMoved(rt.record)) return moveOwedRefusal(folderId);
      await readKindToAdd(rt);
      const refusedKind = refuseUnknownKind(rt.record);
      if (refusedKind) return refusedKind;
      if (rt.record.kind !== "originals")
        return err(PhotoError.FORBIDDEN, "This album takes smaller copies only");
      const refusedLocked = await findLockRefusal();
      if (refusedLocked) return refusedLocked;
      await startHolding(rt);
      const { path: picked, thumb } = args;
      const added = await originals.add(
        { ...args, path: path.resolve(picked), ...(thumb ? { thumb: path.resolve(thumb) } : {}) },
        { drive: rt.selfDrive },
      );
      if (added.kind === "refused") return refusedOriginal(added.why);
      if (added.kind === "added") {
        await noteHeld(rt, added.id);
        deps.onChanged({ cause: "add", folderId, memberKey: selfKeyOf(rt) });
      }
      const { id, driveKey } =
        added.kind === "added" ? { id: added.id, driveKey: selfKeyOf(rt) } : added.ref;
      const photos = await listPhotosIn(rt);
      const photo = photos.find((each) => each.id === id && each.member.key === driveKey);
      if (!photo) return err(PhotoError.NOT_FOUND, `No photo ${id}`);
      takePickedOffLeftOut(rt, photo);
      return ok({ photo, ...(added.kind === "alreadyHere" ? { wasHere: true as const } : {}) });
    });
  }

  async function addFromPath(
    filePath: string,
    originalName?: string,
    folderId?: string,
    opts: AddOptions = {},
  ): Promise<EitherResult<Photo>> {
    const rt = runtimeFor(folderId);
    if (!rt) return err(PhotoError.NO_ACTIVE_FOLDER, "No album is active");
    if (rt.record.role === "reader") {
      return err(PhotoError.NOT_A_MEMBER, "Readers cannot add photos");
    }
    if (rt.locked)
      return err(
        PhotoError.INVALID_KEY,
        "This album is locked: its key is missing, so photos cannot be added",
      );
    if (isHandedOn(rt.record))
      return err(PhotoError.HANDOVER_REFUSED, "The album has been handed over");
    await readKindToAdd(rt);
    const refusedCopy = (await findLockRefusal()) ?? refuseSmallerCopy(rt, filePath);
    if (refusedCopy) return refusedCopy;
    const [displayErr, display] = readImport(filePath);
    if (displayErr) return [displayErr, null];
    // With a thumbnail, `filePath` is a display copy the adding device made
    // (2560 px JPEG) and the original stays on that device. Without
    // one, the file is shared as it is (older hosts, tests).
    let thumb: import("bare-buffer").Buffer | null = null;
    let source = display.bytes;
    if (opts.thumb) {
      const [thumbErr, t] = readImport(opts.thumb);
      if (thumbErr) return [thumbErr, null];
      const displayExt = extOf(display.resolved);
      const thumbExt = extOf(t.resolved);
      if (displayExt !== RENDITION_EXT || thumbExt !== RENDITION_EXT) {
        return err(
          PhotoError.UNSUPPORTED_FORMAT,
          `Not a shareable copy: ${displayExt} / ${thumbExt}`,
        );
      }
      thumb = t.bytes;
      if (opts.original) {
        const [originalErr, original] = readImport(opts.original);
        if (originalErr) return [originalErr, null];
        source = original.bytes;
      }
    }
    // The original filename travels in via `originalName` (e.g. the real name
    // of an in-band `addBytes` upload, which is otherwise lost because the bytes
    // are staged to a transient `upload-<id>` file — issue #82). Fall back to
    // the staged file's basename only when no name was supplied (the
    // host-picked `add(path)` flow, where basename is the real name).
    // The name stays the one the user knows (IMG_1234.HEIC) even when the
    // shared copy is a JPEG: `mime` says what the bytes are.
    const name =
      originalName && originalName.trim() ? originalName.trim() : path.basename(display.resolved);
    const ext = thumb ? extOf(display.resolved) : extOf(name);
    const mime = guessMime(ext);
    // Content dedupe (#20): the same bytes must not create a second entry. The
    // hash is of the original, so re-picking a photo dedupes even though its
    // shared copy is re-encoded. A Web layer that encoded the copies itself
    // sends the original's hash along. bare-crypto's HashAlgorithm spells it
    // "sha-256" at the type level.
    const sha256 = isSha256Hex(opts.sha256)
      ? opts.sha256
      : crypto.createHash("sha-256").update(source).digest("hex");
    // Reachability-independent content dedupe (issue #43): consult the
    // in-session content index instead of re-scanning every drive (which silently
    // skips unreachable peers and would let a re-add of our own bytes slip
    // through). Only a copy this device already holds short-circuits the add — a
    // matching sha256 on *another* member's drive must NOT be adopted (issue
    // #49): that would leave the "added" photo unowned and unremovable for us, so
    // we fall through and write a local copy below.
    const albumId = rt.record.id;
    await finishMove(albumId);
    if (isBeingMoved(rt.record)) return moveOwedRefusal(rt.record.id);
    return onePhotoChange(albumId, async (): Promise<EitherResult<Photo>> => {
      // Read again: the album may have moved, been handed over or been left while this add waited.
      const rt = runtimeFor(albumId);
      if (!rt) return err(PhotoError.NO_ACTIVE_FOLDER, "The album is no longer on this phone");
      if (isHandedOn(rt.record))
        return err(PhotoError.HANDOVER_REFUSED, "The album has been handed over");
      // Rights can change while this add waits for the lock: refuse before anything is written.
      if (lacksAddRight(rt)) return err(PhotoError.NOT_A_MEMBER, "Readers cannot add photos");
      if (isBeingMoved(rt.record)) return moveOwedRefusal(rt.record.id);
      const selfKey = selfKeyOf(rt);
      // A creator writes to the folder's own drive; a member writes to its drive
      // for this album only (#195), never one another album also reads.
      const targetDrive = rt.selfDrive;
      const ownIdx = contentIndex
        .get(sha256)
        ?.find((e) => e.driveKey === selfKey && e.folderId === rt.record.id);
      if (ownIdx) {
        // Serve the same route the original add did, so the re-add's URL matches
        // what `listPhotosIn` derives (issues #81/#83/#87).
        return ok({
          id: ownIdx.id,
          ...(await servePhoto(rt, targetDrive, selfKey, {
            id: ownIdx.id,
            ext: ownIdx.ext,
            mime: ownIdx.mime,
            ...(ownIdx.hasThumb ? { hasThumb: true as const } : {}),
          })),
          name: ownIdx.name,
          mime: ownIdx.mime,
          size: ownIdx.size,
          addedAt: ownIdx.addedAt,
          member: { key: ownIdx.driveKey, name: state.name },
          ...(ownIdx.sha256 ? { sha256: ownIdx.sha256 } : {}),
          folderId: rt.record.id,
          mine: true,
        });
      }
      const id = newId(deps.crypto);
      // Re-encoding drops EXIF, so the date comes from the original: as the host
      // read it (it can parse HEIC), else from the bytes we hold.
      const takenAt =
        typeof opts.takenAt === "string" && TAKEN_AT_RE.test(opts.takenAt)
          ? opts.takenAt
          : readTakenAt(source);
      const addedAt = nextAddedAt();
      const [writeErr, added] = await addPhoto(targetDrive, {
        id,
        addedAt,
        ext,
        bytes: display.bytes,
        ...(thumb ? { thumb } : {}),
        name,
        mime,
        sha256,
        ...(takenAt ? { takenAt } : {}),
      });
      if (writeErr)
        return err(ErrorCode.PLUGIN_ERROR, `Failed to store photo: ${writeErr.message}`);
      // Record the new content in the index so a later re-add dedupes even if this
      // drive is momentarily unreachable at that moment (issue #43).
      indexPhoto({
        id,
        driveKey: selfKey,
        folderId: rt.record.id,
        name,
        mime,
        size: display.size,
        addedAt: added.addedAt,
        sha256,
        ext,
        ...(thumb ? { hasThumb: true as const } : {}),
      });
      deps.onChanged({ cause: "add", folderId: rt.record.id, memberKey: selfKey });
      return ok({
        id,
        ...(await servePhoto(rt, targetDrive, selfKey, {
          id,
          ext,
          mime,
          ...(thumb ? { hasThumb: true as const } : {}),
        })),
        name,
        mime,
        size: display.size,
        addedAt: added.addedAt,
        ...(takenAt ? { takenAt } : {}),
        member: { key: selfKey, name: state.name },
        folderId: rt.record.id,
        mine: true,
      });
    });
  }

  /** Deletes one of this phone's own photos; undefined when `id` is not one. Runs inside `onePhotoChange`. */
  async function removeOwnPhoto(
    albumId: string,
    id: string,
  ): Promise<EitherResult<{ id: string }> | undefined> {
    const rt = runtimeFor(albumId);
    if (!rt) return undefined;
    const role = rt.record.role;
    const selfKey = selfKeyOf(rt);
    const selfDrive = rt.selfDrive;
    // Own photo → delete from own drive.
    for (const base of await drivePhotoKeys(selfDrive)) {
      if (base.startsWith(`${id}.`) || base === id) {
        // A clear that overlaps a read can leave the read waiting: a playing video ends first.
        unservePhoto(rt, selfKey, id, base.slice(id.length));
        // Clear first: the bytes leave this phone too, not only the entry.
        await selfDrive.clear(`${DRIVE_PATH_PHOTOS}/${base}`);
        await selfDrive.clear(`${DRIVE_PATH_THUMBS}/${id}${RENDITION_EXT}`).catch(() => {});
        await selfDrive.del(`${DRIVE_PATH_PHOTOS}/${base}`);
        await selfDrive.del(`${DRIVE_PATH_THUMBS}/${id}${RENDITION_EXT}`);
        forgetPhoto(rt, selfKey, id, base.slice(id.length));
        pruneIndex(id, selfKey);
        if (rt.record.kind === "originals") {
          await forgetHeld(rt, [id]);
          holding.takeOffList({ folderId: albumId, driveKey: selfKey, id });
        }
        if (role !== "creator") {
          // A Collaborator's own delete is recorded on his drive, so other phones can tell it from a photo that left with him.
          const [e] = await markDeleted(selfDrive, id);
          if (e) log("error", { where: "remove.ownDelete", err: e.message });
          else {
            const mine = ownDeletesOf(rt);
            mine.set(selfKey, new Set([...(mine.get(selfKey) ?? []), id]));
          }
        }
        if (role === "creator") {
          // The Admin's own delete is listed too, so other phones can tell it from a photo that left with its adder.
          rt.deletedHere.add(`${selfKey}:${id}`);
          try {
            await listDeleted(rt.folderDrive, { ids: [`${selfKey}:${id}`] });
          } catch (e) {
            log("error", { where: "remove.tombstone", err: errText(e) });
          }
        }
        deps.onChanged({ cause: "remove", folderId: rt.record.id, memberKey: selfKey });
        return ok({ id });
      }
    }
    return undefined;
  }

  /** Admin: hides another person's photo for everyone, by listing it in `/removed.json`. */
  async function removeMemberPhoto(
    albumId: string,
    id: string,
  ): Promise<EitherResult<{ id: string }>> {
    const notFound = err(PhotoError.NOT_FOUND, `No photo ${id}`);
    const rt = runtimeFor(albumId);
    if (!rt || rt.record.role !== "creator") return notFound;
    if (rt.locked) return lockedRefusal();
    if (mayAdminNotDelete(rt.record)) return deletesTooSoon();
    // Listed before the lock is taken: another phone's drive may have to be waited for.
    const found = await copiesOf(id, { drives: rt.memberDrives, lastEntries: rt.lastEntries });
    if (found.length === 0) return notFound;
    return onePhotoChange(albumId, async () => {
      // The album may have moved since: it then lists the copy of an earlier Admin's drive.
      const ids = found.map(({ key }) => `${copiedDrives.get(key) ?? key}:${id}`);
      for (const listed of ids) rt.deletedHere.add(listed);
      try {
        await listDeleted(rt.folderDrive, { ids });
      } catch (thrown: unknown) {
        for (const listed of ids) rt.deletedHere.delete(listed);
        throw thrown;
      }
      for (const { key, ext } of found) {
        forgetPhoto(rt, key, id, ext);
        pruneIndex(id, key);
      }
      deps.onChanged({ cause: "remove", folderId: albumId });
      return ok({ id });
    });
  }

  /** The helper as a person in this album: saved, so it is there while the helper is off. */
  function helperSummaryOf(rt: FolderRuntime): AlbumHelper | undefined {
    const helping = named.summaryOf(rt.record.id);
    if (helping === undefined) return undefined;
    const holders = Object.entries(rt.record.holders ?? {});
    const key = holders.find(([, identity]) => identity === helping.identity)?.[0];
    // A computer of this person has no drive in the album.
    const name =
      key === undefined ? nameOnList(ownPerson(), { identity: helping.identity }) : nameOf(rt, key);
    const reach =
      key === undefined
        ? { connected: connectedIdentities().has(helping.identity) }
        : memberPresence(presence, key);
    return {
      ...reach,
      ...helping,
      ...(key === undefined ? {} : { key }),
      ...(name === undefined ? {} : { name }),
    };
  }

  function toSummary(rt: FolderRuntime): FolderSummary {
    const movingIdentities = new Map(
      Object.entries(rt.record.moving ?? {}).map(([identity, moved]) => [moved.key, identity]),
    );
    const summary = albumSummary(rt, {
      ownIdentity: ownDrive.key,
      onePerPerson(keys) {
        const entries = keys.map((key) => {
          return { key, self: key === selfKeyOf(rt), admin: key === adminKeyOf(rt) };
        });
        return peopleOnce(rt, entries).map(({ key }) => key);
      },
      identityOf(key) {
        const identity = presence.identities.get(key) ?? movingIdentities.get(key);
        return identity && personOnLists(identity);
      },
    });
    const helping = helperSummaryOf(rt);
    if (helping !== undefined) summary.helper = helping;
    if (isNoHelperNews(rt)) summary.hasNoHelper = true;
    const { endsAt } = rt.record;
    const isKept = isKeptForPerson(rt.record) || mayOnlyLook(rt.record) || endsAt !== undefined;
    if (isKept) summary.keptForPerson = endsAt === undefined ? {} : { endsAt };
    // The person's phone let it go. When it leaves this computer says it all; nobody removed anybody.
    if (endsAt !== undefined) delete summary.notice;
    const { keepAll, kind } = rt.record;
    if (kind && kind !== "copies") summary.kind = kind;
    const leftOut = (rt.record.photosLeftOut ?? []).filter(({ isDismissed }) => !isDismissed);
    const isToldNow = rt.record.role === "member" && !returnRuns.isReturning(rt);
    if (isToldNow && leftOut.length > 0) {
      summary.photosLeftOut = leftOut.map(({ name }) => name);
    }
    if (!keepAll) return summary;
    const paused = rt.keepAllPaused;
    return { ...summary, keepAll: { ...keepAll, ...(paused ? { paused } : {}) } };
  }

  /** Drive keys of the Admins before the current one, oldest first. */
  function pastAdminKeys(record: FolderRecord): string[] {
    return record.adminChain?.slice(0, -1) ?? record.earlierAdmins ?? [];
  }

  /** The name of the Admin before this album's current one, when it was handed on and her entry is still listed. */
  function handedByName(rt: FolderRuntime): string | undefined {
    const { adminWords = [], earlier } = rt.record;
    const previous = pastAdminKeys(rt.record).findLast((drive, index, chain) => {
      // A new phone in the Admin's place is no other Admin.
      const next = chain[index + 1] ?? adminKeyOf(rt);
      return !adminWords.some(({ said }) => said.from === drive && said.drive === next);
    });
    if (previous === undefined) return undefined;
    return earlier?.find((e) => e.key === previous)?.name;
  }

  type AlbumPerson = {
    key: string;
    name: string;
    admin: boolean;
    self: boolean;
    viewer: boolean;
    color?: number;
    /** The name the album's list has: the one they joined with. Unset for this phone and the Admin. */
    joinedAs?: string;
  };

  /** The people an invite to `recipient` names, from the album's lists on the
   * Admin's drive (`rt.viewers` can lag behind them). */
  async function othersFor(rt: FolderRuntime, recipient: string): Promise<OfferOthers | undefined> {
    const registry = await readRegistryIn(rt.folderDrive);
    const viewers = await readViewers(rt.folderDrive, { log });
    const listed = [...Object.values(registry.members), ...Object.values(viewers.viewers)];
    return offerOthers(peopleOnce(rt, listed), {
      adminKey: adminKeyOf(rt),
      recipient,
      identityOf: (key) => presence.identities.get(key),
    });
  }

  interface AlbumPeopleOptions {
    /** The album's list of members, when it is read already. */
    registry: RegistryFile;
    /** Longest the read of the Admin's name may take. */
    timeoutMs: number;
  }

  /** What the person calls this computer, or what it calls itself. */
  function ownNameOnList(person: string): string {
    return nameOnList(person, { identity: ownDrive.key }) ?? deps.computerName ?? state.name;
  }

  interface ListedOptions {
    identity: string;
  }

  /** What the person calls this computer of theirs. */
  function nameOnList(person: string, options: ListedOptions): string | undefined {
    const listed = computersOf(devices.trusted(), { person: newPhones.phoneNow(person) });
    return listed.find(({ identity }) => identity === options.identity)?.name;
  }

  /** Everyone in the album as this phone sees it: this phone, the Admin, the
   * enrolled members, the Viewers, and (on the Admin's phone) people still moving. */
  async function albumPeople(
    rt: FolderRuntime,
    options?: AlbumPeopleOptions,
  ): Promise<AlbumPerson[]> {
    const registry = options?.registry ?? (await readRegistryIn(rt.folderDrive));
    const nameLimit = options === undefined ? undefined : { timeout: options.timeoutMs };
    const selfKey = selfKeyOf(rt);
    // Dedupe self in case the registry already lists this device (issue #89).
    const isAdmin = rt.record.role === "creator";
    const adminKey = adminKeyOf(rt);
    const person = (
      key: string,
      name: string,
      viewer: boolean,
      color: number | undefined,
    ): AlbumPerson => ({
      key,
      name: nameOf(rt, key) ?? name,
      joinedAs: name,
      admin: false,
      self: false,
      viewer,
      ...(color === undefined ? {} : { color }),
    });
    const selfEntry = registry.members[selfKey] ?? rt.viewers[selfKey];
    return [
      {
        key: selfKey,
        name:
          rt.record.ofPerson && isKeptForPerson(rt.record)
            ? ownNameOnList(rt.record.ofPerson)
            : state.name,
        admin: isAdmin,
        self: true,
        viewer: rt.record.role === "reader" && rt.viewers[selfKey] !== undefined,
        ...(isAdmin
          ? { color: ADMIN_COLOR }
          : selfEntry?.color === undefined
            ? {}
            : { color: selfEntry.color }),
      },
      // A member sees the Admin too: the registry only lists enrolled writers.
      ...(!isAdmin && selfKey !== adminKey
        ? [
            {
              ...person(
                adminKey,
                nameOf(rt, adminKey) ?? (await readDeviceName(rt.folderDrive, nameLimit)),
                false,
                ADMIN_COLOR,
              ),
              admin: true,
              joinedAs: undefined,
            },
          ]
        : []),
      ...Object.values(registry.members)
        .filter((m) => m.key !== selfKey && m.key !== adminKey)
        .map((m) => person(m.key, m.name, false, m.color)),
      ...Object.values(rt.viewers)
        .filter((v) => v.key !== selfKey && v.key !== adminKey && !registry.members[v.key])
        .sort((a, b) => a.addedAt - b.addedAt)
        .map((v) => person(v.key, v.name, true, v.color)),
      ...(isAdmin
        ? [
            ...Object.values(rt.record.moving ?? {}),
            ...Object.values(rt.record.movingUnknown ?? {}),
          ]
            .filter((m, i, all) => all.findIndex((o) => o.key === m.key) === i)
            .map((m) => person(m.key, m.name, m.role === "reader", m.color))
        : []),
    ];
  }

  /** Whose drive it is, as this phone knows it; undefined when it does not. */
  function holderOfDrive(rt: FolderRuntime, options: DriveKeyOptions): string | undefined {
    const { key } = options;
    if (key === selfKeyOf(rt)) return ownDrive.key;
    return presence.identities.get(key) ?? rt.record.holders?.[key];
  }

  function personOfDrive(rt: FolderRuntime, options: DriveKeyOptions): string | undefined {
    const holder = holderOfDrive(rt, options);
    return holder && personOnLists(holder);
  }

  function hasNewPhone(person: string): boolean {
    return newPhones.all().some(({ said }) => whoseDevice(said.old).person === person);
  }

  /** Of the album's people one entry each, also when somebody has a drive for each of their phones. */
  function peopleOnce<Entry extends { key: string; self?: boolean; admin?: boolean }>(
    rt: FolderRuntime,
    entries: readonly Entry[],
  ): Entry[] {
    if (newPhones.all().length === 0) return [...entries];
    return onePhonePerPerson(entries, {
      personOf(key) {
        // A device that only looks on is shown beside its person.
        const isLookingOn = key === selfKeyOf(rt) && rt.record.ofPerson !== undefined;
        const person = isLookingOn ? undefined : personOfDrive(rt, { key });
        return person !== undefined && hasNewPhone(person) ? person : undefined;
      },
      isOfPhoneNow(key) {
        const holder = holderOfDrive(rt, { key });
        return holder !== undefined && newPhones.phoneNow(personOnLists(holder)) === holder;
      },
      isRefused: isRefusedDrive,
    });
  }

  /** Computer: whether it is a drive of its person's lost phone, or of the new one. */
  function isOfOwnPhones(rt: FolderRuntime, key: string): boolean {
    return hasNewPhone(ownPerson()) && personOfDrive(rt, { key }) === ownPerson();
  }

  function isOwnComputer(identity: string): boolean {
    const { person, isShutOut } = whoseDevice(identity);
    const isComputer = devices.whose(identity).person !== identity && identity !== ownDrive.key;
    return isComputer && !isShutOut && person === ownPerson();
  }

  /**
   * Whether it is the drive of a phone of this person, who lost one, and a computer of theirs is on. A computer says to nobody
   * in the album what it has, and it can be the only one with those photos.
   */
  function isWithOwnComputer(rt: FolderRuntime, options: DriveKeyOptions): boolean {
    // Not only once this device follows the new phone: a computer added since waits a day for that.
    return isOfOwnPhones(rt, options.key) && [...connectedIdentities()].some(isOwnComputer);
  }

  /** Admin: the other drives the lists have of the same person, when they lost a phone. */
  function otherDrivesOf(rt: FolderRuntime, options: DriveKeyOptions): string[] {
    const person = personOfDrive(rt, options);
    if (person === undefined || !hasNewPhone(person)) return [];
    const { members = [], viewers = [] } = rt.servingLists ?? {};
    const listed = new Set([...members, ...viewers, ...Object.keys(rt.viewers)]);
    return [...listed].filter((key) => {
      return key !== options.key && personOfDrive(rt, { key }) === person;
    });
  }

  /** Admin: a new phone that says it left takes the photos of the lost one along, so that waits until the old phone had its time to say no. */
  function mayNotLeaveYet(rt: FolderRuntime, options: DriveKeyOptions): boolean {
    const holder = holderOfDrive(rt, options);
    if (holder === undefined || !newPhones.mayNotDelete(holder)) return false;
    return otherDrivesOf(rt, options).length > 0;
  }

  /** The drive a person's holding record is read from, when this phone has it open. */
  function driveOfPerson(rt: FolderRuntime, key: string): Drive | undefined {
    if (key === selfKeyOf(rt)) return undefined;
    // A Viewer's drive here is a copy frozen at Make Viewer; what they hold now is in their live drive.
    if (rt.keptAt.has(key) && rt.viewers[key] !== undefined)
      return viewerDeviceDrives.get(key)?.drive;
    const member = rt.memberDrives.get(key);
    if (member) return member;
    if (key === adminKeyOf(rt) && rt.folderDrive !== rt.selfDrive) return rt.folderDrive;
    return viewerDeviceDrives.get(key)?.drive;
  }

  function sameReport(a: HeldReport | undefined, b: HeldReport): boolean {
    if (a === undefined || a.kind !== b.kind) return false;
    if (a.kind === "silent" || b.kind === "silent") return true;
    if (a.ids.size !== b.ids.size) return false;
    for (const id of a.ids) if (!b.ids.has(id)) return false;
    if (a.previews.size !== b.previews.size) return false;
    for (const id of a.previews) if (!b.previews.has(id)) return false;
    return true;
  }

  /** Reads another phone's record. A failed read never replaces a report already known. */
  async function refreshHeld(rt: FolderRuntime, key: string, drive: Drive) {
    const read = await readHeld(drive, { timeoutMs: 1_500, log });
    const prev = rt.held.get(key);
    log("holders.read", {
      folder: short(rt.record.id),
      who: short(key),
      kind: read.kind,
      ids: read.kind === "reports" ? read.ids.size : undefined,
      previews: read.kind === "reports" ? read.previews.size : undefined,
      prev: prev?.kind ?? "none",
    });
    if (read.kind === "silent" && prev?.kind === "reports") return;
    // A previews list that failed keeps the previews already known.
    const next: HeldReport =
      read.kind === "reports" && read.previewsUnknown && prev?.kind === "reports"
        ? { kind: "reports", ids: read.ids, previews: prev.previews }
        : read;
    if (sameReport(prev, next)) return;
    rt.held.set(key, next);
    tellHoldersListeners();
    deps.onChanged({ cause: "holders", folderId: rt.record.id });
    keepSoon(rt);
    await tellDropped(rt, key, prev, next);
  }

  /** Tells the screen which phone has just taken a photo the Admin deleted out of its record. */
  async function tellDropped(
    rt: FolderRuntime,
    key: string,
    prev: HeldReport | undefined,
    next: HeldReport,
  ) {
    if (rt.record.notice !== undefined || next.kind !== "reports" || prev === undefined) return;
    const proof = await deleteProof(rt);
    const before = stillToDrop({ report: prev, ...proof });
    if (before.length === 0) return;
    const still = new Set(stillToDrop({ report: next, ...proof }));
    if (before.every((id) => still.has(id))) return;
    const person = (await albumPeople(rt)).find((p) => p.key === key && !p.self);
    if (person === undefined) return;
    deps.onChanged({
      cause: "dropped",
      folderId: rt.record.id,
      dropped: { people: [{ key, name: person.name }] },
    });
  }

  function sameFormer(a: FormerPerson[], b: FormerPerson[]): boolean {
    if (a.length !== b.length) return false;
    return a.every((p, i) => {
      const q = b[i];
      return (
        p.name === q.name &&
        p.identity === q.identity &&
        p.left === q.left &&
        p.album === q.album &&
        p.ids.size === q.ids.size &&
        [...p.ids].every((id) => q.ids.has(id))
      );
    });
  }

  /** Reads the Admin's list of people who left. A change pushes the photos' holders. */
  async function refreshFormer(rt: FolderRuntime) {
    const next = await readFormer(rt.folderDrive, log);
    if (sameFormer(rt.former, next)) return;
    rt.former = next;
    deps.onChanged({ cause: "holders", folderId: rt.record.id });
  }

  /** Admin: a person is going. Notes what they had, so their copies are still named. */
  async function formerSnapshot(
    rt: FolderRuntime,
    memberKey: string,
  ): Promise<{ name: string; ids: ReadonlySet<string> } | undefined> {
    const report = rt.held.get(memberKey);
    if (report?.kind !== "reports" || report.ids.size === 0) return undefined;
    const name = (await albumPeople(rt)).find((p) => p.key === memberKey)?.name;
    return name === undefined ? undefined : { name, ids: report.ids };
  }

  function markLeft<T extends object>(snapshot: T | undefined): (T & { left: true }) | undefined {
    return snapshot && { ...snapshot, left: true };
  }

  async function noteFormer(
    rt: FolderRuntime,
    snapshot: { name: string; ids: ReadonlySet<string>; left?: true; album?: string } | undefined,
    identity: string | undefined,
  ) {
    if (snapshot === undefined) return;
    const [noteErr] = await addFormer(
      rt.folderDrive,
      { ...snapshot, ...(identity !== undefined ? { identity } : {}) },
      log,
    );
    if (noteErr) log("error", { where: "noteFormer", err: noteErr.message });
    await refreshFormer(rt);
  }

  /** The identity behind a person's drive key: who is connected, else their drive's verified device file, else the one saved with the album. */
  async function identityOfMember(rt: FolderRuntime, key: string): Promise<string | undefined> {
    // Someone on their way to the new drives is on no list, but their entry names them.
    const onTheirWay = Object.entries(rt.record.moving ?? {}).find(
      ([, moved]) => moved.key === key,
    );
    if (onTheirWay) return onTheirWay[0];
    const gone = rt.memberDrives.get(key) ?? viewerDeviceDrives.get(key)?.drive;
    const proven = presence.identities.get(key) ?? (gone && (await identityOfDrive(gone)));
    return proven ?? rt.record.holders?.[key];
  }

  /** The identity a drive's `/device.json` proves, if any. Undefined too when the file does not arrive in 5 s: Remove, Accept and taking a person who left off the lists hold the album's lock while they ask, and the only phone with the file may be off. */
  async function identityOfDrive(drive: Drive): Promise<string | undefined> {
    const text = await readText(drive, DRIVE_PATH_DEVICE, { timeout: 5_000 });
    const device = verifiedDeviceIdentity(text ?? "", {
      driveKey: drive.key,
      verify: (p) => deps.drives.verifyIdentity(p),
    });
    return device.status === "verified" ? device.identityKey : undefined;
  }

  /** Admin: this person is back in the album, so they are no longer "former". */
  async function forgetFormer(rt: FolderRuntime, options: GoneOptions) {
    const { key, identity } = options;
    // Also a Remove still to be finished: it would take them off again.
    takeBackRemoval(rt, { key, identity });
    // The Remove silenced their key: a later ask of theirs is heard again.
    deniedRequesters.delete(key);
    if (identity === undefined) return;
    const [dropErr, dropped] = await dropFormer(rt.folderDrive, identity, log);
    if (dropErr) log("error", { where: "forgetFormer", err: dropErr.message });
    if (dropped) await refreshFormer(rt);
    await keepAccepted(rt, { key, identity });
    // Last: a phone stopped before this finishes the accept at its next start.
    tellSeated(rt, { identity, key });
  }

  interface AcceptedPerson {
    key: string;
    identity: string;
  }

  /** Saves whose drive `key` is by the proven identity of their ask, so they get the album before this phone read their drive. */
  async function keepAccepted(rt: FolderRuntime, options: AcceptedPerson): Promise<void> {
    // The lists read before the accept do not name the drive yet, and would drop its holder again.
    await refreshServing(rt);
    const { key, identity } = options;
    keepAskHolder(rt, { key, identity });
    servingMayHaveChanged(identity);
  }

  function refreshHeldOfEveryone(rt: FolderRuntime) {
    void albumPeople(rt)
      .then((people) => {
        for (const { key } of people) {
          const drive = driveOfPerson(rt, key);
          if (drive) {
            void refreshHeld(rt, key, drive).catch((e) =>
              log("error", { where: "refreshHeld", err: errText(e) }),
            );
          }
        }
      })
      .catch((e) => log("error", { where: "refreshHeldOfEveryone", err: errText(e) }));
  }

  function refreshViewerHeld(keyHex: string, drive: Drive) {
    for (const rt of runtimes.values()) {
      if (!rt.viewers[keyHex]) continue;
      void refreshHeld(rt, keyHex, drive).catch((e) =>
        log("error", { where: "refreshHeld", err: errText(e) }),
      );
    }
  }

  /** Writes this phone's marker and reads back what it already holds. Once per own drive. */
  function startHolding(rt: FolderRuntime): Promise<void> {
    const drive = rt.selfDrive;
    if (rt.holding?.key === drive.key) return rt.holding.done;
    const done = readOwnHolding(rt, drive);
    rt.holding = { key: drive.key, done };
    return done;
  }

  async function readOwnHolding(rt: FolderRuntime, drive: Drive) {
    const prev = rt.held.get(drive.key);
    rt.held.set(drive.key, { kind: "silent" });
    const [markerErr] = await ensureHoldingMarker(drive);
    if (markerErr) log("error", { where: "holding.marker", err: markerErr.message });
    const report = await readHeld(drive, { timeoutMs: 2_000, log });
    // Same fields as refreshHeld's `holders.read`, so own and other phones' reads line up in the log.
    log("holders.read", {
      folder: short(rt.record.id),
      who: short(drive.key),
      kind: report.kind,
      ids: report.kind === "reports" ? report.ids.size : undefined,
      previews: report.kind === "reports" ? report.previews.size : undefined,
      prev: prev?.kind ?? "none",
    });
    if (report.kind === "reports") rt.ownHeldRead = drive.key;
    const current = rt.held.get(drive.key);
    const ids = new Set<string>();
    const previews = new Set<string>();
    for (const r of [report, current]) {
      if (r?.kind !== "reports") continue;
      for (const id of r.ids) ids.add(id);
      for (const id of r.previews) previews.add(id);
    }
    rt.held.set(
      drive.key,
      ids.size > 0 || previews.size > 0 || report.kind === "reports"
        ? { kind: "reports", ids, previews }
        : report,
    );
    if (ids.size > 0 || previews.size > 0)
      deps.onChanged({ cause: "holders", folderId: rt.record.id });
  }

  const heldPending = new Set<string>();

  /** A full copy of the photo is now on this phone: record it. */
  async function noteHeld(rt: FolderRuntime, id: string) {
    if (rt.unheld.has(id)) {
      log("holding.skip", { folder: short(rt.record.id), why: "unheld" });
      return;
    }
    const drive = rt.selfDrive;
    const mine = rt.held.get(drive.key);
    if (mine?.kind === "reports" && mine.ids.has(id)) {
      log("holding.skip", { folder: short(rt.record.id), why: "held" });
      return;
    }
    const slot = `${rt.record.id}:${id}`;
    if (heldPending.has(slot)) {
      log("holding.skip", { folder: short(rt.record.id), why: "pending" });
      return;
    }
    heldPending.add(slot);
    try {
      const [writeErr, wrote] = await markHeld(drive, id, {
        isCleared: () => holding.isNoteRefused({ folderId: rt.record.id, id }),
      });
      if (writeErr) {
        log("error", { where: "holding.mark", err: writeErr.message });
        return;
      }
      log("holding.marked", { folder: short(rt.record.id), photo: short(id), wrote });
      if (!wrote) return;
      if (rt.unheld.has(id)) {
        // The hold was written and is dropped again: say so, or the log reads as if it stayed.
        log("holding.skip", { folder: short(rt.record.id), why: "unheld" });
        return await forgetHeld(rt, [id]);
      }
      const now = rt.held.get(drive.key);
      const ids = new Set(now?.kind === "reports" ? now.ids : []);
      ids.add(id);
      rt.held.set(drive.key, {
        kind: "reports",
        ids,
        previews: now?.kind === "reports" ? now.previews : new Set(),
      });
      deps.onChanged({ cause: "holders", folderId: rt.record.id });
    } finally {
      heldPending.delete(slot);
    }
  }

  /** After a move: this phone's held marks stay only for photos whose bytes it has on the drive they are read from now. */
  async function checkHeldMarks(
    rt: FolderRuntime,
    options: { photos: readonly CheckedPhoto[]; driveByKey: ReadonlyMap<string, Drive> },
  ) {
    const selfKey = selfKeyOf(rt);
    const own = rt.held.get(selfKey);
    if (rt.ownHeldRead !== selfKey || own?.kind !== "reports") return;
    const isHere = async (photo: CheckedPhoto) => {
      const spooled = spoolNameFor(photo.driveKey, photo.id, photo.ext);
      if (fs.existsSync(path.join(spoolDirFor(rt.record.id), spooled))) return true;
      const drive = options.driveByKey.get(photo.driveKey);
      return (await drive?.has(`${DRIVE_PATH_PHOTOS}/${photo.id}${photo.ext}`)) === true;
    };
    const photos = options.photos.filter((photo) => photo.driveKey !== selfKey);
    const check = (rt.heldCheck ??= createHeldCheck());
    await check.run({
      photos,
      marked: own.ids,
      io: {
        isHere,
        mark: (id) => noteHeld(rt, id),
        async unmark(id) {
          if (!(await dropHeldMark(rt, id))) return false;
          // Opened while the mark was being dropped: it holds the photo after all.
          const photo = photos.find((p) => p.id === id);
          if (photo && (await isHere(photo))) await noteHeld(rt, id);
          return true;
        },
        failed: (thrown) => log("error", { where: "checkHeldMarks", err: errText(thrown) }),
      },
    });
    if (check.owes()) retryHeldCheck(rt, check);
    else if (!rt.heldRetry?.isWaiting) rt.heldRetry = undefined;
  }

  /** Lists the album again after a while, for the checks that failed: the listing knows which drive each photo is on by then. */
  function retryHeldCheck(rt: FolderRuntime, check: HeldCheck) {
    const id = rt.record.id;
    const isGone = closed || runtimes.get(id) !== rt;
    if (isGone || rt.heldRetry?.isWaiting) return;
    const attempt = rt.heldRetry?.attempt ?? 0;
    rt.heldRetry = { attempt: attempt + 1, isWaiting: true };
    const timer = setTimeout(() => {
      retryTimers.delete(timer);
      rt.heldRetry = { attempt: attempt + 1, isWaiting: false };
      check.retryOwed();
      // An album that was left or archived is not on the screen: its next listing looks again.
      if (runtimes.get(id) !== rt || !shownFolders().some((f) => f.id === id)) return;
      // With no page open the "deleted" push would reach nobody, so the listing of an open page tells it.
      void listPhotosIn(rt, { isForScreen: !deps.isUnmetered }).catch((e) => {
        log("error", { where: "retryHeldCheck", err: errText(e) });
        retryHeldCheck(rt, check);
      });
    }, heldRetryDelay(attempt));
    retryTimers.add(timer);
  }

  /** False when the mark could not be deleted. */
  async function dropHeldMark(rt: FolderRuntime, id: string): Promise<boolean> {
    const drive = rt.selfDrive;
    const [err] = await unmarkFull(drive, id);
    if (err) {
      log("error", { where: "holding.unmark", err: err.message });
      return false;
    }
    const now = rt.held.get(drive.key);
    if (now?.kind !== "reports") return true;
    const ids = new Set(now.ids);
    ids.delete(id);
    rt.held.set(drive.key, { ...now, ids });
    log("holding.dropped", { folder: short(rt.record.id), photo: short(id) });
    deps.onChanged({ cause: "holders", folderId: rt.record.id });
    return true;
  }

  /** The preview of the photo is now on this phone: record it. */
  async function notePreviewed(rt: FolderRuntime, id: string) {
    if (rt.unheld.has(id)) return;
    const drive = rt.selfDrive;
    const mine = rt.held.get(drive.key);
    if (mine?.kind === "reports" && (mine.ids.has(id) || mine.previews.has(id))) return;
    const slot = `${rt.record.id}:preview:${id}`;
    if (heldPending.has(slot)) return;
    heldPending.add(slot);
    try {
      await ensureHoldingMarker(drive);
      const [writeErr, wrote] = await markPreviewed(drive, id);
      if (writeErr) {
        log("error", { where: "holding.preview", err: writeErr.message });
        return;
      }
      if (!wrote) return;
      if (rt.unheld.has(id)) return await forgetHeld(rt, [id]);
      const now = rt.held.get(drive.key);
      const previews = new Set(now?.kind === "reports" ? now.previews : []);
      previews.add(id);
      rt.held.set(drive.key, {
        kind: "reports",
        ids: now?.kind === "reports" ? now.ids : new Set(),
        previews,
      });
      deps.onChanged({ cause: "holders", folderId: rt.record.id });
    } finally {
      heldPending.delete(slot);
    }
  }

  /** Photos dropped from this phone's record: ones its screen stopped listing, or ones the drop sweep cleared. */
  async function forgetHeld(rt: FolderRuntime, ids: readonly string[]) {
    if (ids.length === 0) return;
    const drive = rt.selfDrive;
    for (const id of ids) rt.unheld.add(id);
    for (const id of ids) {
      const [err] = await unmarkHeld(drive, id);
      if (err) log("error", { where: "holding.unmark", err: err.message });
    }
  }

  /** Photos opened before holding records existed: their display copy is already spooled. */
  async function backfillHeld(
    rt: FolderRuntime,
    photos: ReadonlyArray<{ id: string; ext: string; driveKey: string }>,
  ) {
    const drive = rt.selfDrive;
    const mine = rt.held.get(drive.key);
    let marked = 0;
    let previewed = 0;
    for (const p of photos) {
      if (p.driveKey === drive.key) continue;
      if (mine?.kind === "reports" && mine.ids.has(p.id)) continue;
      const spooled = path.join(spoolDirFor(rt.record.id), spoolNameFor(p.driveKey, p.id, p.ext));
      if (!fs.existsSync(spooled)) {
        const thumb = path.join(
          spoolDirFor(rt.record.id),
          spoolNameFor(p.driveKey, p.id, `thumb${RENDITION_EXT}`),
        );
        if (!fs.existsSync(thumb)) continue;
        if (mine?.kind === "reports" && mine.previews.has(p.id)) continue;
        await ensureHoldingMarker(drive);
        const [previewErr, wrotePreview] = await markPreviewed(drive, p.id);
        if (previewErr) {
          log("error", { where: "holding.backfill", err: previewErr.message });
          continue;
        }
        if (!wrotePreview) continue;
        const current = rt.held.get(drive.key);
        const previews = new Set(current?.kind === "reports" ? current.previews : []);
        previews.add(p.id);
        rt.held.set(drive.key, {
          kind: "reports",
          ids: current?.kind === "reports" ? current.ids : new Set(),
          previews,
        });
        previewed++;
        continue;
      }
      await ensureHoldingMarker(drive);
      const [writeErr, wrote] = await markHeld(drive, p.id);
      if (writeErr) {
        log("error", { where: "holding.backfill", err: writeErr.message });
        continue;
      }
      if (!wrote) continue;
      const now = rt.held.get(drive.key);
      const ids = new Set(now?.kind === "reports" ? now.ids : []);
      ids.add(p.id);
      rt.held.set(drive.key, {
        kind: "reports",
        ids,
        previews: now?.kind === "reports" ? now.previews : new Set(),
      });
      marked++;
    }
    log("holding.backfill", { folder: short(rt.record.id), marked, previewed });
    if (marked > 0 || previewed > 0) deps.onChanged({ cause: "holders", folderId: rt.record.id });
  }

  /** The Admin's view of one Viewer's ask: `askPutAway` when the Admin put it away, else `askedToAdd`. */
  function askFieldsOf(
    rt: FolderRuntime,
    key: string,
  ): Pick<SyncMember, "askedToAdd" | "askPutAway"> {
    const askedAt = viewerAddAsks.get(key);
    const adminCanSee =
      rt.record.role === "creator" && !isHandedOn(rt.record) && askedAt !== undefined;
    if (!adminCanSee) return {};
    if (rt.record.putAwayAsks?.[key] === askedAt) return { askPutAway: true };
    return { askedToAdd: askedAt };
  }

  /** Somebody with a new phone is known by the identity of their first one. */
  function identityOnList(rt: FolderRuntime, options: DriveKeyOptions): { identity?: string } {
    const { key } = options;
    const isRead = presence.identities.has(key);
    const identity = isRead ? personOfDrive(rt, { key }) : undefined;
    return identity === undefined ? {} : { identity };
  }

  async function computeStatus(): Promise<SyncStatus> {
    const rt = activeRuntime();
    if (!rt) {
      // No folder yet — report an empty-but-valid status with the device name.
      return {
        folder: {
          id: "",
          name: "",
          role: "reader",
          shareKey: "",
          driveKey: "",
          members: 0,
          addedAt: 0,
        },
        name: state.name,
        driveKey: "",
        discoveryKey: ownDrive.discoveryKey,
        peers: network.connectionCount(),
        photos: 0,
        members: [],
        updateNeeded,
        peersBehind: [...peersBehind],
        ...damageShown(),
      };
    }
    const selfKey = selfKeyOf(rt);
    const photos = (await listPhotosIn(rt)).length;
    const proof = await deleteProof(rt);
    const handedBy = handedByName(rt);
    const memberList: SyncMember[] = peopleOnce(rt, await albumPeople(rt))
      .map((person) =>
        person.self
          ? {
              key: selfKey,
              name: person.name,
              admin: person.admin,
              connected: true,
              identity: ownDrive.key,
              ...(rt.record.role === "reader" && rt.viewers[selfKey] ? { viewer: true } : {}),
              ...(person.color === undefined ? {} : { color: person.color }),
              ...(person.admin && handedBy !== undefined ? { handedBy } : {}),
            }
          : {
              key: person.key,
              name: person.name,
              admin: person.admin,
              ...memberPresence(presence, person.key),
              ...identityOnList(rt, person),
              ...(person.viewer ? { viewer: true as const } : {}),
              ...askFieldsOf(rt, person.key),
              ...(person.joinedAs === undefined ? {} : { joinedAs: person.joinedAs }),
              ...(person.color === undefined ? {} : { color: person.color }),
              ...(person.admin && handedBy !== undefined ? { handedBy } : {}),
            },
      )
      .map((m) => {
        const ids = m.key === selfKey ? [] : stillToDropIn(rt, m.key, proof);
        return ids.length === 0 ? m : { ...m, stillToDrop: ids };
      });
    const role = rt.record.role;
    return {
      folder: toSummary(rt),
      name: state.name,
      driveKey: role === "reader" ? "" : selfKey,
      discoveryKey: ownDrive.discoveryKey,
      peers: network.connectionCount(),
      photos,
      members: memberList,
      updateNeeded,
      peersBehind: [...peersBehind],
      ...damageShown(),
    };
  }

  /** What the person should know about the files with their albums and friends, and with who is shut out. */
  function damageShown(): Pick<SyncStatus, "savedDamage"> {
    const found = [
      savedState.damage(),
      deps.friendsDamage?.(),
      deps.blocksDamage?.(),
      devicesFile.damageToTell(),
      newPhonesFile.damageToTell(),
    ];
    const isLost = found.includes("lost");
    const savedDamage = isLost ? "lost" : found.find((damage) => damage !== undefined);
    return savedDamage === undefined ? {} : { savedDamage };
  }

  /**
   * Read pending join-request outboxes off requester drives announced on a
   * creator folder's topic.
   *
   * Join-request transport:
   *  - A requester that can't enroll writes `/requests.json` (keyed by the
   *    target share key) onto its identity drive, then joins the album's topic
   *    as a server so the Admin's device connects to it.
   *  - On every connection both sides send their identity drive key over the
   *    identity channel (`peer-identity.ts`); the swarm's own `remotePublicKey`
   *    is a per-boot noise key, not a drive, so it cannot name the outbox.
   *  - `requests()` opens each identity drive learned this session read-only
   *    and keeps the outbox entries whose share key matches this album.
   */
  const lastRequestCount = new Map<string, number>();
  /** When the request with each drive key was made, as last read. */
  const askTimes = new Map<string, number>();
  /** Drive keys of this album's people, and the identity each is known under (undefined when unknown). */
  async function knownRequesterIdentities(
    rt: FolderRuntime,
  ): Promise<Map<string, string | undefined>> {
    const known = new Map<string, string | undefined>();
    const put = (key: string, identity: string | undefined) => {
      if (identity !== undefined || !known.has(key)) known.set(key, identity);
    };
    for (const [key, identity] of presence.identities) put(key, identity);
    put(ownDrive.key, ownDrive.key);
    for (const [identity, moved] of Object.entries(rt.record.moving ?? {}))
      put(moved.key, identity);
    for (const entry of Object.values(rt.record.movingUnknown ?? {})) {
      put(entry.key, presence.identities.get(entry.key));
    }
    for (const e of rt.record.earlier ?? []) put(e.key, presence.identities.get(e.key));
    for (const v of Object.values(rt.viewers)) put(v.key, presence.identities.get(v.key));
    const registry = await readRegistryIn(rt.folderDrive).catch(() => undefined);
    for (const m of Object.values(registry?.members ?? {})) {
      put(m.key, presence.identities.get(m.key));
    }
    return known;
  }

  async function readRequestsFromPeers(rt: FolderRuntime): Promise<FoundJoinRequest[]> {
    const folderOf = (inviteCode: string | undefined) => ({
      id: rt.record.id,
      name: rt.record.name,
      shareKey: rt.record.shareKey,
      inviteCode,
    });
    const memory = askMemory.get(rt.record.id) ?? new Map<string, Set<string>>();
    askMemory.set(rt.record.id, memory);
    const known = await knownRequesterIdentities(rt);
    for (const [key, identity] of rememberedIdentities(memory)) {
      if (known.get(key) === undefined) known.set(key, identity);
    }
    const { requests: current, ambiguous } = applyAskMemory(
      await readJoinRequests(outboxOf, {
        identities: new Set([...peerIdentities, ...helper.relayed().map(({ ask }) => ask.from)]),
        folder: folderOf(rt.record.invite?.code),
        known,
        openSealed: (sealed) => deps.drives.openSealed(sealed),
        log,
      }),
      memory,
    );
    const found = [...current];
    // Requests held at a Remove stay listed through the code they asked with.
    const heldByCode = new Map<string, string[]>();
    for (const [identity, code] of Object.entries(rt.record.heldAsks ?? {})) {
      heldByCode.set(code, [...(heldByCode.get(code) ?? []), identity]);
    }
    for (const [code, identities] of heldByCode) {
      const held = await readJoinRequests(heldOutboxOf, {
        identities,
        folder: folderOf(code),
        known,
        openSealed: (sealed) => deps.drives.openSealed(sealed),
        log,
      });
      for (const f of held.requests) {
        if (!f.viaInvite || ambiguous.includes(f.request.requesterKey)) continue;
        if (found.some((c) => c.request.requesterKey === f.request.requesterKey)) continue;
        found.push({ ...f, held: true });
      }
    }
    for (const key of ambiguous) {
      requesterIdentity.delete(key);
      inviteRequesters.delete(key);
    }
    for (const f of found) {
      const key = f.request.requesterKey;
      requesterIdentity.set(key, f.identity);
      askTimes.set(key, f.request.requestedAt);
      if (f.viaInvite) inviteRequesters.add(key);
      else inviteRequesters.delete(key);
    }
    // Logged on change only: the web layer polls this on every push.
    if (lastRequestCount.get(rt.record.id) !== found.length) {
      lastRequestCount.set(rt.record.id, found.length);
      log("requests.found", {
        folder: short(rt.record.id),
        count: found.length,
        peers: peerIdentities.size,
      });
    }
    return found;
  }

  function announceRequestInbox() {
    for (const rt of runtimes.values()) {
      if (rt.record.role === "creator")
        deps.onChanged({ cause: "request", folderId: rt.record.id });
    }
  }

  function openOutbox(key: string): Promise<OpenResult<Drive>> {
    return openPeerOutbox(key).then(
      (drive): OpenResult<Drive> => [null, drive],
      (e): OpenResult<Drive> => [e instanceof Error ? e : new Error(String(e)), null],
    );
  }

  function driveOutboxOf(identity: string): Promise<string | null> {
    return readOutbox(openOutbox, { identity, log });
  }

  /** What `identity` asks: off their own drive, and through a helper. */
  async function outboxOf(identity: string): Promise<string | null> {
    // Not met since the start: opening their drive would only wait for them.
    if (!peerIdentities.has(identity)) {
      return relayedOutbox(helper.relayed(), { identity }) ?? null;
    }
    return heldOutboxOf(identity);
  }

  /** The same for somebody whose drive this phone read before. */
  async function heldOutboxOf(identity: string): Promise<string | null> {
    if (relayedOutbox(helper.relayed(), { identity }) === undefined) return driveOutboxOf(identity);
    const [newest, held] = await Promise.all([
      readNewestOutbox(openOutbox, { identity, log }),
      driveOutboxOf(identity),
    ]);
    if (newest) helper.sawOutbox(newest.text, { identity, version: newest.version });
    // Read again: the asks through a helper may have changed meanwhile.
    const relayed = relayedOutbox(helper.relayed(), { identity });
    const own = newest?.text ?? held;
    if (own === null) return relayed ?? null;
    return relayed === undefined ? own : mergeOutboxes(own, { relayed });
  }

  function openPeerOutbox(keyHex: string): Promise<Drive> {
    let opening = peerOutboxes.get(keyHex);
    if (!opening) {
      opening = openDriveWithTopic(keyHex, { server: false }).then((drive) => {
        peerOutboxDrives.set(keyHex, drive);
        // It can open long after the look at a yes gave up on it.
        lookAtBlockedYes(keyHex);
        drive.onChange(() => {
          announceRequestInbox();
          lookAtBlockedYes(keyHex);
          void deliverAnswers(keyHex).catch(answerErr("deliver"));
        });
        return drive;
      });
      // Unreachable this time: let a later `requests()` try again.
      opening.catch(() => peerOutboxes.delete(keyHex));
      peerOutboxes.set(keyHex, opening);
    }
    return opening;
  }

  /** Opens a Viewer's drive to read its `/device.json` only. Not awaited by
   * presence; a failed open is forgotten so the next refresh retries. */
  function openViewerDevice(rt: FolderRuntime, keyHex: string) {
    if (viewerDevices.has(keyHex) || closed) return;
    const opening = openDriveWithTopic(keyHex, {
      server: false,
      albumKey: driveAlbumKey(rt.record, keyHex),
    }).then((drive) => {
      if (closed) {
        void deps.drives.release(drive).catch(() => {});
        return;
      }
      let timer: ReturnType<typeof setTimeout> | null = null;
      const off = drive.onChange(() => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          refreshPresence();
          refreshViewerHeld(keyHex, drive);
          dropViewersWhoLeft(keyHex, drive);
          void refreshAddAsk(keyHex, drive);
          if (rt.record.role === "creator")
            deps.onChanged({ cause: "flags", folderId: rt.record.id });
        }, 400);
      });
      viewerDeviceDrives.set(keyHex, {
        drive,
        off: () => {
          if (timer) clearTimeout(timer);
          off();
        },
      });
      refreshPresence();
      refreshViewerHeld(keyHex, drive);
      dropViewersWhoLeft(keyHex, drive);
      void refreshAddAsk(keyHex, drive);
      // The Admin's report list reads this drive's `/flags.json` too.
      if (rt.record.role === "creator") deps.onChanged({ cause: "flags", folderId: rt.record.id });
    });
    opening.catch(() => viewerDevices.delete(keyHex));
    viewerDevices.set(keyHex, opening);
  }

  /** The peer on `connId` announced peer protocol `remote`. */
  function onPeerVersion(connId: number, remote: number) {
    const c = conns.get(connId);
    if (!c) return;
    const own = deps.peerProtocol ?? PEER_PROTOCOL;
    c.protocol = remote;
    if (remote === own) return;
    if (remote > own) {
      c.refused = "newer";
      if (!updateNeeded) {
        updateNeeded = true;
        deps.onChanged({ cause: "version" });
      }
      // Its identity greeting names it; without one, give up after 5 s.
      const newerTimer = setTimeout(() => network.drop(connId), 5_000);
      newerTimer.unref?.();
      return;
    }
    // Held open: noteOlderPeer drops it once the peer's name is read, or the peer closes it.
    c.refused = "older";
  }

  /** Records the name of a peer on an older Justus, then drops it. */
  async function noteOlderPeer(connId: number, identity: string) {
    const c = conns.get(connId);
    if (!c || c.noted) return;
    c.noted = true;
    // Wait for the name while the peer keeps the link open. If it closes first, fall back to "Someone".
    // A read stuck on an unreadable file never sees the link close, so race it.
    const linkGone = async () => {
      while (!closed && conns.has(connId)) await sleep(100);
    };
    const read = openPeerOutbox(identity).then(async (drive) => {
      while (!closed && conns.has(connId)) {
        await drive.update();
        if ((await readText(drive, DRIVE_PATH_DEVICE)) !== null) return readDeviceName(drive);
        await sleep(100);
      }
    });
    const found = await Promise.race([read, linkGone()]).catch(() => undefined);
    if (found === undefined && closed) return;
    const name = found ?? "Someone";
    if (!peersBehind.includes(name) && peersBehind.length < MAX_PEERS_BEHIND) {
      peersBehind.push(name);
      deps.onChanged({ cause: "version" });
    }
    network.drop(connId);
  }

  /** Marks (or clears) the open asks to `identity`: its phone runs a newer Justus. */
  function noteVersionGap(identity: string, newer: boolean) {
    if (newer === versionGaps.has(identity)) return;
    if (newer) {
      if (!state.asks.some((a) => a.status === "waiting" && a.owner === identity)) return;
      versionGaps.add(identity);
    } else {
      versionGaps.delete(identity);
    }
    deps.onChanged({ cause: "version" });
  }

  /** A peer told us its identity drive. An Admin may have a join request
   * waiting there: tell the web layer to refresh its request inbox. */
  function onPeerIdentity(keyHex: string, connId: number) {
    if (!isHexKey(keyHex)) return;
    const isNew = !peerIdentities.has(keyHex) && keyHex !== ownDrive.key;
    const c = conns.get(connId);
    if (c && keyHex !== ownDrive.key) {
      // A greeting with no version before it comes from protocol 1.
      if (c.protocol === undefined && !c.refused) c.refused = "older";
      if (c.refused) {
        if (c.refused === "older") void noteOlderPeer(connId, keyHex).catch(answerErr("version"));
        else {
          noteVersionGap(keyHex, true);
          network.drop(connId);
        }
        return;
      }
    }
    if (keyHex !== ownDrive.key) noteVersionGap(keyHex, false);
    if (c) c.identityKey = keyHex;
    refreshUnreadKinds();
    bringAllLeftOutBack();
    if (keyHex !== ownDrive.key && setupDone) sendWaitingTo(keyHex);
    if (!isNew) return;
    peerIdentities.add(keyHex);
    announceRequestInbox();
  }

  interface InvitedOptions {
    identity: string;
  }

  /** Admin: lets in somebody it invited, or who follows an album that moved, without a tap. */
  function acceptExpected(identity: string): void {
    const isExpected = state.folders.some((f) => {
      return f.role === "creator" && (f.invited?.includes(identity) || f.moving?.[identity]);
    });
    if (isExpected) void acceptOfferedFriend(identity).catch(answerErr("acceptOffered"));
  }

  /** Admin: a Join from before a block can still wait on the phone of somebody invited again, whose card then has nothing left to tap. */
  function acceptEarlierJoin(rt: FolderRuntime, options: InvitedOptions): void {
    const { identity } = options;
    if (rt.record.answers?.[identity] === "declined") acceptExpected(identity);
  }

  /** Everything this phone has waiting for `identity`. Runs once start-up has ended: before, the albums are still loading. */
  function sendWaitingTo(identity: string) {
    named.meet(identity);
    lookAtBlockedYes(identity);
    friendLinks.meet(identity);
    tellOfDevices();
    computers.devicesChanged();
    phoneCodes.mayGoOn();
    computerAlbums.mayTellMore();
    void deliverAnswers(identity).catch(answerErr("deliver"));
    for (const ask of state.asks) {
      if (ask.status === "waiting" && ask.owner === identity) void sendAsk(ask);
    }
    helper.wantCards({ identity });
    // A Join tapped while we were offline: the friend is here, finish it.
    acceptExpected(identity);
    for (const seen of [...moveSeen]) if (seen.startsWith(`${identity}:`)) moveSeen.delete(seen);
    void deliverMoveOffers(identity).catch(answerErr("moveOffer"));
    void tellHandoverDone(identity).catch(answerErr("handoverDone"));
    void deliverOwedOffers(identity).catch(answerErr("owedOffer"));
    void tellAdminYouDeleted(identity).catch(answerErr("copyDeleted"));
    void giveNotes(identity).catch(answerErr("notes"));
    void learnRemoved().catch(answerErr("notes"));
    // An accepted ask whose join failed earlier: the Admin is here again.
    for (const ask of state.asks) {
      if (ask.status === "accepted" && ask.owner === identity) {
        void completeAccepted(ask).catch(answerErr("complete"));
      }
    }
  }

  /** Saved state 1 → 2: every album we started moves to a new key, every other
   * album becomes read-only. Delete with rotate-album.ts once no version 1
   * state is left. A creator album that fails to move keeps its old key and is
   * retried on the next boot. */
  async function migrateFromV1(): Promise<void> {
    if (!migrating) return;
    for (const record of state.folders) {
      if (record.role === "creator") {
        if (record.rotatedAt) continue;
        try {
          const [rotateErr, rotated] = await rotateAlbum(
            {
              drives: deps.drives,
              log,
              openTimeoutMs: deps.driveOpenTimeoutMs ?? 45_000,
            },
            {
              record,
              ownDrive,
              device: (driveKey) => deviceJson(state.name, driveKey),
              inviteCode: newInviteCode(),
              now: Date.now(),
            },
          );
          if (rotateErr) throw new Error(rotateErr.message);
          Object.assign(record, rotated);
          delete record.answers;
          delete record.declinedAsks;
          delete record.retiredInvites;
          delete record.retiredWhy;
          delete record.heldAsks;
          saveState();
        } catch (e) {
          log("error", { where: "rotate.failed", folder: short(record.id), err: errText(e) });
        }
      } else if (!record.moved) {
        const ownerName = await ownerNameOf(record.shareKey);
        record.moved = true;
        record.pending = false;
        record.notice = { kind: "moved", ownerName };
        saveState();
      }
    }
    if (state.folders.every((f) => f.role !== "creator" || f.rotatedAt)) {
      migrating = false;
      saveState();
    }
  }

  /** A pre-#195 album left its photos and member list on the identity drive, whose key every
   * invite link carries. Not while the album still lives there. Retried next boot on failure. */
  async function clearOldAlbumOnIdentity(): Promise<void> {
    const stillHere = state.folders.some(
      (r) => r.role === "creator" && r.shareKey === ownDrive.key,
    );
    if (stillHere) return;
    const [err, result] = await clearOldAlbumOffIdentity(ownDrive, {
      resume: state.identityClearPending === true,
      markPending: () => {
        state.identityClearPending = true;
        return saveState();
      },
    });
    if (err) {
      log("error", { where: "identity.clear.failed", err: errText(err) });
      return;
    }
    if (state.identityClearPending) {
      delete state.identityClearPending;
      saveState();
    }
    if (result === "cleared") log("identity.cleared", {});
  }

  /** Lists the links this phone turned off on the identity drive, hashed, once there is one. Derived from saved
   * state, so a restart rewrites it. A failure is logged and never fails the caller. */
  async function publishLinksOff(): Promise<void> {
    try {
      const ids = state.folders
        .flatMap((f) => Object.entries(f.retiredWhy ?? {}))
        .filter(([, why]) => why === "turnedOff")
        .map(([code]) => linkOffId(code, crypto));
      const file = linksOffFile(ids);
      // A boot that changes nothing writes nothing.
      if ((await readText(ownDrive, DRIVE_PATH_LINKS)) === file) return;
      await ownDrive.put(DRIVE_PATH_LINKS, Buffer.from(file));
    } catch (e) {
      log("error", { where: "links.publish", err: errText(e) });
    }
  }

  async function ownerNameOf(shareKey: string): Promise<string> {
    let drive: Drive | null = null;
    try {
      const [openErr, opened] = await deps.drives.open(shareKey, { timeoutMs: 2_000 });
      if (openErr) return DEFAULT_ASK_OWNER;
      drive = opened;
      const text = await withTimeout(readText(drive, DRIVE_PATH_DEVICE), 2_000);
      return text ? peerName(parseDeviceName(text), DEFAULT_ASK_OWNER) : DEFAULT_ASK_OWNER;
    } catch {
      return DEFAULT_ASK_OWNER;
    } finally {
      try {
        if (drive) await deps.drives.release(drive);
      } catch {
        // already closed
      }
    }
  }

  /** Files that may stay on the identity drive: the device, the links and the ask outbox. */
  const IDENTITY_KEPT_PATHS: readonly string[] = [
    DRIVE_PATH_DEVICE,
    DRIVE_PATH_LINKS,
    "/requests.json",
  ];
  let settleBackoffMs = deps.identityRetryMs ?? 5_000;
  /** Folders listed while the identity settle failed; reopened once it succeeds. */
  const listedEarly: string[] = [];

  /** An album on the identity drive this phone no longer owns keeps its photos only on the identity drive.
   * Copies this phone's files there into the album's own drive, skipping what is already there. Throws
   * when a file does not arrive, so the identity drive stays dirty and the next settle tries again. */
  async function copyHandedOverOffIdentity(): Promise<void> {
    const handed = state.folders.filter((r) => r.role !== "creator" && r.shareKey === ownDrive.key);
    if (handed.length === 0) return;
    // Only photo and thumb files (videos and their posters included) are copied; list files are cleared.
    const paths = [...(await entriesIn(ownDrive, "/")).keys()].filter(
      (p) => p.startsWith(`${DRIVE_PATH_PHOTOS}/`) || p.startsWith(`${DRIVE_PATH_THUMBS}/`),
    );
    for (const r of handed) {
      // Without its key the album's drive would open in the clear: keep the files here until the key reads.
      if (albumEncrypted(r) && !albumKeyOf(r)) throw new Error("identity copy: album key missing");
      const self = await openSelfDrive(r.shareKey, { selfNs: r.selfNs, albumKey: albumKeyOf(r) });
      for (const path of paths) {
        if (await self.has(path)) continue;
        const copy = await ownDrive.copyTo(path, self, { timeoutMs: COPY_STALL_MS });
        if (copy !== "copied" || !(await self.has(path)))
          throw new Error(`identity copy ${copy}: ${path}`);
      }
    }
  }

  /** Moves or clears what an old version left on the identity drive, then checks that
   * only the kept files remain. Throws when anything is still left. */
  async function settleIdentity(): Promise<void> {
    state.identityClearOwed = true;
    saveState();
    const onIdentity = state.folders.filter((r) => r.shareKey === ownDrive.key);
    await migrateFromV1();
    for (const r of onIdentity) if (r.shareKey !== ownDrive.key) movedAlbumKeys.push(r.shareKey);
    await copyHandedOverOffIdentity();
    await clearOldAlbumOnIdentity();
    const odd = [...(await entriesIn(ownDrive, "/")).keys()].filter(
      (p) => !IDENTITY_KEPT_PATHS.includes(p),
    );
    identityOddPaths = odd.length > 0;
    if (identityOddPaths) throw new Error(`identity drive still lists ${odd.length} path(s)`);
    delete state.identityClearOwed;
    state.identityChecked = true;
    saveState();
  }

  /** Settles the identity drive. On success, runs the held networking and joins the albums just moved;
   * on failure, logs and retries with a doubling delay. */
  async function settleIdentityAndStart(): Promise<void> {
    try {
      await settleIdentity();
    } catch (e) {
      log("error", { where: "identity.settle.failed", err: errText(e) });
      // Listed locally even so: nothing the user saved disappears; only the network stays held.
      const before = new Set(runtimes.keys());
      await openFolders().catch((err) =>
        log("error", { where: "identity.list.failed", err: errText(err) }),
      );
      for (const id of runtimes.keys()) if (!before.has(id)) listedEarly.push(id);
      scheduleSettleRetry();
      return;
    }
    settleBackoffMs = deps.identityRetryMs ?? 5_000;
    // Listed before the move, so their key may be stale: opened again below.
    for (const id of listedEarly.splice(0)) endRuntime(id);
    await publishLinksOff();
    // The folders are opened only now: a folder opened before the move would keep the old key.
    await startUp();
    replayHeld();
    for (const key of movedAlbumKeys.splice(0))
      joinTopic(Buffer.from(deps.drives.discoveryKeyOf(key), "hex"));
  }

  function scheduleSettleRetry(): void {
    if (closed) return;
    const delay = settleBackoffMs;
    settleBackoffMs = Math.min(delay * 2, 5 * 60_000);
    const timer = setTimeout(() => {
      retryTimers.delete(timer);
      if (closed) return;
      void settleIdentityAndStart().catch((e) => {
        log("error", { where: "identity.settle.retry", err: errText(e) });
      });
    }, delay);
    retryTimers.add(timer);
  }

  async function setup(): Promise<void> {
    await deps.drives.ready();
    if (unopened) return;
    ownDrive = await deps.drives.openOwn();
    await ensureOwnDriveIdentity();
    await settleIdentityAndStart();
  }

  /** Starts the network and reopens the folders; runs once the identity drive is clean. */
  async function startUp(): Promise<void> {
    picturesReady = true;
    // Registered before any topic join so early connections replicate too.
    whenClean(() => network.start(ownDrive.key, onPeerEvent, deps.peerProtocol, serving.mayServe));
    joinTopic(topicOf(ownDrive));
    rediscover(topicOf(ownDrive), ownDrive);
    await openFolders();
  }

  /** Reopens every saved folder so it is listed. Safe while the identity drive is not clean:
   * the identity drive's own topic is held (see `joinPorts`), and a folder already open is skipped. */
  async function openFolders(): Promise<void> {
    for (const record of state.folders) {
      if (runtimes.has(record.id)) continue;
      if (await lockedAtStart(record)) {
        await listLockedAlbum(record);
        continue;
      }
      // A folder this device created is persisted with role "creator"; the live
      // registry doesn't list the creator as a member, so recomputing the role
      // from it would downgrade a creator folder to "reader" (issue #42). Trust
      // the persisted creator role.
      let isCreator = record.role === "creator";
      // An album handed to this phone: its lists are on this phone's own drive, and the Admins before it stay served.
      const handedOn = isCreator && (record.adminChain?.length ?? 0) > 1;
      let handedDrive: Drive | undefined;
      if (handedOn) {
        handedDrive = await openSelfDrive(record.shareKey, {
          selfNs: record.selfNs,
          albumKey: albumKeyOf(record),
        });
        if (handedDrive.key !== record.adminChain?.at(-1)) {
          log("error", { where: "admin.mismatch", folder: short(record.id) });
          isCreator = false;
          record.role = "member";
          handedDrive = undefined;
        }
      }
      let fd: Drive;
      if (handedDrive) {
        fd = handedDrive;
      } else if (isCreator) {
        // Our own album drive: local, so no remote-open timeout; serve its topic
        // so invitees can find it. An album created before #195 *is* the device
        // identity drive; a second Hyperdrive on the same key never becomes
        // ready, so reuse the open one.
        if (record.shareKey === ownDrive.key) {
          fd = ownDrive;
        } else {
          const [openErr, opened] = await deps.drives.open(record.shareKey, {
            timeoutMs: deps.driveOpenTimeoutMs ?? 45_000,
            albumKey: albumKeyOf(record),
          });
          if (openErr) throw openErr;
          fd = opened;
        }
        joinTopic(topicOf(fd), { server: true });
        rediscover(topicOf(fd), fd);
        if (!record.invite) {
          record.invite = { code: newInviteCode() };
          saveState();
        }
      } else {
        fd = await openDriveWithTopic(record.adminChain?.at(-1) ?? record.shareKey, {
          server: false,
          albumKey: albumKeyOf(record),
        });
      }
      const selfDrive = isCreator
        ? fd
        : await openSelfDrive(record.shareKey, {
            selfNs: record.selfNs,
            albumKey: albumKeyOf(record),
          });
      const selfKey = selfDrive.key;
      // Started before the slower reads below: a follow cut short by a restart finishes here.
      if (!isCreator && record.unreadDrives && !mayAdminNotDelete(record)) {
        void clearUnreadDrives(record, fd).catch(answerErr("clearUnreadDrives"));
      }
      // The Admin's invite codes stay served, until /admin.json is written and the new Admin takes them over.
      if (isCreator && record.invite && !record.handover?.written) {
        serveInvite(record.invite.code);
        serveRetiredInvites(record);
      }
      // An Admin after a hop writes its keyring again on start-up, in case the handover write did not land.
      const isEncryptedAdminAfterHop =
        isCreator && !!record.albumKeys?.length && (record.adminChain?.length ?? 0) > 1;
      if (isEncryptedAdminAfterHop) {
        void publishOwnKeyring(record, fd).catch(answerErr("folderKeyring"));
      }
      // People who have not followed a move, and people removed while away, still read the album's old drives; so do the Admins before this one.
      const pastAdmins: Drive[] = [];
      const pastOf = handedDrive
        ? (record.adminChain?.slice(0, -1) ?? [])
        : (record.pastKeys ?? []);
      const adminCopies: Drive[] = [];
      for (const key of handedDrive ? [] : (record.earlierAdmins ?? [])) {
        const [copyErr, copy] = await deps.drives.open(key, {
          timeoutMs: 2_000,
          albumKey: driveAlbumKey(record, key),
        });
        if (!copyErr) adminCopies.push(copy);
      }
      for (const past of isCreator ? pastOf : []) {
        const [pastErr, pastDrive] = await deps.drives.open(past, {
          timeoutMs: deps.driveOpenTimeoutMs ?? 45_000,
          albumKey: driveAlbumKey(record, past),
        });
        if (pastErr) {
          log("error", { where: "admin.past", err: pastErr.message });
          continue;
        }
        joinTopic(topicOf(pastDrive), { server: true });
        rediscover(topicOf(pastDrive), pastDrive);
        if (handedDrive) pastAdmins.push(pastDrive);
        // A Remove that could not copy all of an earlier Admin's photos keeps his drive in the album: it is in use until a later Remove copies it.
        else if (!record.earlierAdmins?.includes(past)) {
          for (const to of [fd, ...adminCopies]) {
            void clearOldDrive(pastDrive, { folderId: record.id, why: "start", copiedTo: to });
          }
        }
      }
      /** The Admin's `/members.json` may sit only on phones that are offline, so a read that never settles must not hold up start-up: keep the saved role. */
      const blocked = isCreator || record.moved || record.notice?.kind === "removed";
      const registry = blocked ? undefined : await withTimeout(readRegistryIn(fd), 5_000);
      if (!blocked && registry === undefined) log("registry.slow", { folder: short(record.id) });
      const enrolled =
        !blocked &&
        !record.ofPerson &&
        (registry === undefined
          ? record.role === "member"
          : isEnrolled(registry, selfKey) || (await isStillMember(record, { lists: fd, selfKey })));
      const role: Role = isCreator ? "creator" : enrolled ? "member" : "reader";
      // A folder whose request was approved since we last ran is now a member —
      // clear the pending badge. Pending only applies to requested, un-enrolled
      // (reader) folders like the one created at join() time.
      const pending = role === "reader" && Boolean(record.pending);
      const rt: FolderRuntime = {
        record: { ...record, role, driveKey: role === "reader" ? "" : selfKey, pending },
        folderDrive: fd,
        selfDrive,
        ...(pastAdmins.length > 0 ? { pastAdmins } : {}),
        memberDrives: new Map(),
        keptAt: new Map(),
        memberNameCache: new Map(),
        viewers: {},
        mounted: new Set(),
        watcherRemoves: new Set(),
        held: new Map(),
        heldBackfilled: false,
        listSeq: 0,
        lastEntries: new Map(),
        indexFetches: new Map(),
        deletedHere: new Set(),
        unheld: new Set(),
        former: [],
      };
      runtimes.set(record.id, rt);
      // The app may have stopped between a block and this. From here on the album is served.
      holdBlockedYeses(rt);
      void refreshServing(rt);
      void unfinishedVideos.sweep(rt.selfDrive);
      if (isCreator && record.albumKeys?.length) {
        void adminKeyring(record.id).catch(answerErr("keyring"));
      }
      if (!isCreator && record.keyring) void refreshAlbumKeys(rt).catch(answerErr("keyring"));
      // Let in while this phone was off.
      if (role !== "reader") await forgetAddAsk(rt);
      if (!isCreator) {
        void advanceAdmin(rt).catch((e) =>
          log("error", { where: "advanceAdmin", folder: short(record.id), err: errText(e) }),
        );
        void notePutAway(rt).catch((e) =>
          log("error", { where: "notePutAway", folder: short(record.id), err: errText(e) }),
        );
      }
      // A delete the Admin made while this phone was away, or work a restart
      // must finish: the album is removed before anything else opens.
      const deleteNote =
        isCreator || isKeptForPerson(record) || mayAdminNotDelete(record)
          ? undefined
          : await readDeleteNote(fd, { log, timeoutMs: 2_000 });
      if (deleteNote || rt.record.lifecycle === "deleting" || rt.record.lifecycle === "leaving") {
        rt.savedDrives = await drivesOnDisk(rt).catch((e) => {
          log("error", { where: "drivesOnDisk", folder: short(record.id), err: errText(e) });
          return new Map();
        });
        await lifecycleOf(rt, deleteNote).settled();
        continue;
      }
      if (!isCreator) {
        // The read above does not tell a note that is slow to come from none.
        void checkDeleteNote(rt, 2_000).catch(answerErr("deletedNote"));
        void checkRemovedNote(rt, 2_000).catch((e) =>
          log("error", { where: "checkRemovedNote", folder: short(record.id), err: errText(e) }),
        );
      }
      // The Admin's own drive answers at once, and the moves below need it: an album of originals keeps its drives.
      if (isCreator) await refreshKind(rt);
      else {
        // Its 2 seconds start now, so that an add later on does not wait at all.
        void readKindToAdd(rt).catch(nameErr(rt));
        void refreshAlbumName(rt).catch(nameErr(rt));
      }
      if (isCreator) {
        // The swarm key changes every boot; keep this folder drive's copy current.
        try {
          await fd.put(DRIVE_PATH_DEVICE, await deviceJson(state.name, fd.key));
        } catch (e) {
          console.error(`[justus] failed to refresh creator device identity: ${errMsg(e)}`);
        }
      }
      if (isCreator) {
        void oneChangePerAlbum(record.id, () => fillMissingColors(rt)).catch((e) =>
          log("error", { where: "fillMissingColors", folder: short(record.id), err: errText(e) }),
        );
      }
      // The first member refresh may wait on list bytes no phone online has; start-up goes on and the refresh finishes when they arrive (a drive change refreshes again).
      await withTimeout(refreshMembersFor(rt), 10_000);
      watchDrive(fd, record.id, fd.key, isCreator ? "enroll" : "add");
      if (!isCreator) void resumeReturn(rt).catch(answerErr("return"));
      // It may have arrived since the look above, before anything watched the drive.
      void checkDeleteNote(rt, 2_000).catch((e) =>
        log("error", { where: "checkDeleteNote", folder: short(record.id), err: errText(e) }),
      );
    }
    void fillGonePeople().catch((e) => log("error", { where: "gone.people", err: errText(e) }));
    // An album this phone deleted is still offered to members who were away.
    let passOnEnded = false;
    for (const gone of [...state.gone]) {
      if (gone.kind === "deletedByAdmin" && gone.passOn) {
        try {
          let keep = Date.now() - gone.at < PASS_ON_DELETE_MS;
          if (keep) {
            const [openErr, fd] = await deps.drives.open(gone.shareKey, {
              timeoutMs: deps.driveOpenTimeoutMs ?? 45_000,
              albumKey: goneAlbumKey(gone),
            });
            const [keepErr] = openErr ? [openErr] : await fd.keepOnly(DRIVE_PATH_DELETED);
            // Not known in time: the note may be here, so it stays and is passed on.
            keep = !keepErr || isTimeout(keepErr);
            if (keep && fd) {
              joinTopic(topicOf(fd), { server: true });
              rediscover(topicOf(fd), fd);
            }
          }
          if (!keep) {
            if (![...runtimes.values()].some((r) => r.record.shareKey === gone.shareKey)) {
              await deps.drives.purge(gone.shareKey, { albumKey: goneAlbumKey(gone) });
            }
            state.gone = gone.dismissed
              ? state.gone.filter((g) => g !== gone)
              : state.gone.map((g) => (g === gone ? withoutPassOn(g) : g));
            passOnEnded = true;
          }
        } catch (e) {
          log("error", { where: "gone.passOn", album: short(gone.id), err: errText(e) });
        }
        continue;
      }
      if (gone.kind === "waitingForAdminToSeeYouLeft") {
        try {
          const selfNs = gone.selfNs ?? `member/${gone.shareKey}`;
          goneSelfDrives.set(gone.id, await deps.drives.keyOf(selfNs));
          const self = await openSelfDrive(gone.shareKey, {
            selfNs,
            albumKey: goneAlbumKey(gone),
          });
          const album = await openDriveWithTopic(gone.shareKey, {
            server: false,
            albumKey: goneAlbumKey(gone),
          });
          const actor = albumLifecycleMachine.create({
            port: {
              adminListsYou: async () => true,
              writeLeftNote: async () => Either.left({ reason: "Already left" }),
              writeDeleteNote: async () => Either.left({ reason: "Already left" }),
              removeCopy: async () => {},
              forget: () => forgetDrives(album, self, gone.selfNs ?? `member/${gone.shareKey}`),
            },
            start: lifecycleStart({ role: "member", saved: "waitingForAdmin" }),
          });
          lifecycles.set(gone.id, actor);
          actor.on("change", {
            fn: (snapshot) => {
              if (snapshot.path[0] === "leftAlbum") finishLeave(gone.id);
            },
          });
          watchForAdmin(gone.id, actor, album, self, gone.listedIn ?? "members");
          tellLeaveSeen(gone.id);
        } catch (e) {
          log("error", { where: "gone.waiting", album: short(gone.id), err: errText(e) });
        }
        continue;
      }
      if (gone.kind !== "deletedForEveryone") continue;
      for (const code of gone.inviteCodes ?? []) {
        joinTopic(inviteTopic(code, crypto), { server: true });
      }
      try {
        let fd: Drive;
        if (gone.shareKey === ownDrive.key) {
          fd = ownDrive;
        } else {
          const [openErr, opened] = await deps.drives.open(gone.shareKey, {
            timeoutMs: deps.driveOpenTimeoutMs ?? 45_000,
            albumKey: goneAlbumKey(gone),
          });
          if (openErr) throw openErr;
          fd = opened;
        }
        if (gone.shareKey !== ownDrive.key) await clearDeletedAlbum(fd, { log });
        joinTopic(topicOf(fd), { server: true });
        rediscover(topicOf(fd), fd);
      } catch (e) {
        log("error", { where: "gone.reopen", album: short(gone.id), err: errText(e) });
      }
    }
    if (passOnEnded) saveState();
    // Asks still waiting go back on their topic; an accepted one retries its join.
    for (const ask of state.asks) {
      if (ask.status === "waiting") {
        try {
          await serveAskTopic(ask.code);
          await watchInvite(ask);
          void sendAsk(ask);
        } catch (e) {
          log("error", { where: "ask.resume", code: short(ask.code), err: errText(e) });
        }
      }
    }
    await pruneJoinRequests();

    // A fresh install has no albums: photos only exist inside an album the user
    // starts or joins. Dev builds start one with sample photos to look at.
    if (state.folders.length === 0) {
      if (deps.seedOnEmpty) await startFolder("Sample photos");
    } else if (state.activeFolderId === null) {
      // Restore an active pointer if the persisted one didn't survive.
      const shown = shownFolders();
      const ownFolder = shown.find((f) => f.role === "creator") ?? shown[0];
      if (ownFolder) {
        state.activeFolderId = ownFolder.id;
        saveState();
      }
    }
  }

  /** Starts a new album this device is the creator of, on a NEW single-writer
   * drive of its own, and makes it active. */
  async function startFolder(name: string, kind?: "originals"): Promise<FolderRuntime> {
    const folderId = newId(deps.crypto);
    // The album gets a namespace of its own: without one, `openOwn()` is the
    // device's own identity drive.
    const [keyErr, albumKey] = deps.drives.newAlbumKey();
    if (keyErr) throw new Error(`album key: ${keyErr.message}`);
    const [createErr, newDrive] = await createAlbumDrive(deps.drives, {
      id: folderId,
      name,
      kind,
      albumKey,
      device: (driveKey) => deviceJson(state.name, driveKey),
    });
    if (createErr) throw new Error(createErr.message);

    const rt: FolderRuntime = {
      record: {
        id: folderId,
        name,
        role: "creator",
        kind: kind ?? "copies",
        shareKey: newDrive.key,
        driveKey: newDrive.key,
        albumKeys: [albumKey],
        createdAt: Date.now(),
        invite: { code: newInviteCode() },
      },
      folderDrive: newDrive,
      selfDrive: newDrive,
      memberDrives: new Map(),
      keptAt: new Map(),
      memberNameCache: new Map(),
      viewers: {},
      mounted: new Set(),
      watcherRemoves: new Set(),
      held: new Map(),
      heldBackfilled: false,
      listSeq: 0,
      lastEntries: new Map(),
      indexFetches: new Map(),
      deletedHere: new Set(),
      unheld: new Set(),
      former: [],
    };
    runtimes.set(folderId, rt);
    void refreshServing(rt);
    state.folders.push(rt.record);
    state.activeFolderId = folderId;
    saveState();
    joinTopic(topicOf(newDrive), { server: true });
    rediscover(topicOf(newDrive), newDrive);
    serveInvite(rt.record.invite!.code);
    watchDrive(newDrive, folderId, newDrive.key, "enroll");
    // The album's /folder.json names this phone's keyring, which members read their key from.
    await publishOwnKeyring(rt.record, newDrive);
    if (deps.seedOnEmpty && !kind) await seedSamplePhotos(newDrive);
    return rt;
  }

  /** Drops every outbox entry that is no longer a pending request. The outbox
   * is keyed by share key and lives on the identity drive, which every holder
   * of a pre-#195 album can read (its share key *is* the identity drive key),
   * so a stale entry hands them read access to another album. */
  function pruneJoinRequests(): Promise<void> {
    return outboxTurn("outbox", pruneOutbox);
  }

  async function pruneOutbox(): Promise<void> {
    const text = await readText(ownDrive, DRIVE_PATH_REQUESTS);
    if (!text) return;
    const file = parseRequestsFile(text);
    const entries = file?.requests ?? {};
    // The live runtime knows best; an album that failed to open this boot keeps
    // its persisted pending flag rather than losing its request.
    const pending = new Set(
      state.folders
        .filter((f) => {
          const live = runtimes.get(f.id)?.record ?? f;
          return live.role === "reader" && Boolean(live.pending);
        })
        .map((f) => f.shareKey),
    );
    for (const ask of state.asks) if (ask.status === "waiting") pending.add(`invite:${ask.code}`);
    const kept = Object.fromEntries(Object.entries(entries).filter(([key]) => pending.has(key)));
    if (file && Object.keys(kept).length === Object.keys(entries).length) return;
    try {
      await ownDrive.put(
        DRIVE_PATH_REQUESTS,
        Buffer.from(JSON.stringify({ version: 1, requests: kept })),
      );
    } catch (e) {
      console.error(`[justus] failed to prune join requests: ${errMsg(e)}`);
    }
  }

  /** Files (or re-files) this device's request to be enrolled in `rt`'s album
   * with its drive for that album, on the identity drive's outbox, and serves
   * that outbox on the album's topic so the Admin (`requests()`) can read it. */
  async function fileJoinRequest(rt: FolderRuntime, folderName: string) {
    rt.record.pending = true;
    const [fileErr] = await writeJoinRequest(joinPorts, {
      identityDrive: ownDrive,
      folderDrive: rt.folderDrive,
      shareKey: rt.record.shareKey,
      requesterKey: selfKeyOf(rt),
      requesterName: state.name,
      folderName,
    });
    if (fileErr) throw new Error(fileErr.message);
  }

  // --- Private sharing: invite codes, asks and answers. ---------------------

  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T | undefined> =>
    Promise.race([p, sleep(ms).then(() => undefined)]);
  let setupDone = false;

  function answerErr(where: string) {
    return (e: unknown) => log("error", { where: `answer.${where}`, err: errText(e) });
  }

  function newInviteCode(): string {
    return crypto.randomBytes(32).toString("hex");
  }

  /** Accepted asks whose album this phone can never open, by ask code. In memory only: a restart tries the join again. */
  const unopenableAsks = new Set<string>();

  /** Marks an accepted ask as one this phone cannot open; the web app learns it from one push. */
  function markUnopenable(code: string, { reason }: { reason: "plain" | "ownDrive" }) {
    if (unopenableAsks.has(code)) return;
    unopenableAsks.add(code);
    log("ask.cannotOpen", { code: short(code), reason });
    deps.onChanged({ cause: "ask", code });
  }

  /** Known before the two phones ever meet: a phone's protocol never goes down. */
  function isLinkNewer(ask: AskRecord): boolean {
    const own = deps.peerProtocol ?? PEER_PROTOCOL;
    return ask.status === "waiting" && (ask.linkProtocol ?? own) > own;
  }

  function askSummary(a: AskRecord): AskSummary {
    const status = a.status === "declined" || a.status === "linkOff" ? a.status : "waiting";
    const accepted = unopenableAsks.has(a.code) ? "cannotOpen" : "gettingAlbum";
    return {
      code: a.code,
      owner: a.owner,
      albumName: a.names?.album ?? "",
      ownerName: a.names?.owner ?? "",
      ...(a.linkAlbum ? { linkAlbum: a.linkAlbum } : {}),
      askedAt: a.askedAt,
      status,
      ...(a.status === "accepted" ? { accepted } : {}),
      ...(status === "linkOff" && a.why ? { why: a.why } : {}),
      ...(a.linkEnd === undefined ? {} : { linkEnd: a.linkEnd }),
      ...(a.closed ? { closed: true } : {}),
      ...(a.declinedEarlier ? { declinedEarlier: true } : {}),
      ...(a.keepAll ? { keepAll: a.keepAll } : {}),
      checkCode: checkCode(ownDrive.key, crypto),
      ...(status === "waiting" && (versionGaps.has(a.owner) || isLinkNewer(a))
        ? { whoMustUpdate: "you" as const }
        : {}),
    };
  }

  /** The Admin and their helper serve an album's invite topic; a link holder meets nobody else. */
  function serveInvite(code: string) {
    const topic = inviteTopic(code, crypto);
    joinTopic(topic, { server: true });
    whenClean(() => network.findPeers(hex(topic), () => false, { drive: code }));
  }

  /** A turned-off link keeps its topic (announce only), so a joiner who asked
   * through it can still be told it no longer works. */
  function serveRetiredInvites(record: FolderRecord) {
    for (const code of record.retiredInvites ?? []) {
      joinTopic(inviteTopic(code, crypto), { server: true });
    }
  }

  /** Joins the ask drive's topic without opening the drive: it stays empty until the album key comes. */
  async function serveAskTopic(code: string): Promise<void> {
    const askKey = await deps.drives.keyOf(`ask/${code}`);
    askDriveKeys.set(code, askKey);
    whenClean(() => network.join(deps.drives.discoveryKeyOf(askKey), { server: true }));
  }

  /** The joiner serves the same topic until its owner connects. */
  async function watchInvite(ask: AskRecord) {
    const topic = inviteTopic(ask.code, crypto);
    joinTopic(topic, { server: true });
    whenClean(() =>
      network.findPeers(
        hex(topic),
        () =>
          ask.status !== "waiting" || [...conns.values()].some((c) => c.identityKey === ask.owner),
        { drive: ask.code },
      ),
    );
  }

  /** This phone's ask through `code` is over. A phone that was just let in can be the helper for the same link already. */
  function leaveAskTopic(code: string) {
    if (!helper.serves(code)) leaveTopic(hex(inviteTopic(code, crypto)));
  }

  async function fileAsk(
    code: string,
    owner: string,
    names: { album: string; owner: string } | undefined,
    replaces?: string,
    link: {
      linkEnd?: number;
      linkProtocol?: number;
      linkAlbum?: string;
      keepAll?: KeepAllChoice;
      /** Counts only for a code this phone has no ask for yet. */
      firstKeepAll?: KeepAllChoice;
    } = {},
  ): Promise<EitherResult<{ ask: AskSummary }>> {
    try {
      await serveAskTopic(code);
      const end = validLinkEnd(link.linkEnd);
      const linkProtocol = validLinkProtocol(link.linkProtocol);
      const before = state.asks.find((a) => a.code === code);
      // A new link's name wins; asking again through the same link keeps the saved one.
      const linkAlbum = peerName(link.linkAlbum, "") || before?.linkAlbum || "";
      // The Admin's phone already named this album: the link's name must not stand in for it again.
      const heardNames = names ?? (before?.owner === owner ? before.names : undefined);
      // Absent: asking again keeps the earlier choice.
      const keepAll = link.keepAll ?? (before ? before.keepAll : link.firstKeepAll);
      // `askIsFiled` tells two asks through the same code apart by their time.
      const now = Math.max(Date.now(), (before?.askedAt ?? 0) + 1);
      const ask = newInviteAsk({ code, owner, now });
      const filed: typeof ask & { keepAll?: AskSummary["keepAll"] } = {
        ...ask,
        ...(before?.status === "declined" && before.linkEnd === end
          ? { declinedEarlier: true }
          : {}),
        ...(heardNames ? { names: heardNames } : {}),
        ...(replaces ? { replaces, replacedKey: runtimes.get(replaces)?.record.shareKey } : {}),
        ...(end === undefined ? {} : { linkEnd: end }),
        ...(linkProtocol === undefined ? {} : { linkProtocol }),
        // Kept even once the Admin's phone sent its own name: the screen compares the two.
        ...(linkAlbum === "" ? {} : { linkAlbum }),
      };
      const keepsAll = readKeepAll(keepAll);
      if (keepsAll) filed.keepAll = keepsAll;
      const asksBefore = state.asks;
      state.asks = [...asksBefore.filter((a) => a.code !== code), filed];
      const isSaved = saveState();
      // Once asked, the Admin stops offering the move: unsaved, a restart would leave this phone on the old album for good.
      if (replaces !== undefined && !isSaved) {
        state.asks = asksBefore;
        return err(ErrorCode.HOST_ERROR, "Cannot save the request to follow the album");
      }
      await watchInvite(filed);
      deps.onChanged({ cause: "ask", code });
      void sendAsk(filed);
      helper.wantCards();
      return ok({ ask: askSummary(filed) });
    } catch (e) {
      return err(ErrorCode.HOST_ERROR, `Cannot send the request: ${errMsg(e)}`);
    }
  }

  /** Whether the outbox already holds this ask (the same ask time, so an
   * earlier ask through the same code does not count). A sealed ask counts only
   * when sealed to the owner it names now; any entry counts for a placeholder. */
  async function askIsFiled(ask: AskRecord, kind: "sealed" | "placeholder"): Promise<boolean> {
    const text = await readText(ownDrive, DRIVE_PATH_REQUESTS);
    const entry = (text ? parseRequestsFile(text) : undefined)?.requests[`invite:${ask.code}`];
    if (entry?.requestedAt !== ask.askedAt) return false;
    if (kind === "placeholder") return true;
    return entry.sealedKey !== undefined && (ask.sealedFor ?? ask.owner) === ask.owner;
  }

  /** Seals the ask drive's key to the Admin's phone and files it in the outbox.
   * Stops quietly when the ask is over, already filed, or the Admin's sealing
   * key is not known yet: the Admin's next connection tries again. */
  async function sendAsk({ code, owner, linkEnd }: AskRecord): Promise<void> {
    try {
      const waiting = () => state.asks.find((a) => a.code === code && a.status === "waiting");
      const deadline = Date.now() + 5_000;
      const text = await withTimeout(
        openPeerOutbox(owner).then(async (outbox) => {
          // The file may not have replicated yet: wait for it, but only until the timeout.
          while (!closed && Date.now() < deadline) {
            // A phone that holds this drive but hangs must not keep the local copy from being read.
            await withTimeout(
              outbox.update().catch(() => undefined),
              1_000,
            );
            const device = await readText(outbox, DRIVE_PATH_DEVICE, { timeout: 1_000 });
            if (device !== null) return device;
            await sleep(100);
          }
          return null;
        }),
        5_000,
      ).catch(() => null);
      const boxKey = boxKeyOf(text ?? null);
      if (!boxKey) {
        log("ask.unsealed", {
          code: short(code),
          reason: text ? "no-box-key" : "unreachable",
        });
        // A placeholder lets a phone that took the code over find the ask.
        await outboxTurn("outbox", async () => {
          const ask = waiting();
          if (!ask || (await askIsFiled(ask, "placeholder"))) return;
          const [fileErr] = await fileInviteAsk(ownDrive, {
            code,
            requesterName: state.name,
            requestedAt: ask.askedAt,
            log,
          });
          if (fileErr) log("error", { where: "ask.file", err: fileErr.message });
          else log("ask.filed", { code: short(code), sealed: false });
        });
        return;
      }
      await fileSealedAsk({ code, owner, linkEnd }, { boxKey });
    } catch (e) {
      log("error", { where: "ask.send", err: errMsg(e) });
    }
  }

  interface FileSealedOptions {
    /** The key the Admin's phone opens asks with. */
    boxKey: string;
  }

  /** Files a waiting ask in the outbox, its drive sealed to the Admin. Nothing when it is over or filed already. */
  async function fileSealedAsk(
    { code, owner, linkEnd }: Pick<AskRecord, "code" | "owner" | "linkEnd">,
    options: FileSealedOptions,
  ): Promise<void> {
    try {
      const askKey = await deps.drives.keyOf(`ask/${code}`);
      const [sealErr, sealedKey] = deps.drives.sealFor(
        options.boxKey,
        sealedAskBytes({
          key: askKey,
          identity: ownDrive.key,
          invite: code,
          ...(linkEnd !== undefined && { linkEnd }),
        }),
      );
      if (sealErr) {
        log("error", { where: "ask.seal", err: sealErr.message });
        return;
      }
      await outboxTurn("outbox", async () => {
        // Read again in the turn: a Cancel may have landed meanwhile, or an ask through another link, which sends its own.
        const ask = state.asks.find((a) => a.code === code && a.status === "waiting");
        const isSameLink = ask?.linkEnd === linkEnd;
        if (!ask || !isSameLink || (await askIsFiled(ask, "sealed"))) return;
        const [fileErr] = await fileInviteAsk(ownDrive, {
          sealedKey,
          code,
          requesterName: state.name,
          requestedAt: ask.askedAt,
          log,
        });
        if (fileErr) log("error", { where: "ask.file", err: fileErr.message });
        else {
          ask.sealedFor = owner;
          saveState();
          log("ask.filed", { code: short(code), sealed: true });
        }
      });
    } catch (e) {
      log("error", { where: "ask.send", err: errMsg(e) });
    }
  }

  /** The ask as this phone's outbox has it once it is sealed to `boxKey`, for a helper to keep; undefined when it is over. */
  async function askForHelper(
    { code, owner, askedAt }: WaitingAsk,
    options: FileSealedOptions,
  ): Promise<AskText | undefined> {
    const ask = state.asks.find((each) => each.code === code && each.askedAt === askedAt);
    if (ask === undefined) return undefined;
    await fileSealedAsk(ask, options);
    const text = await readText(ownDrive, DRIVE_PATH_REQUESTS);
    // After the read, so the version has what was read, also when another write came between.
    const outboxVersion = ownDrive.version();
    const entry = (text ? parseRequestsFile(text) : undefined)?.requests[`invite:${code}`];
    if (entry?.sealedKey === undefined || entry.requestedAt !== askedAt) return undefined;
    const [keyErr, xwingKey] = await deps.drives.xwingPublicKey();
    if (keyErr) {
      log("error", { where: "ask.helper", err: keyErr.message });
      return undefined;
    }
    const { sealedKey, requesterName } = entry;
    // The name as others read it: a longer one would only fill the ask.
    const name = peerName(requesterName, "");
    const filed = { code, askedAt, name, outboxVersion, sealedKey, xwingKey };
    return { v: 1, from: ownDrive.key, to: owner, ...filed };
  }

  /** `owner` is the Admin of the album whose share key has this discovery key, and this device a Collaborator in it or a computer of `owner`. */
  function isCollaboratorOf({ owner, album }: { owner: string; album: string }): boolean {
    return state.folders.some((saved) => {
      const record = runtimes.get(saved.id)?.record ?? saved;
      const { role, invite, lifecycle, notice, shareKey, endsAt } = record;
      const isGoing = lifecycle === "leaving" || lifecycle === "deleting" || endsAt !== undefined;
      const mayHelpIn = role === "member" || isComputerOf(owner);
      const isIn = mayHelpIn && !isGoing && notice?.kind !== "removed";
      return isIn && invite?.owner?.toLowerCase() === owner && discoveryKeyOf(shareKey) === album;
    });
  }

  /** This device has an album of the Admin `owner`, also while it waits to be on the lists of one that moved. */
  function hasAlbumOf(owner: string): boolean {
    return state.folders.some(({ role, invite, lifecycle, notice }) => {
      const isGoing = lifecycle === "leaving" || lifecycle === "deleting";
      if (role === "creator" || isGoing || notice?.kind === "removed") return false;
      return invite?.owner?.toLowerCase() === owner;
    });
  }

  /** Admin: `helper` is the one this phone named, and in the album with this code, also when its link was turned off since. */
  function mayRelayAsk({ code, helper: sender }: { code: string; helper: string }): boolean {
    const folderId = folderOfCode(code);
    if (folderId === undefined || !named.isHelper(sender)) return false;
    return albumsToHelp({ helper: sender }).some((album) => album.folderId === folderId);
  }

  /** The albums this phone is Admin of, as saved: also one that could not be opened this time, whose helper would drop its asks when it is not named. */
  function albumsAsAdmin(): FolderRecord[] {
    return state.folders.flatMap((saved) => {
      const record = runtimes.get(saved.id)?.record ?? saved;
      const { role, handover, lifecycle } = record;
      const isGoing = lifecycle === "leaving" || lifecycle === "deleting";
      return role === "creator" && !isHandedOn({ handover }) && !isGoing ? [record] : [];
    });
  }

  /** Admin: the album with this code, also when its link was turned off since. */
  function folderOfCode(code: string): string | undefined {
    return albumsAsAdmin().find(({ invite, retiredInvites = [] }) => {
      return invite?.code === code || retiredInvites.includes(code);
    })?.id;
  }

  interface HelperOptions {
    helper: string;
  }

  /** Admin: `helper` is a Viewer in the album, or becomes one. */
  function isViewerIn(record: FolderRecord, options: HelperOptions): boolean {
    const { helper: identity } = options;
    const { holders = {}, moving } = record;
    if (moving?.[identity]?.role === "reader") return true;
    if (standingsIn(record)[identity]?.seat?.role === "reader") return true;
    const viewers = Object.keys(runtimes.get(record.id)?.viewers ?? {});
    return viewers.some((key) => (holders[key] ?? presence.identities.get(key)) === identity);
  }

  /** Whether a new phone took its place. Its drives stay in the album, so it still stands there. */
  function isPhoneReplaced(identity: string): boolean {
    return newPhones.all().length > 0 && newPhones.phoneNow(identity) !== identity;
  }

  /** Admin: `helper` is this person's own computer, by their list and its word, which gets every album of theirs but one it was taken out of. */
  function isOwnComputerIn(record: FolderRecord, options: HelperOptions): boolean {
    const { helper: identity } = options;
    const { name = "unknown" } = standingsIn(record)[identity] ?? {};
    return isOwnComputer(identity) && !isOut(name);
  }

  /** Admin: the albums `helper` is a Collaborator in, and for a computer of this person all of them. One that moved counts at once under its new key: the helper drops the asks for an album it no longer hears of. */
  function albumsToHelp({ helper: identity }: HelperOptions): AlbumToHelp[] {
    if (isPhoneReplaced(identity) || whoseDevice(identity).isShutOut) return [];
    const albums = albumsAsAdmin().flatMap((record) => {
      const { id, shareKey, invite, moving } = record;
      if (invite === undefined) return [];
      // The saved standing: a helper is often there before this phone read its lists again.
      const isListed = standingsIn(record)[identity]?.name === "inAlbum";
      const isIn = isListed || isOwnComputerIn(record, { helper: identity });
      const isComing = moving?.[identity] !== undefined;
      if (isViewerIn(record, { helper: identity }) || (!isIn && !isComing)) return [];
      const album = discoveryKeyOf(shareKey);
      return [{ folderId: id, album, code: invite.code, isIn: isIn && !isComing }];
    });
    return albums.slice(0, MAX_HELPED_ALBUMS);
  }

  /** Admin: `helper` can add photos to an album of this phone, is a computer of this person, or may be on its way into one that moved. */
  function isInOwnAlbum({ helper: identity }: HelperOptions): boolean {
    if (isPhoneReplaced(identity) || whoseDevice(identity).isShutOut) return false;
    return albumsAsAdmin().some((record) => {
      if (isViewerIn(record, { helper: identity })) return false;
      if (isOwnComputerIn(record, { helper: identity })) return true;
      const standing = standingsIn(record)[identity]?.name;
      const isComing = record.moving?.[identity] !== undefined;
      const unknown = Object.values(record.movingUnknown ?? {});
      const mayCome = unknown.some(({ role }) => role === "member");
      return standing === "inAlbum" || standing === "lettingIn" || isComing || mayCome;
    });
  }

  /** Admin: this phone's last write to the album's lists and to its keyring; undefined while one is not known yet. A photo changes neither. */
  function albumVersionsOf(folderId: string): HeldVersions | undefined {
    const runtime = runtimes.get(folderId);
    const { listsWritten, folderDrive, record } = runtime ?? {};
    if (listsWritten === undefined || listsWritten.drive !== folderDrive) return undefined;
    const { version: listsVersion } = listsWritten;
    if (!record?.albumKeys?.length) return { listsVersion };
    const keyring = openAdminKeyrings.get(folderId);
    return keyring && { listsVersion, keyringVersion: keyring.version() };
  }

  /** Admin: finds out when this phone last wrote what a helper has to have of the album's own drive. */
  async function noteListsWritten(runtime: FolderRuntime): Promise<void> {
    const drive = runtime.folderDrive;
    const paths = [DRIVE_PATH_MEMBERS, DRIVE_PATH_VIEWERS, DRIVE_PATH_FOLDER];
    const versions = await Promise.all(paths.map((each) => drive.writtenAt(each)));
    if (runtime.folderDrive !== drive) return;
    const { listsWritten: before } = runtime;
    const known = before?.drive === drive ? before.version : 0;
    // Two looks can end in the other order.
    const version = Math.max(known, ...versions.map((each) => each ?? 0));
    if (version === known) return;
    runtime.listsWritten = { drive, version };
    named.versionsMayHaveChanged();
  }

  interface PlaceOptions {
    folderId: string;
    identity: string;
    key: string;
  }

  /** Admin: `identity` was let in with this drive. */
  function hasPlaceWith({ folderId, identity, key }: PlaceOptions): boolean {
    const record = runtimes.get(folderId)?.record;
    if (!record) return false;
    return record.holders?.[key] === identity || record.standings?.[identity]?.seat?.key === key;
  }

  /** A phone that was replaced, or a computer that was shut out, helps nobody. */
  function mayHelp(): boolean {
    return !isOutOfPlace() && !whoseDevice(ownDrive.key).isShutOut;
  }

  /** Helper: what of an album its askers would find here with the Admin's phone off. */
  async function albumHere(album: string): Promise<AlbumHere | undefined> {
    const runtime = runtimeOfAlbum(album);
    if (!runtime || runtime.locked) return undefined;
    const { record, folderDrive } = runtime;
    const [lists, keyring] = await Promise.all([
      listsHere(folderDrive).catch(() => undefined),
      keyringHere(record.keyring).catch(() => undefined),
    ]);
    if (lists === undefined) return undefined;
    const { listed, version: listsVersion } = lists;
    return { shareKey: record.shareKey, listed, listsVersion, ...(keyring && { keyring }) };
  }

  interface ListsHere {
    listed: Set<string>;
    version: number;
  }

  /** The drives on the album's lists as they are now; undefined while a part of them is not on this phone. */
  async function listsHere(drive: Drive): Promise<ListsHere | undefined> {
    await withTimeout(drive.update(), 2_000);
    // Before the read: what comes in between is news, and is looked at again.
    const version = drive.version();
    if ((await drive.fetchIndex({ timeoutMs: HANDED_ON_READ_MS })) === "timedOut") return undefined;
    const lists = await readServingLists(drive, {
      log,
      timeoutMs: HANDED_ON_READ_MS,
      before: undefined,
    });
    const limits = { timeoutMs: HANDED_ON_READ_MS, older: false } as const;
    const about = await drive.readSmall(DRIVE_PATH_FOLDER, MAX_PEER_JSON_BYTES, limits);
    if (!lists.areNewest || about === undefined) return undefined;
    return { listed: new Set([...(lists.members ?? []), ...(lists.viewers ?? [])]), version };
  }

  async function keyringHere(key: string | undefined): Promise<AlbumHere["keyring"]> {
    if (key === undefined) return undefined;
    const keyring = await followKeyring(key);
    await withTimeout(keyring.update(), 2_000);
    const version = keyring.version();
    const identities = await wholeKeyring(keyring, { timeoutMs: HANDED_ON_READ_MS });
    return identities && { key, identities, version };
  }

  interface AnswerInAlbum {
    album: string;
  }

  /** Helper: takes in the note of the asker in a yes, so this phone gives them the album. The letter is the Admin's word, so the asker need not show it themselves. True when they are in, and they can take the album from this device: the letter has its note, or it is a computer of the Admin, whose list of computers says so. */
  async function hearLetterNotes(letter: LetterText, options: AnswerInAlbum): Promise<boolean> {
    const { to: identity, answer } = letter;
    const runtime = runtimeOfAlbum(options.album);
    const admin = runtime?.record.invite?.owner;
    if (answer.answer !== "accepted" || !runtime || admin === undefined) return false;
    if (answer.note !== undefined) {
      await hearNote(runtime, { sender: identity, text: answer.note });
    }
    const isNoted = noteForHelper(letter, { admin })?.identity === ownDrive.key;
    const mayGive = isNoted || isComputerOf(admin);
    return mayGive && runtime.record.notes?.[identity]?.state === "in";
  }

  /** Whether this device is a computer of the person with this phone. */
  function isComputerOf(phone: string): boolean {
    const { person, isShutOut } = whoseDevice(ownDrive.key);
    return isSomebodysComputer() && !isShutOut && whoseDevice(phone).person === person;
  }

  interface SignedByOptions {
    admin: string;
  }

  /** The helper's note in a letter, when the Admin signed it for this album. */
  function noteForHelper(letter: LetterText, options: SignedByOptions): MembershipNote | undefined {
    const { answer, helperNote } = letter;
    if (answer.answer !== "accepted" || helperNote === undefined) return undefined;
    const [parseError, wire] = parseNote(helperNote);
    if (parseError || wire.state !== "in") return undefined;
    const [error] = receiveNote(wire, {
      album: { shareKey: answer.shareKey, admin: options.admin.toLowerCase(), notes: {} },
      sender: wire.identity,
      self: ownDrive.key,
      verify: verifyNote,
      discoveryKeyOf,
    });
    if (error) log("note.refused", { from: short(wire.identity), reason: error.message });
    return error ? undefined : wire;
  }

  /** Asker: the Admin's letter settles this phone's ask, as an answer from their own phone would. */
  async function takeLetterAnswer(letter: LetterText): Promise<boolean> {
    const { answer, answeredAt, askedAt, key } = letter;
    if (answer.answer === "handedOver") return false;
    if (key !== (await deps.drives.keyOf(`ask/${answer.code}`))) return false;
    const ask = state.asks.find((each) => each.code === answer.code && each.askedAt === askedAt);
    if (ask === undefined) return false;
    const { answeredAt: seenAt } = ask;
    // Let in by the Admin's own phone, or settled: no letter changes that.
    const isOpen = () => {
      const { status } = ask;
      return status === "waiting" || (status === "accepted" && ask.answeredAt !== undefined);
    };
    if (!isOpen()) return false;
    if (seenAt !== undefined && isOlderLetter(letter, { than: { askedAt, answeredAt: seenAt } })) {
      return false;
    }
    const isGood = noteForHelper(letter, { admin: ask.owner }) !== undefined;
    const helperNote = isGood ? letter.helperNote : undefined;
    if (helperNote !== undefined) ask.helperNote = helperNote;
    ask.answeredAt = answeredAt;
    const known = [...runtimes.values()].find(
      (rt) => answer.answer === "accepted" && rt.record.shareKey === answer.shareKey,
    );
    // Back in an album that is still here: its own record must know the helper too.
    if (known && helperNote !== undefined) {
      await hearSubjectNote(known, { text: helperNote });
      // A newer answer can have come meanwhile, or the ask was taken back.
      const isNewest = state.asks.includes(ask) && ask.answeredAt === answeredAt;
      if (!isNewest || !isOpen()) return false;
    }
    void settleAsk(ask, settledBy(answer)).catch(answerErr("letter"));
    // Until then only the helper has the answer: a restart would lose this one.
    await stateSaved();
    return true;
  }

  interface NoteTextOptions {
    text: string;
  }

  /** Takes in a note that somebody else than its subject brought, under the Admin's signature. */
  async function hearSubjectNote(runtime: FolderRuntime, options: NoteTextOptions): Promise<void> {
    const { text } = options;
    const [error, wire] = parseNote(text);
    if (!error) await hearNote(runtime, { sender: wire.identity, text });
  }

  /** Every connection of a peer this version talks with, and who they say they are. */
  function openConnections(): { conn: number; identity: string; isProven: boolean }[] {
    return Array.from(conns).flatMap(([conn, { identityKey, verifiedAs, refused }]) =>
      identityKey === undefined || refused
        ? []
        : [{ conn, identity: identityKey, isProven: verifiedAs === identityKey }],
    );
  }

  const helper = createHelperMessages({
    ownIdentity: () => ownDrive.key,
    sign: (message) => deps.drives.signAsIdentity(message),
    verify: (proof) => deps.drives.verifyIdentity(proof),
    connections: openConnections,
    provenIdentity: verifiedIdentity,
    send: (conn, message) => network.sendAnswer(conn, message),
    kept: createKeptJsonFile({
      dir: deps.storageDir,
      name: "helping.json",
      files: fs,
      paths: path,
      empty: NOT_HELPING,
      fromJson: helpingFromJson,
      toJson: helpingToJson,
    }),
    topicOf: (code) => hex(inviteTopic(code, crypto)),
    serveTopic: serveInvite,
    leaveTopic(code) {
      // This phone's own ask waits on the same topic.
      if (!state.asks.some((ask) => ask.code === code)) leaveTopic(hex(inviteTopic(code, crypto)));
    },
    isCollaborator: (asked) => mayHelp() && isCollaboratorOf(asked),
    hasAlbumOf: (owner) => mayHelp() && hasAlbumOf(owner),
    waitingAsks: () => state.asks.filter(({ status }) => status === "waiting"),
    answerableAsks: () =>
      state.asks.filter(({ status, answeredAt }) => {
        return status === "waiting" || (status === "accepted" && answeredAt !== undefined);
      }),
    takeAnswer: takeLetterAnswer,
    async xwingKey() {
      const [error, key] = await deps.drives.xwingPublicKey();
      return error ? undefined : key;
    },
    albumHere,
    hearNotes: hearLetterNotes,
    outCounterOf({ album, identity }) {
      const note = runtimeOfAlbum(album)?.record.notes?.[identity];
      return note?.state === "out" ? note.counter : undefined;
    },
    fileSealed: askForHelper,
    isMyHelper: (identity) => named.isHelper(identity),
    heardAskers: (askers, arrival) => named.heard(askers, arrival),
    mayRelay: mayRelayAsk,
    relayedChanged() {
      named.relayedChanged();
      announceRequestInbox();
    },
    now: () => Date.now(),
    log,
  });

  interface MeetingTopicOptions {
    hasPeer: () => boolean;
  }

  /** Joins a topic that is no drive's, and looks for somebody there until `hasPeer`. */
  function serveMeetingTopic(topic: string, options: MeetingTopicOptions): void {
    joinTopic(Buffer.from(topic, "hex"), { server: true });
    whenClean(() => network.findPeers(topic, options.hasPeer, { drive: topic }));
  }

  function leaveMeetingTopic(topic: string): void {
    // Held like the join before it, or that one would come after this.
    whenClean(() => leaveTopic(topic));
  }

  const friendLinks = createFriendLinkMessages({
    ownIdentity: () => ownDrive.key,
    ownName: () => state.name,
    digest: (text) => crypto.createHash("sha-256").update(text).digest("hex"),
    now: () => Date.now(),
    random: () => crypto.randomBytes(32).toString("hex"),
    connections: openConnections,
    provenIdentity: verifiedIdentity,
    send: (conn, message) => network.sendAnswer(conn, message),
    isResting: isOutOfPlace,
    kept: createKeptJsonFile({
      dir: deps.storageDir,
      name: "friend-links.json",
      files: fs,
      paths: path,
      empty: NO_FRIEND_LINKS,
      fromJson: (parsed) => friendLinksFromJson(parsed, { now: Date.now() }),
      toJson: friendLinksToJson,
    }),
    async addFriend(friend) {
      const isSaved = (await deps.addFriend?.(friend)) ?? false;
      if (!isSaved) return false;
      recheckPictures();
      computerAlbums.mayTellMore();
      return true;
    },
    isFriend: (identity) => deps.isFriend?.(identity) ?? false,
    friendCount: () => deps.friends?.().length ?? 0,
    isBlocked: isTheirsBlocked,
    identitiesOf: identitiesOfPerson,
    isShutOut: (identity) => whoseDevice(identity).isShutOut,
    personOf: (identity) => whoseDevice(identity).person,
    serveTopic: serveMeetingTopic,
    leaveTopic: leaveMeetingTopic,
    changed: () => deps.onChanged({ cause: "friend" }),
    log,
  });

  const startOver = createStartOver({ storageDir: deps.storageDir, files: fs, paths: path });

  function countAllAgain(): void {
    for (const runtime of runtimes.values()) tellLacking(runtime);
  }

  const deletedPhotosDir = path.join(deps.storageDir, "deleted-photos");
  const deletedPhotos = createDeletedPhotos({
    dir: deletedPhotosDir,
    kept: createKeptJsonFile({
      dir: deps.storageDir,
      name: "deleted-photos.json",
      files: fs,
      paths: path,
      empty: NO_KEPT_PHOTOS,
      fromJson: keptPhotosFromJson,
      toJson: keptPhotosToJson,
    }),
    files: fs,
    paths: path,
    digest: (text) => crypto.createHash("sha-256").update(text).digest("hex"),
    hashFile: (file) => hashFile(file, { fs, createHash: () => crypto.createHash("sha-256") }),
    hasRoom: (bytes) => (freeBytesIn(fs, deps.storageDir) ?? Infinity) >= bytes + SPARE_BYTES,
    writeFile: (source, to) => pumpToFile(source, to, undefined, fs),
    changed: () => deps.onChanged({ cause: "computers" }),
    now: () => Date.now(),
    log,
  });

  interface KeepOwnDeletedOptions {
    live: Drive;
    /** Every path that stays on the drive. */
    paths: ReadonlySet<string>;
    removed: RemovedFile["removed"];
  }

  /** Computer: puts aside what its person deleted, before its bytes go. False: not all of it could be written yet. */
  async function keepOwnDeleted(
    runtime: FolderRuntime,
    options: KeepOwnDeletedOptions,
  ): Promise<boolean> {
    const { live, paths, removed } = options;
    const { record } = runtime;
    const prefix = `${live.key}:`;
    const taken = Object.keys(removed).filter((key) => key.startsWith(prefix));
    const removedIds = new Set(taken.map((key) => key.slice(prefix.length)));
    const since = record.wholeVersions?.[live.key];
    const isAsBefore = since === undefined || since === live.version();
    if (isAsBefore && removedIds.size === 0) return true;
    const albumKey = driveAlbumKey(record, live.key);
    return deletedPhotos.keep({
      album: record.name,
      live,
      since,
      paths,
      removedIds,
      async openAt(version) {
        const options = { timeoutMs: 5_000, albumKey };
        const [error, drive] = await deps.drives.openAt(live.key, version, options);
        if (error) throw error;
        return drive;
      },
      release: (drive) => deps.drives.release(drive),
    });
  }

  /** What could not be put aside is tried again: the disk can have room by then. */
  const putAsideTimers = new Map<string, ReturnType<typeof setTimeout>>();
  function putAsideLater(runtime: FolderRuntime): void {
    const { id } = runtime.record;
    clearTimeout(putAsideTimers.get(id));
    function again(): void {
      putAsideTimers.delete(id);
      if (!closed) void dropIn(runtime);
    }
    putAsideTimers.set(id, setTimeout(again, PUT_ASIDE_AGAIN_MS));
  }

  const meetings = createKeptJsonFile({
    dir: deps.storageDir,
    name: "device-meetings.json",
    files: fs,
    paths: path,
    empty: NO_MEETINGS,
    fromJson: meetingsFromJson,
    toJson: meetingsToJson,
  });

  /** A new phone and the computer that named it, also after a no: it hears so there. */
  function isMetByNaming(identity: string): boolean {
    return newPhones.all().some(({ said }) => {
      const { phone, computer } = said;
      return (
        (phone === ownDrive.key && computer === identity) ||
        (computer === ownDrive.key && phone === identity)
      );
    });
  }

  /** New phone: the namings by which it stands for a lost one. */
  function ownNamings(): NewPhone[] {
    return newPhones.all().filter(({ said }) => said.phone === ownDrive.key);
  }

  /** New phone: whether it stands for a lost one, and nobody refused it. */
  function isStandIn(): boolean {
    return ownNamings().length > 0 && !newPhones.whose(ownDrive.key).isShutOut;
  }

  const phoneCodes = createNewPhoneCodes({
    ownIdentity: () => ownDrive.key,
    ownName: () => deps.computerName ?? "Computer",
    isOfPerson: () => {
      const isComputer = deps.isComputer === true && isSomebodysComputer();
      return isComputer && !newPhones.isLeftOut(ownDrive.key);
    },
    startOver,
    owner() {
      const { person, isShutOut } = devices.whose(ownDrive.key);
      const isTheirs = person !== ownDrive.key && !isShutOut;
      if (!isTheirs || newPhones.isLeftOut(ownDrive.key)) return undefined;
      return { person, name: meetings.load()[person]?.name ?? "" };
    },
    isUsed: () =>
      runtimes.size > 0 ||
      state.asks.length > 0 ||
      isSomebodysComputer() ||
      ownNamings().length > 0 ||
      computersOf(devices.trusted(), { person: ownDrive.key }).length > 0,
    digest: (text) => crypto.createHash("sha-256").update(text).digest("hex"),
    random: () => crypto.randomBytes(32).toString("hex"),
    sign: (message) => deps.drives.signAsIdentity(message),
    verify: (proof) => deps.drives.verifyIdentity(proof),
    devices,
    newPhones,
    meetings: () => meetings.load(),
    keepMeeting: (identity, meeting) => computers.keepMeeting(identity, meeting),
    tellAgain: (conn) => computerAlbums.tellAgain(conn),
    connections: openConnections,
    provenIdentity: verifiedIdentity,
    send: (conn, message) => network.sendAnswer(conn, message),
    serveTopic: serveMeetingTopic,
    leaveTopic: leaveMeetingTopic,
    shutOut: (computer) => computers.shutOut(computer),
    changed: () => deps.onChanged({ cause: "computers" }),
    now: () => Date.now(),
    log,
  });

  const computers = createComputerCodes({
    ownIdentity: () => ownDrive.key,
    ownName: () => deps.computerName ?? "Computer",
    personName: () => state.name,
    isComputer: deps.isComputer === true,
    digest: (text) => crypto.createHash("sha-256").update(text).digest("hex"),
    random: () => crypto.randomBytes(32).toString("hex"),
    sign: (message) => deps.drives.signAsIdentity(message),
    verify: (proof) => deps.drives.verifyIdentity(proof),
    devices,
    deletedPhotos: () => deletedPhotos.list().length,
    startOver: {
      isAsked: startOver.isAsked,
      ask() {
        startOver.ask();
        countAllAgain();
      },
      cancel() {
        startOver.cancel();
        countAllAgain();
      },
    },
    progressOf: (computer) => computerAlbums.progressOf(computer),
    isMetByNaming,
    isLeftOut: () => newPhones.isLeftOut(ownDrive.key),
    toCome: () => computersMove.toCome(),
    meetings,
    connections: openConnections,
    provenIdentity: verifiedIdentity,
    send: (conn, message) => network.sendAnswer(conn, message),
    serveTopic: serveMeetingTopic,
    leaveTopic: leaveMeetingTopic,
    changed: () => deps.onChanged({ cause: "computers" }),
    now: () => Date.now(),
    log,
  });

  const computerAlbums = createComputerAlbums({
    ownIdentity: () => ownDrive.key,
    devices,
    computers: () =>
      computersOf(devices.trusted(), { person: ownDrive.key }).map((c) => c.identity),
    connections: openConnections,
    provenIdentity: verifiedIdentity,
    send: (conn, message) => network.sendAnswer(conn, message),
    kept: createKeptJsonFile({
      dir: deps.storageDir,
      name: "computer-albums.json",
      files: fs,
      paths: path,
      empty: NO_GIVEN_ALBUMS,
      fromJson: givenAlbumsFromJson,
      toJson: givenAlbumsToJson,
    }),
    albums: albumsToGive,
    people: () => ({ name: state.name, friends: deps.friends?.() ?? [] }),
    personNamed: (person) => computers.personNamed(person),
    take: takeGivenAlbum,
    letGo: letGivenAlbumGo,
    newPhone: {
      isHere: isStandIn,
      isGiver(identity) {
        const isTheirs = ownNamings().some(({ said }) => {
          return newPhones.relationTo({ person: said.old, identity }) === "computer";
        });
        // This phone can have shut it out since.
        return isTheirs && !newPhones.whose(identity).isShutOut && isStandIn();
      },
      isTheirs(identity) {
        const { person, isShutOut } = newPhones.whose(identity);
        const isNamed = newPhones.stateOf(identity) !== undefined && person === ownPerson();
        return isNamed && !isShutOut && isSomebodysComputer();
      },
      mayNotDelete: (identity) => newPhones.mayNotDelete(identity),
      personName: () => ownerName(),
      friendsCame,
    },
    changed: () => deps.onChanged({ cause: "computers" }),
    log,
  });

  const computersMove = createComputersMove({
    ownIdentity: () => ownDrive.key,
    devices,
    replaced() {
      if (newPhones.stateOf(ownDrive.key)?.state !== "followed") return undefined;
      return ownNamings()[0]?.said;
    },
    listedBy: (phone) => newPhones.listedBy(phone),
    phoneNow: (phone) => newPhones.phoneNow(newPhones.whose(phone).person),
    giveWord: (person) => computers.followPhone(person),
    log,
  });

  /** Computer: what its person calls themselves. */
  function ownerName(): string {
    return meetings.load()[devices.whose(ownDrive.key).person]?.name ?? "";
  }

  /** New phone: the friends of the lost one are this phone's too. */
  async function friendsCame(friends: readonly NamedPerson[]): Promise<void> {
    const known = new Set((deps.friends?.() ?? []).map(({ identity }) => identity));
    for (const friend of friends) {
      if (known.has(friend.identity) || friend.identity === ownDrive.key) continue;
      await deps.addFriend?.(friend);
    }
    if (friends.length > 0) recheckPictures();
  }

  /** Phone: whether there are computers to tell is only known once this phone's own identity is. */
  async function tellFriendGone(friend: Pick<NamedPerson, "identity">): Promise<void> {
    await readyPromise;
    if (setupDone) computerAlbums.friendGone(friend);
  }

  /** Phone: what its person's computers need to have every album too. */
  function albumsToGive(): GivenAlbum[] {
    return [...runtimes.values()].flatMap((rt) => {
      const { record } = rt;
      const { id, name, role, shareKey, albumKeys = [], invite, lifecycle } = record;
      const admin = role === "creator" ? ownDrive.key : invite?.owner;
      const isGoing = lifecycle === "leaving" || lifecycle === "deleting";
      const isUnsettled = record.pending || record.moved || isGoing;
      if (admin === undefined || rt.locked) return [];
      // A computer passes nothing on, and an album this phone only asked for is not its person's yet.
      if (isUnsettled || isKeptForPerson(record)) return [];
      const note = ownNote(record);
      const adminDrive = adminKeyOf(rt);
      return [
        {
          id,
          name,
          shareKey,
          admin: admin.toLowerCase(),
          ...(adminDrive === shareKey ? {} : { adminDrive }),
          keys: albumKeys,
          ownDrive: selfKeyOf(rt),
          ...(note ? { note: wireTextOf(note, discoveryKeyOf) } : {}),
        },
      ];
    });
  }

  function runtimeGivenAs(
    album: Pick<GivenAlbum, "id" | "shareKey"> & Partial<Pick<GivenAlbum, "keys">>,
  ): FolderRuntime | undefined {
    const all = [...runtimes.values()];
    const { id, shareKey } = album;
    // A new phone has another id for an album that went on with new drives than the lost one had.
    const keyIds = new Set((album.keys ?? []).map((key) => key.id));
    return (
      all.find(({ record }) => record.shareKey === shareKey) ??
      all.find(({ record }) => record.givenAs === id) ??
      all.find(({ record }) => record.albumKeys?.some((key) => keyIds.has(key.id)))
    );
  }

  /** Computer: opens an album its person's phone gave it, or brings the one it has up to date. */
  function takeGivenAlbum(album: GivenAlbum): Promise<boolean> {
    return oneFollowPerAlbum(`given/${album.shareKey}`, async () => {
      const before = runtimeGivenAs(album);
      if (before?.record.shareKey === album.shareKey) {
        await refreshGivenAlbum(before, { album });
        return true;
      }
      // Said before the album went on with new drives, which it did here since.
      if (before && formerKeysOf(before.record).includes(album.shareKey)) return true;
      const [, note] = parseNote(album.note);
      // The person is out: nobody gives this computer the album, and it keeps an older one as it is.
      if (note?.state === "out") return true;
      // It has a place of its own there, and follows the album by itself.
      if (before && !before.record.ofPerson) return true;
      const person = ownPerson();
      const [error] = await joinAlbum(album.shareKey, album.name, {
        // No link brought it here. The code only names this device's own drive for it.
        invite: { code: newInviteCode(), owner: album.admin },
        selfNs: `computer/${album.shareKey}`,
        replaces: before?.record.id,
        adminDrive: album.adminDrive,
        albumKeys: [...album.keys],
        note: album.note,
        // A new phone fetches what is looked at, as any phone.
        ...(isSomebodysComputer() ? { keepAll: { mobileData: true } } : {}),
        given: { person, id: album.id, drive: album.ownDrive },
      });
      if (error) log("computer.albumWaits", { folder: short(album.id), why: error.message });
      else reviewAdmins();
      return !error;
    });
  }

  interface GivenOptions {
    album: GivenAlbum;
  }

  async function refreshGivenAlbum(rt: FolderRuntime, options: GivenOptions): Promise<void> {
    const { album } = options;
    const { record } = rt;
    if (album.keys.length > 0) storeAlbumKeys(record, [...album.keys]);
    // New phone, as Admin in the lost one's place: a computer still tells what that one gave it.
    if (record.takeovers && record.role === "creator") return;
    patchRecord(rt, { givenAs: album.id, personDrive: album.ownDrive });
    if (!record.ofPerson) {
      // It joined the old way, or it is the Admin's: it keeps its place, and now keeps every photo too.
      if (!isSomebodysComputer()) return;
      if (!record.keepAll) patchRecord(rt, { keepAll: { mobileData: true } });
      return keepSoon(rt);
    }
    if (album.note) await hearNote(rt, { sender: ownPerson(), text: album.note });
    await goOnForPerson(rt);
  }

  /** The person can be in an album again that this device put away. */
  async function goOnForPerson(rt: FolderRuntime): Promise<void> {
    const { record } = rt;
    const isPutAway = record.notice?.kind === "removed" || record.endsAt !== undefined;
    if (!isPutAway || isNotedOut(rt)) return;
    // The Admin deleted it, and the phone has not heard so.
    if (await readDeleteNote(rt.folderDrive, { log, timeoutMs: 2_000 })) return;
    // The person is in it again.
    patchRecord(rt, { notice: undefined, keptUntil: undefined, endsAt: undefined });
    await refreshMembersFor(rt);
    armFolderWatchers(rt);
    // The read above does not tell a note that is slow to come from none.
    void checkDeleteNote(rt, 2_000).catch(answerErr("deletedNote"));
    deps.onChanged({ cause: "enroll", folderId: record.id });
  }

  /** Computer: the person left or deleted the album. It stays as it is for 30 days, for who did not mean it. */
  function letGivenAlbumGo(album: Pick<GivenAlbum, "id" | "shareKey">): Promise<boolean> {
    // After one that is being opened, or it would open after the word that it is gone.
    return oneFollowPerAlbum(`given/${album.shareKey}`, async () => {
      const runtime = runtimeGivenAs(album);
      if (!runtime) return true;
      const { ofPerson, givenAs, endsAt, id } = runtime.record;
      // One that goes on under a new id, or in which this computer has a place of its own, stays.
      const isTheirs = ofPerson !== undefined && givenAs === album.id;
      if (!isTheirs || endsAt !== undefined) return true;
      await hearRemoved(runtime);
      const now = Date.now();
      patchRecord(runtime, { endsAt: now + GIVEN_ALBUM_KEPT_MS, countedAt: now });
      log("computer.albumEnds", { folder: short(id) });
      deps.onChanged({ cause: "enroll", folderId: id });
      return true;
    });
  }

  // --- A new phone's own drive in the albums of others. Decision in docs/adr/0011-a-lost-phone.md, rule 9. ---

  const albumPlaces = createAlbumPlaces({
    ownIdentity: () => ownDrive.key,
    connections: openConnections,
    provenIdentity: verifiedIdentity,
    send: (conn, message: AlbumPlaceMessage) => network.sendAnswer(conn, message),
    wanted: placesWanted,
    give: givePlace,
    log,
  });

  /** New phone: whether this device follows itself as the one that took the lost one's place. */
  function tookThePlace(): boolean {
    return newPhones.stateOf(ownDrive.key)?.state === "followed" && isStandIn();
  }

  /** New phone: the albums of others that it can only look at. */
  function placesWanted(): WantedPlace[] {
    if (!setupDone || !tookThePlace()) return [];
    return [...runtimes.values()].flatMap((rt) => {
      const { ofPerson, invite, notice, shareKey } = rt.record;
      const owner = invite?.owner?.toLowerCase();
      if (!ofPerson || !owner || rt.locked || notice?.kind === "removed") return [];
      // An album of the lost phone itself has nobody else to ask.
      if (whoseDevice(owner).person === ownPerson()) return [];
      const admin = newPhones.phoneNow(owner);
      return [{ admin, album: discoveryKeyOf(shareKey), drive: selfKeyOf(rt) }];
    });
  }

  /** New phone: the Admin's lists have its drive now, so the album is one like any other. */
  function takeOwnPlace(rt: FolderRuntime): void {
    const { ofPerson } = rt.record;
    if (!setupDone || !ofPerson || isSomebodysComputer() || !tookThePlace()) return;
    const { members = [], viewers = [] } = rt.servingLists ?? {};
    if (![...members, ...viewers].includes(selfKeyOf(rt))) return;
    patchRecord(rt, { ofPerson: undefined, asPerson: ofPerson });
    log("newPhone.placed", { folder: short(rt.record.id) });
    void refreshOwnPlace(rt).catch(answerErr("newPhone.placed"));
  }

  async function refreshOwnPlace(rt: FolderRuntime): Promise<void> {
    if (await upgradePendingRole(rt)) return;
    await refreshMembersFor(rt);
    deps.onChanged({ cause: "enroll", folderId: rt.record.id });
  }

  /** New phone: it was refused, so it can only look at what it has. */
  function giveOwnPlaceBack(rt: FolderRuntime): void {
    const { asPerson } = rt.record;
    if (!asPerson) return;
    patchRecord(rt, {
      ofPerson: asPerson,
      asPerson: undefined,
      role: "reader",
      driveKey: "",
      pending: false,
    });
    log("newPhone.placeLost", { folder: short(rt.record.id) });
    deps.onChanged({ cause: "enroll", folderId: rt.record.id });
  }

  /** Which new phones count is different now, or this device just started. */
  function settlePlaces(): void {
    if (!setupDone || closed) return;
    const isOut = newPhones.stateOf(ownDrive.key)?.state === "out";
    for (const rt of runtimes.values()) {
      if (isOut) giveOwnPlaceBack(rt);
      else takeOwnPlace(rt);
      void followOwnNote(rt).catch(answerErr("notes"));
      void dropRefusedPhones(rt).catch(answerErr("refusedPhone"));
    }
    albumPlaces.mayTellMore();
    albumPlaces.mayGive();
  }

  /** A note about another phone of the person can be here before this device knew that it is theirs. */
  async function followOwnNote(rt: FolderRuntime): Promise<void> {
    const { ofPerson, asPerson, notice, endsAt } = rt.record;
    if (ofPerson === undefined && asPerson === undefined) return;
    if (isNotedOut(rt)) return hearRemoved(rt);
    if (notice?.kind === "removed" && endsAt === undefined) await comeBack(rt);
  }

  /** The newest word is that this device's person is in the album. */
  async function comeBack(rt: FolderRuntime): Promise<void> {
    if (rt.record.ofPerson && rt.record.endsAt === undefined) await goOnForPerson(rt);
    // Also a new phone that only looked on: it can be let in with a drive of its own.
    if (!isKeptForPerson(rt.record)) await resumeReturn(rt);
  }

  interface MayTakePlaceOptions {
    phone: string;
  }

  /** Admin: whether the phone took the place of somebody who is in the album now, as this device decided by itself. */
  function mayTakePlace(rt: FolderRuntime, options: MayTakePlaceOptions): boolean {
    const { phone } = options;
    if (closed || !signsNotes(rt) || newPhones.stateOf(phone)?.state !== "followed") return false;
    const { person, isShutOut } = whoseDevice(phone);
    const isTheirs = !isShutOut && newPhones.phoneNow(person) === phone;
    if (!isTheirs || isDeviceBlocked(phone) || person === ownPerson()) return false;
    const album = servingAlbum(rt);
    if (!album) return false;
    return mayBeInAlbum(phone, { album: album.serving, isSomebodyUnknown: false });
  }

  /** Admin: puts the drive of a new phone on the list its person is on. False while it cannot, or may not. */
  async function givePlace(place: PlaceOfPhone): Promise<boolean> {
    const { phone, album, drive: key } = place;
    const rt = runtimeOfAlbum(album);
    if (!rt || !mayTakePlace(rt, { phone })) return false;
    const isInAnother = servingAlbums().some(({ shareKey, drives }) => {
      return shareKey !== rt.record.shareKey && drives.has(key);
    });
    if (isInAnother) return false;
    rt.askedDrives = new Set([...(rt.askedDrives ?? []), key]);
    try {
      const albumKey = driveAlbumKey(rt.record, key);
      const drive = await openDriveWithTopic(key, { server: false, albumKey });
      // Only a drive that says so itself, or a phone could name somebody else's.
      const holder = await holderOfOpened(drive).finally(() => deps.drives.release(drive));
      if (holder !== phone) return false;
      return await oneChangePerAlbum(rt.record.id, () => seatNewPhone(rt, place));
    } finally {
      rt.askedDrives.delete(key);
    }
  }

  async function holderOfOpened(drive: Drive): Promise<string | undefined> {
    return (await whenHeardOf(drive, { timeoutMs: 5_000 })) ? identityOfDrive(drive) : undefined;
  }

  /** Runs inside `oneChangePerAlbum`. */
  async function seatNewPhone(rt: FolderRuntime, place: PlaceOfPhone): Promise<boolean> {
    const { phone, drive: key } = place;
    await refreshViewers(rt);
    const registry = await readRegistryIn(rt.folderDrive);
    if (!mayTakePlace(rt, { phone })) return false;
    const { person } = whoseDevice(phone);
    const { members } = registry;
    const listed = [...Object.values(members), ...Object.values(rt.viewers)];
    // One drive for each phone.
    if (listed.some((each) => holderOfDrive(rt, { key: each.key }) === phone)) return true;
    const isTheirs = (each: { key: string }) => personOfDrive(rt, { key: each.key }) === person;
    const before = Object.values(members).find(isTheirs) ?? listed.find(isTheirs);
    if (before === undefined) return false;
    // As they were let in, so that nobody is told of somebody new.
    const [error] = await listLike(rt, { key, like: before.key });
    if (error) {
      log("error", { where: "newPhone.seat", folder: short(rt.record.id), err: error.message });
      return error.kind === "already-enrolled";
    }
    presence.identities.set(key, phone);
    await refreshMembersFor(rt);
    await keepAccepted(rt, { key, identity: phone });
    log("newPhone.seated", { folder: short(rt.record.id), phone: short(phone) });
    deps.onChanged({ cause: "enroll", folderId: rt.record.id, memberKey: key });
    return true;
  }

  /** Whether the drive holds its person's "I left". */
  async function saysLeft(rt: FolderRuntime, options: DriveKeyOptions): Promise<boolean> {
    const { key } = options;
    const drive = await openDriveWithTopic(key, {
      server: false,
      albumKey: driveAlbumKey(rt.record, key),
    });
    const note = await readLeftNote(drive, { log, timeoutMs: 2_000 }).finally(() =>
      deps.drives.release(drive),
    );
    // An unread one is no leave: a note from before they are listed again takes nobody out.
    return note.kind === "left";
  }

  /**
   * Admin: a new phone was let in again after a Remove, and with it the drives of the phones it stands for: they
   * have the person's earlier photos. Runs inside `oneChangePerAlbum`.
   */
  async function listEarlierDrives(rt: FolderRuntime, options: AcceptedPerson): Promise<void> {
    const { identity: phone, key: newKey } = options;
    if (newPhones.stateOf(phone)?.state !== "followed" || whoseDevice(phone).isShutOut) return;
    const removed = await readPeople(rt.folderDrive, { log });
    let isListed = false;
    for (const { key, identity } of earlierDrivesOf(removed, { phone, personOf: personOnLists })) {
      if (newPhones.refused().has(identity)) continue;
      // Somebody who left is on that list too, and their old drive says so: listed again, it would take them out.
      if (await saysLeft(rt, { key })) continue;
      const [error] = await listLike(rt, { key, like: newKey });
      // Listed before this phone was stopped: the rest is still to do.
      if (error && error.kind !== "already-enrolled") {
        log("error", {
          where: "newPhone.earlier",
          folder: short(rt.record.id),
          err: error.message,
        });
        continue;
      }
      await dropRemovedPerson(rt.folderDrive, { key, identity, log });
      await forgetFormer(rt, { key, identity });
      await writeNote(rt, (album) =>
        claimOwed(album, { identity, state: "in", now: Date.now(), verify: verifyNote }),
      );
      isListed = true;
    }
    if (isListed) await refreshMembersFor(rt);
  }

  interface ListLikeOptions {
    key: string;
    /** A drive on the lists: the other one gets its name and colour, on the same list. */
    like: string;
  }

  /** Admin: puts a drive on the list that another one of the same person is on. */
  async function listLike(rt: FolderRuntime, options: ListLikeOptions) {
    const { key, like } = options;
    await refreshViewers(rt);
    const registry = await readRegistryIn(rt.folderDrive);
    const before = registry.members[like] ?? rt.viewers[like];
    const seat = {
      registry,
      requesterKey: key,
      requests: [],
      joinedAs: before?.name,
      addedAt: before?.addedAt,
      color: before?.color ?? pickColor(takenColors(registry, rt.viewers, []), undefined),
    };
    const viewers = { version: 1, viewers: rt.viewers } as const;
    return registry.members[like]
      ? acceptJoinRequest(rt.folderDrive, seat)
      : seatViewer(rt.folderDrive, { ...seat, viewers });
  }

  /** Admin: a new phone that was refused is off the lists. The person's other drives stay. */
  async function dropRefusedPhones(rt: FolderRuntime): Promise<void> {
    const { members = [], viewers = [] } = rt.servingLists ?? {};
    const refused = [...members, ...viewers].filter(isRefusedDrive);
    if (!setupDone || !signsNotes(rt) || refused.length === 0) return;
    await oneChangePerAlbum(rt.record.id, async () => {
      let isChanged = false;
      for (const key of refused) {
        // Refused still, now that it is this one's turn.
        if (closed || !signsNotes(rt) || !isRefusedDrive(key)) continue;
        const identity = holderOfDrive(rt, { key });
        await takePlaceOff(rt, { key });
        if ((await listedKeys(rt)).has(key)) continue;
        isChanged = true;
        // It joined by itself before, and could go on showing that it is in.
        const isNotedIn = identity !== undefined && rt.record.notes?.[identity]?.state === "in";
        if (isNotedIn) await writeOutNote(rt, { key, identity });
        log("newPhone.off", { folder: short(rt.record.id), key: short(key) });
      }
      if (!isChanged) return;
      await refreshMembersFor(rt);
      deps.onChanged({ cause: "enroll", folderId: rt.record.id });
    });
  }

  let endTimer: ReturnType<typeof setTimeout> | undefined;

  /** Computer: deletes the albums whose 30 days are over, now and every few hours. */
  function endGivenAlbums(): void {
    if (closed) return;
    clearTimeout(endTimer);
    endTimer = setTimeout(endGivenAlbums, END_ALBUMS_EVERY_MS);
    deletedPhotos.endOld();
    for (const rt of runtimes.values()) {
      const { endsAt, countedAt, ofPerson } = rt.record;
      if (ofPerson === undefined || endsAt === undefined) continue;
      const now = Date.now();
      const counted = countOn({ endsAt, countedAt }, { now });
      patchRecord(rt, counted);
      if (counted.endsAt <= now) void changeLifecycle(rt, "leave").catch(answerErr("computer.end"));
    }
  }

  const noHelperNotice = createKeptJsonFile({
    dir: deps.storageDir,
    name: "no-helper-notice.json",
    files: fs,
    paths: path,
    empty: NO_NOTICE,
    fromJson: noticeFromJson,
    toJson: noticeToJson,
  });

  /** Whether the Admin has to hear that no computer takes the requests, saved; an error when the disk refused. */
  function saveNoHelper(isDue: boolean): Error | null {
    if (noHelperNotice.load().isDue === isDue) return null;
    try {
      noHelperNotice.save({ isDue });
      return null;
    } catch (error: unknown) {
      log("error", { where: "noHelper.save", err: errText(error) });
      return error instanceof Error ? error : new Error(errText(error));
    }
  }

  function isNoHelperNews({ record }: FolderRuntime): boolean {
    if (record.role !== "creator" || !noHelperNotice.load().isDue) return false;
    return !named.hasHelper() && !isReplaced();
  }

  const named = createNamedHelper({
    ownIdentity: () => ownDrive.key,
    sign: (message) => deps.drives.signAsIdentity(message),
    boxPublicKey: () => deps.drives.boxPublicKey(),
    openSealed: (sealed) => deps.drives.openSealed(sealed),
    connections: openConnections,
    provenIdentity: verifiedIdentity,
    send: (conn, message) => network.sendAnswer(conn, message),
    kept: createKeptJsonFile({
      dir: deps.storageDir,
      name: "helper.json",
      files: fs,
      paths: path,
      empty: NO_HELPER,
      fromJson: choiceFromJson,
      toJson: choiceToJson,
    }),
    albums: albumsToHelp,
    isAround: isInOwnAlbum,
    relayed: () => helper.relayed(),
    endRelayed: (asks) => helper.endRelayed(asks),
    folderOf: folderOfCode,
    versionsOf: albumVersionsOf,
    isLetIn({ folderId, identity }) {
      return runtimes.get(folderId)?.record.answers?.[identity] === "accepted";
    },
    isBlocked: isTheirsBlocked,
    hasPlace: hasPlaceWith,
    deliver(identity) {
      acceptExpected(identity);
      void deliverAnswers(identity).catch(answerErr("deliver"));
    },
    helpEnds({ helper: identity }) {
      const isRefused = newPhones.refused().has(identity);
      if (isRefused || isPhoneReplaced(identity)) saveNoHelper(true);
    },
    helperChanged: () => helper.helperChanged(),
    summaryChanged(folderId) {
      for (const rt of runtimes.values()) {
        const { id, role } = rt.record;
        const isMeant = folderId === undefined ? role === "creator" : id === folderId;
        if (isMeant) deps.onChanged({ cause: "enroll", folderId: id });
      }
    },
    now: () => Date.now(),
    log,
  });

  /** Records (or with `undefined` takes back) the answer to `identity`'s ask. */
  function setAnswer(
    rt: FolderRuntime,
    identity: string,
    value: "accepted" | "declined" | undefined,
  ) {
    const next: Answers = { ...rt.record.answers };
    if (value) next[identity] = value;
    else delete next[identity];
    rt.record.answers = next;
    const persisted = state.folders.find((f) => f.id === rt.record.id);
    if (persisted) persisted.answers = next;
    for (const record of persisted ? [rt.record, persisted] : [rt.record]) {
      if (record.declinedAsks) {
        const { [identity]: _dropped, ...rest } = record.declinedAsks;
        record.declinedAsks = rest;
      }
      if (record.declines) {
        const { [identity]: _declined, ...rest } = record.declines;
        if (Object.keys(rest).length > 0) record.declines = rest;
        else delete record.declines;
      }
      if (record.heldAsks) {
        const { [identity]: _held, ...rest } = record.heldAsks;
        if (Object.keys(rest).length > 0) record.heldAsks = rest;
        else delete record.heldAsks;
      }
      // Another answer than the one in doubt. Taking that one back keeps the hold: the lists can still name them.
      if (!value) continue;
      const unsure = (record.unsureYeses ?? []).filter((each) => each !== identity);
      record.unsureYeses = unsure.length > 0 ? unsure : undefined;
    }
    const codes = [rt.record.invite?.code, ...(rt.record.retiredInvites ?? [])].filter(
      (code): code is string => typeof code === "string",
    );
    for (const c of conns.values()) {
      if (c.identityKey === identity) forgetSent(c.sent, codes);
    }
    if (value) named.answered({ folderId: rt.record.id, identity, answer: value });
    else named.tookBack({ folderId: rt.record.id, identity });
    saveState();
  }

  /** What an Accept clears for `identity`, kept so a rolled-back Accept can put it back. */
  function answerTrail(rt: FolderRuntime, identity: string) {
    return {
      answer: rt.record.answers?.[identity],
      decline: rt.record.declines?.[identity],
      declinedAsk: rt.record.declinedAsks?.[identity],
      held: rt.record.heldAsks?.[identity],
      isUnsure: isYesUnsure(rt, { identity }),
    };
  }

  /** Puts back what {@link answerTrail} took, once the Accept it belonged to failed. */
  function restoreAnswerTrail(
    rt: FolderRuntime,
    identity: string,
    trail: ReturnType<typeof answerTrail>,
  ) {
    const persisted = state.folders.find((f) => f.id === rt.record.id);
    for (const record of persisted ? [rt.record, persisted] : [rt.record]) {
      if (trail.answer) record.answers = { ...record.answers, [identity]: trail.answer };
      if (trail.decline) record.declines = { ...record.declines, [identity]: trail.decline };
      if (trail.declinedAsk !== undefined)
        record.declinedAsks = { ...record.declinedAsks, [identity]: trail.declinedAsk };
      if (trail.isUnsure) record.unsureYeses = [...(record.unsureYeses ?? []), identity];
      if (trail.held) record.heldAsks = { ...record.heldAsks, [identity]: trail.held };
    }
    saveState();
  }

  /** Remembers which ask a "declined" answer closed, so a newer ask is a new request, and who was declined, for the declined line. */
  function rememberDeclinedAsk(runtime: FolderRuntime, asked: FoundJoinRequest) {
    const persisted = state.folders.find((f) => f.id === runtime.record.id);
    const now = Date.now();
    for (const record of persisted ? [runtime.record, persisted] : [runtime.record]) {
      record.declinedAsks = { ...record.declinedAsks, [asked.identity]: asked.request.requestedAt };
      const kept: Record<string, Decline> = {};
      for (const [other, decline] of Object.entries(record.declines ?? {})) {
        if (now - decline.at < DECLINE_SHOWN_MS) kept[other] = decline;
      }
      // The person declined nobody they blocked.
      if (!isTheirsBlocked(asked.identity)) {
        kept[asked.identity] = {
          requesterKey: asked.request.requesterKey,
          name: asked.request.requesterName,
          at: now,
          ...(asked.linkEnd !== undefined && { linkEnd: asked.linkEnd }),
        };
      }
      record.declines = kept;
    }
    saveState();
  }

  const verifying = new Map<number, Promise<string | undefined>>();

  /** The identity drive key behind connection `connId`, once proven: the
   * greeting only *claims* it, so the claimed drive's `/device.json` must name
   * this connection's noise key. A restarted peer's file lags its new key, so
   * this retries for a few seconds. */
  function verifiedIdentity(connId: number): Promise<string | undefined> {
    let running = verifying.get(connId);
    if (!running) {
      running = verifyConn(connId).finally(() => verifying.delete(connId));
      verifying.set(connId, running);
    }
    return running;
  }

  async function verifyConn(connId: number): Promise<string | undefined> {
    const proven = await proveIdentity(
      (key) =>
        openPeerOutbox(key).then(
          (drive): OpenResult<Drive> => [null, drive],
          (e: unknown): OpenResult<Drive> => [e instanceof Error ? e : new Error(String(e)), null],
        ),
      {
        connId,
        conn: () => {
          const c = closed ? undefined : conns.get(connId);
          return c && { identity: c.identityKey, peerKey: c.noiseKey, verifiedAs: c.verifiedAs };
        },
        ownIdentity: ownDrive.key,
        attempts: 8,
        waitMs: 1_000,
        log,
      },
    );
    const c = conns.get(connId);
    const isNews = c !== undefined && proven !== undefined && c.verifiedAs !== proven;
    if (isNews && proven === c.identityKey) {
      c.verifiedAs = proven;
      computers.presenceChanged(proven);
      if (isOwnComputer(proven)) for (const rt of runtimes.values()) keepSoon(rt);
    }
    return proven;
  }

  /** Reads each ask's sealed entry in one pass: marks whether this phone can open it (a new Admin
   * only: others never ask) and adds the link end it carries, for asks through the current code
   * of an album this phone is Admin of. */
  async function withOpens(text: string, asked: AskedCode[]): Promise<AskedCode[]> {
    const taken = [...runtimes.values()].some((rt) => rt.record.handoverChains);
    const current = new Set(
      [...runtimes.values()].flatMap((rt) =>
        rt.record.role === "creator" && rt.record.invite ? [rt.record.invite.code] : [],
      ),
    );
    if (!taken && !asked.some((a) => current.has(a.code))) return asked;
    const entries = Object.values(parseRequestsFile(text)?.requests ?? {}) as unknown[];
    const out: AskedCode[] = [];
    for (const a of asked) {
      const wantsEnd = current.has(a.code);
      if (!taken && !wantsEnd) {
        out.push(a);
        continue;
      }
      const raw = entries.find(
        (e) => isTextJSON(e) && e.invite === a.code && e.requestedAt === a.requestedAt,
      );
      const sealed = isTextJSON(raw) && typeof raw.sealedKey === "string" ? raw.sealedKey : "";
      const [openErr, bytes] =
        sealed === "" ? [new Error("plain"), undefined] : await deps.drives.openSealed(sealed);
      const ask = taken ? { ...a, opens: !openErr } : a;
      const linkEnd = openErr || !wantsEnd ? undefined : parseSealedAsk(bytes);
      out.push(
        linkEnd?.invite === a.code && linkEnd.linkEnd !== undefined
          ? { ...ask, linkEnd: linkEnd.linkEnd }
          : ask,
      );
    }
    return out;
  }

  /** The outbox of `identity`, with what came through the helper. */
  async function asksTextOf(identity: string): Promise<string | null | undefined> {
    if (relayedOutbox(helper.relayed(), { identity }) !== undefined) return outboxOf(identity);
    const drive = await withTimeout(openPeerOutbox(identity), 5_000);
    if (!drive) return undefined;
    return withTimeout(readText(drive, DRIVE_PATH_REQUESTS, { timeout: 5_000 }), 5_000);
  }

  /** The device file as far as an ask through the helper tells it: the key for album keys of somebody who is off. */
  function relayedDeviceText(identity: string): string | undefined {
    const [newest] = helper
      .relayed()
      .flatMap(({ ask }) => (ask.from === identity ? [ask] : []))
      .sort((one, other) => other.askedAt - one.askedAt);
    return newest && JSON.stringify({ [DRIVE_FIELD_XWING]: newest.xwingKey });
  }

  /** The device file off their own drive, else what the helper brought. */
  async function deviceTextOf(identity: string): Promise<string | undefined> {
    const relayed = relayedDeviceText(identity);
    // Not met since the start: opening their drive would only wait for them.
    if (relayed !== undefined && !peerIdentities.has(identity)) return relayed;
    const drive = await withTimeout(openPeerOutbox(identity), 5_000);
    if (!drive) return relayed;
    await withTimeout(drive.update(), 2_000);
    return (await readText(drive, DRIVE_PATH_DEVICE, { timeout: 5_000 })) ?? relayed;
  }

  /** The codes `identity` asked through, read from its outbox; only when some
   * album here has turned a link off. */
  async function askedThrough(identity: string): Promise<AskedCode[]> {
    const mayOwe =
      [...runtimes.values()].some(
        (rt) =>
          rt.record.retiredInvites?.length || (rt.record.role === "creator" && rt.record.invite),
      ) || state.gone.some((g) => g.inviteCodes?.length);
    if (!mayOwe) return [];
    try {
      const text = await asksTextOf(identity);
      if (!text) return [];
      return await withOpens(text, invitesAsked(text));
    } catch (thrown: unknown) {
      log("error", { where: "answer.asked", err: errMsg(thrown) });
      return [];
    }
  }

  /** Late asks already pushed a linkOff this session, as identity:requestedAt. */
  const lateAskPushed = new Set<string>();
  interface DriveKeyOptions {
    key: string;
  }

  /** The album's saved holder counts too: after a start a drive's own device file may not be read yet. */
  function isBlockedIn(runtime: FolderRuntime, options: DriveKeyOptions): boolean {
    const { key } = options;
    const identity = presence.identities.get(key) ?? runtime.record.holders?.[key];
    if (identity === undefined) return false;
    // The photos of a phone that was lost stay when a new one takes its place, and those of a refused one go.
    const isShutOut = devices.whose(identity).isShutOut || newPhones.refused().has(identity);
    return isShutOut || isTheirsBlocked(identity);
  }

  /** Whether it is the drive of a new phone that was refused. */
  function isRefusedDrive(key: string): boolean {
    const refused = newPhones.refused();
    if (refused.size === 0) return false;
    const saved = state.folders.flatMap(({ holders }) => holders?.[key] ?? []);
    return [presence.identities.get(key) ?? saved, ...saved]
      .flat()
      .some((each) => refused.has(each));
  }

  /** Whose drive it is, in whichever album. */
  function holderAnywhere(drive: string): string | undefined {
    const saved = state.folders.flatMap(({ holders }) => holders?.[drive] ?? []);
    return presence.identities.get(drive) ?? saved[0];
  }

  function connectedIdentities(): Set<string> {
    const connected = new Set<string>();
    for (const c of conns.values()) {
      if (c.identityKey && !c.refused && c.identityKey !== ownDrive.key) {
        connected.add(c.identityKey);
      }
    }
    return connected;
  }

  /** Everybody an answer can reach now: who is here, and whose ask came through the helper. */
  function answerable(): Set<string> {
    return new Set([...connectedIdentities(), ...named.askers()]);
  }

  /** The longest the other answers wait for album keys to be sealed. */
  const SEAL_WAIT_MS = 15_000;

  /** Sends each answer owed to `identity` on every connection proven to be it. */
  async function deliverAnswers(identity: string, attempt = 0): Promise<void> {
    if (closed || !setupDone) return;
    const asked = await askedThrough(identity);
    const deleted = new Set(state.gone.flatMap((g) => g.inviteCodes ?? []));
    const unhandedRuntimes = [...runtimes.values()].filter((rt) => !isHandedOn(rt.record));
    const sealing = keysSealedFor(
      {
        deviceText: deviceTextOf,
        hasEntry: async (albumId, who) => {
          const record = runtimes.get(albumId)?.record;
          const newest = record?.albumKeys?.[0]?.id;
          // An entry sealed before the album's newest key is sealed again.
          if (!newest || record?.keyEntries?.[who.toLowerCase()] !== newest) return false;
          return hasKeyEntry(await adminKeyring(albumId), { identity: who });
        },
        // In turn with a move's switch of drives: an entry with the key before it, landing after the move's own, would keep this person from every new photo.
        writeEntry: (albumId, entry) =>
          onePhotoChange(albumId, async () => {
            const record = runtimes.get(albumId)?.record;
            // Their device file can take a while: removed or gone meanwhile, the key now in use is not theirs.
            if (record?.answers?.[identity] !== "accepted") {
              return [new Error("no longer in the album"), null];
            }
            const keys = record.albumKeys ?? [];
            const written = await writeKeyEntry(
              { keyring: await adminKeyring(albumId), drives: deps.drives },
              { ...entry, keys },
            );
            if (written[0] === null) {
              const newest = keys[0];
              if (newest) {
                noteKeyEntries(record, {
                  sealed: { [entry.identity]: newest.id },
                  dropped: [],
                });
              }
            }
            return written;
          }),
      },
      {
        albums: unhandedRuntimes.map((rt) => rt.record),
        identity,
        log,
      },
    );
    const sealedInTime = await withTimeout(sealing, SEAL_WAIT_MS);
    if (!sealedInTime) {
      // The accepted went unsent: a slow photo or video write in the album holds the turn. Sent once the keys are written.
      void sealing
        .then((late) => (late.size > 0 ? deliverAnswers(identity, attempt) : undefined))
        .catch(answerErr("deliver"));
    }
    const sealed = sealedInTime ?? new Set<string>();
    /**
     * The keyring key of each album whose keys were sealed to `identity`. An encrypted
     * album without one gets no keyring, so its accepted stays owed.
     */
    const keyringKeys = new Map<string, string>();
    const keyringEntries =
      (await withTimeout(
        Promise.all(
          [...sealed].map(async (id) => {
            const keyring = await adminKeyring(id).catch(() => undefined);
            return keyring ? ([id, keyring.key] as const) : undefined;
          }),
        ),
        15_000,
      )) ?? [];
    for (const entry of keyringEntries) {
      if (entry) keyringKeys.set(entry[0], entry[1]);
    }
    const noteTexts = await acceptNotes(identity);
    const owed = () => {
      const live = [...runtimes.values()].filter((rt) => !isHandedOn(rt.record));
      const albums = live.map((rt) => {
        const noted = { ...rt.record, note: noteTexts.get(rt.record.id) };
        const moved = rt.record.pastKeys?.length
          ? {
              ...noted,
              movedFrom: rt.record.pastKeys.map((k) => deps.drives.discoveryKeyOf(k)),
            }
          : noted;
        const key = keyringKeys.get(rt.record.id);
        if (!rt.record.albumKeys?.length || !key) return moved;
        return {
          ...moved,
          keySeal: { keyring: key, sealedTo: sealed.has(rt.record.id) ? [identity] : [] },
        };
      });
      const blocked = isTheirsBlocked(identity);
      const shown = albums.map((album) => {
        const isHeldBack = blocked || album.unsureYeses?.includes(identity);
        return isHeldBack ? withoutYesFor(album, { identity }) : album;
      });
      return handedOverFirst(shown, asked, [
        ...answersOwed(shown, identity, asked),
        ...receivedOwed(shown, identity, asked, state.name ?? ""),
        ...deletedAlbumAnswers(deleted, asked),
      ]);
    };
    const { retry } = await deliverOwed(
      {
        connections: () =>
          Array.from(conns, ([conn, c]) => ({ conn, identity: c.identityKey, sent: c.sent })),
        provenIdentity: verifiedIdentity,
        sendAnswer: (conn, message) => network.sendAnswer(conn, message),
      },
      { identity, owed, log },
    );
    await answerThroughHelper(identity, owed);
    if (retry && attempt < 5) {
      const timer = setTimeout(() => {
        retryTimers.delete(timer);
        void deliverAnswers(identity, attempt + 1).catch(answerErr("deliver"));
      }, 1_000);
      retryTimers.add(timer);
    }
  }

  /** Admin: the same answers as letters, for the asks that came through the helper. */
  async function answerThroughHelper(identity: string, owed: () => Answer[]): Promise<void> {
    const helperId = named.helperOf(identity);
    if (helperId === undefined) return;
    const helperNotes = await acceptNotes(helperId);
    await named.answer(identity, { answers: owed(), helperNotes });
  }

  /** The ask's album now has a new Admin: the ask follows, and is sealed to it. */
  function followNewAdmin(ask: AskRecord, owner: string) {
    // An ask saved before `sealedFor` existed was sealed to the owner it named.
    ask.sealedFor ??= ask.owner;
    ask.owner = owner;
    if (ask.names) ask.names = { album: ask.names.album, owner: "" };
    delete ask.declinedEarlier;
    log("answer.handedOver", { code: short(ask.code), owner: short(owner) });
    saveState();
    deps.onChanged({ cause: "ask", code: ask.code });
    void sendAsk(ask);
  }

  /** An answer arrived on connection `connId`. Only the owner named in the ask,
   * proven by {@link verifiedIdentity}, can settle it. */
  async function onAnswerMessage(connId: number, value: unknown): Promise<void> {
    const arrival = await arrivingAnswer(
      { provenIdentity: verifiedIdentity, verify: (p) => deps.drives.verifyIdentity(p) },
      {
        conn: connId,
        value,
        refused: !!conns.get(connId)?.refused,
        asks: () => state.asks,
      },
    );
    if (arrival.kind === "ignored") {
      if (arrival.reason !== "settled")
        log("answer.ignored", { conn: connId, reason: arrival.reason });
      return;
    }
    // Still waiting: the same answer can arrive twice before the first one counts.
    const ask = state.asks.find((a) => a.code === arrival.code && a.status === "waiting");
    if (!ask) return;
    if (arrival.kind === "handedOver") {
      followNewAdmin(ask, arrival.owner);
      return;
    }
    if (arrival.kind === "received") {
      log("answer.received", { conn: connId, code: short(ask.code) });
    }
    await settleAsk(ask, arrival);
  }

  /** The ask through `code` is answered: a helper that keeps it can forget it, once the answer is saved here. */
  function endAtHelper(code: string): void {
    void stateSaved()
      .then(() => helper.takeBack(code))
      .catch(answerErr("endAtHelper"));
  }

  /** The invite of the same Admin that the ask answers, while its card is here. */
  function offerBehind(ask: AskRecord): OfferSummary | undefined {
    return state.offers.find(({ code, owner }) => code === ask.code && owner === ask.owner);
  }

  /** The invite as the page shows it. */
  function shownOffer(offer: OfferSummary): OfferSummary {
    const isAsked = state.asks.some(
      (ask) => ask.status === "waiting" && offerBehind(ask) === offer,
    );
    return isAsked ? { ...offer, asked: true } : offer;
  }

  /** Makes of an ask what its Admin answered. */
  async function settleAsk(ask: AskRecord, arrival: SettledAsk): Promise<void> {
    if (arrival.kind === "received") {
      const names = { album: arrival.albumName, owner: arrival.ownerName };
      if (ask.names?.album === names.album && ask.names.owner === names.owner) return;
      ask.names = names;
      if (names.album !== "") {
        // A link-off row of the same owner and album is the dead link this ask replaces.
        state.asks = state.asks.filter(
          (a) =>
            !(
              a.status === "linkOff" &&
              a.owner === ask.owner &&
              a.code !== ask.code &&
              a.names?.album === names.album
            ),
        );
      }
      saveState();
      deps.onChanged({ cause: "ask", code: ask.code });
      return;
    }
    if (arrival.kind === "linkOff") {
      ask.status = "linkOff";
      if (arrival.why) ask.why = arrival.why;
      saveState();
      endAtHelper(ask.code);
      leaveAskTopic(ask.code);
      await pruneJoinRequests();
      deps.onChanged({
        cause: "ask",
        code: ask.code,
        answer: "linkOff",
        ...(arrival.why ? { why: arrival.why } : {}),
      });
      return;
    }
    if (arrival.kind === "declined") {
      // Somebody invited needs no yes: their Join waits, as it does while the Admin's phone is off.
      if (offerBehind(ask) !== undefined) {
        log("answer.ignored", { code: short(ask.code), reason: "invited" });
        return;
      }
      ask.status = "declined";
      saveState();
      endAtHelper(ask.code);
      leaveAskTopic(ask.code);
      await pruneJoinRequests();
      deps.onChanged({ cause: "ask", code: ask.code, answer: "declined" });
      return;
    }
    if (!ask.replaces) {
      const kept = [...runtimes.values()].find(
        (rt) =>
          rt.record.notice?.kind === "removed" &&
          rt.record.invite?.owner === ask.owner &&
          arrival.movedFrom.includes(deps.drives.discoveryKeyOf(rt.record.shareKey)),
      );
      if (kept) ask.replaces = kept.record.id;
    }
    ask.status = "accepted";
    ask.shareKey = arrival.shareKey;
    if (arrival.adminDrive) ask.adminDrive = arrival.adminDrive;
    if (arrival.keyring) ask.keyring = arrival.keyring;
    if (arrival.note) ask.note = arrival.note;
    unopenableAsks.delete(ask.code);
    saveState();
    deps.onChanged({ cause: "ask", code: ask.code });
    await completeAccepted(ask);
  }

  async function openAdminKeyring(albumId: string): Promise<Drive> {
    const namespace = keyringNamespace(albumId);
    ownKeyringKeys.set(albumId, await deps.drives.keyOf(namespace));
    return deps.drives.openOwn(namespace);
  }

  /** This phone's keyring drive for an encrypted album it is Admin of. Opened once, then served to its members. */
  function adminKeyring(albumId: string): Promise<Drive> {
    let opening = adminKeyrings.get(albumId);
    if (!opening) {
      opening = openAdminKeyring(albumId).then((drive) => {
        joinTopic(topicOf(drive), { server: true });
        rediscover(topicOf(drive), drive);
        openAdminKeyrings.set(albumId, drive);
        drive.onChange(() => named.versionsMayHaveChanged());
        named.versionsMayHaveChanged();
        return drive;
      });
      // Unreachable this time: let a later call try again.
      opening.catch(() => adminKeyrings.delete(albumId));
      adminKeyrings.set(albumId, opening);
    }
    return opening;
  }

  /** The Admin's keyring drive this phone reads its album keys from. Opened once, then followed for changes. */
  function followKeyring(key: string): Promise<Drive> {
    let opening = memberKeyrings.get(key);
    if (!opening) {
      opening = openDriveWithTopic(key, { server: true }).then((drive) => {
        drive.onChange(() => void onKeyringChanged(key).catch(answerErr("keyring")));
        return drive;
      });
      // Unreachable this time: let a later call try again.
      opening.catch(() => memberKeyrings.delete(key));
      memberKeyrings.set(key, opening);
    }
    return opening;
  }

  /** The album keys this phone's entry in a keyring holds, or undefined when they cannot be read yet. Never logs the keys. */
  async function ownAlbumKeys(
    key: string,
    where: Record<string, string | undefined>,
  ): Promise<AlbumKey[] | undefined> {
    function unreadable(reason: string): undefined {
      log("albumKey.unreadable", { ...where, keyring: short(key), reason });
      return undefined;
    }
    const drive = await followKeyring(key).catch(() => undefined);
    if (!drive) return unreadable("unreachable");
    await withTimeout(drive.update(), 2_000);
    const [readErr, keys] = await readKeyEntry(
      { keyring: drive, drives: deps.drives },
      { identity: ownDrive.key, timeoutMs: 5_000 },
    );
    if (readErr) return unreadable("unopened");
    if (keys === undefined) return unreadable("missing");
    return keys;
  }

  interface KeyEntriesNote {
    /** Entries now sealed with the key id given, by identity. */
    sealed: Record<string, string>;
    /** Identities whose entries are no longer known to hold the newest key. */
    dropped: readonly string[];
  }

  /** Records which newest key each listed entry now holds (`sealed`) and forgets the entries in `dropped`, on the live and the saved record. */
  function noteKeyEntries(record: FolderRecord, options: KeyEntriesNote): void {
    const dropped = new Set(options.dropped.map((identity) => identity.toLowerCase()));
    const keyEntries: Record<string, string> = {};
    for (const [identity, keyId] of Object.entries({ ...record.keyEntries, ...options.sealed })) {
      if (!dropped.has(identity.toLowerCase())) keyEntries[identity.toLowerCase()] = keyId;
    }
    const next = Object.keys(keyEntries).length > 0 ? keyEntries : undefined;
    record.keyEntries = next;
    const saved = state.folders.find((f) => f.id === record.id);
    if (saved && saved !== record) saved.keyEntries = next;
    saveState();
  }

  /** The X-Wing key in `identity`'s device file, read from this phone's copy of their outbox; undefined when it cannot be read now. */
  async function peerXwingKey(identity: string): Promise<string | undefined> {
    const outbox = await withTimeout(
      openPeerOutbox(identity).catch(() => undefined),
      5_000,
    );
    const relayed = relayedDeviceText(identity);
    if (!outbox) return xwingKeyOf(relayed);
    return xwingKeyOf((await readText(outbox, DRIVE_PATH_DEVICE, { timeout: 1_000 })) ?? relayed);
  }

  /** An encrypted album's Admin names its own keyring in /folder.json, so members read their keys there. */
  async function publishOwnKeyring(record: FolderRecord, folderDrive: Drive): Promise<void> {
    const written = await writeFolderKeyring(folderDrive, {
      name: record.name,
      keyring: adminKeyring(record.id),
    });
    if (written[0]) {
      log("error", { where: "folderKeyring", folder: short(record.id), err: written[0].message });
    }
  }

  /** Takes the keyring that the album's /folder.json names, when it is one this phone does not follow yet, and merges its keys. */
  async function followFolderKeyring(rt: FolderRuntime, drive: Drive): Promise<void> {
    const keyring = parseFolderKeyring(
      (await readText(drive, DRIVE_PATH_FOLDER, { timeout: 2_000 })) ?? undefined,
    );
    if (keyring === undefined || keyring === rt.record.keyring) return;
    patchRecord(rt, { keyring });
    void refreshAlbumKeys(rt).catch(answerErr("keyring"));
  }

  /** Merges album keys this phone received into the record and saves them. Held keys stay first (albumKeys[0] opens this album's drives); unknown incoming keys follow. */
  function storeAlbumKeys(record: FolderRecord, keys: AlbumKey[]): void {
    const held = record.albumKeys ?? [];
    const heldIds = new Set(held.map((k) => k.id));
    const merged = parseAlbumKeys([...held, ...keys.filter((k) => !heldIds.has(k.id))]);
    if (JSON.stringify(merged) === JSON.stringify(held)) return;
    record.albumKeys = merged;
    if (merged.length > 0) record.damagedAlbumKeys = undefined;
    const saved = state.folders.find((f) => f.id === record.id);
    if (saved && saved !== record) {
      saved.albumKeys = merged;
      if (merged.length > 0) saved.damagedAlbumKeys = undefined;
    }
    saveState();
    log("albumKey.arrived", { folder: short(record.id), keys: merged.length });
  }

  /** A locked album refuses changes to its people and its handover: its key is missing. */
  function lockedRefusal(): EitherResult<never> {
    return err(PhotoError.INVALID_KEY, "This album is locked: its key is missing");
  }

  /** True when this phone cannot open the album: it holds no album key, and its keyring does not give one either. A key found in the keyring is stored. */
  async function lockedAtStart(record: FolderRecord): Promise<boolean> {
    if (!albumEncrypted(record) || albumKeyOf(record)) return false;
    if (record.role !== "creator" && record.keyring) {
      const keys = await withTimeout(
        ownAlbumKeys(record.keyring, { folder: short(record.id) }).catch(() => undefined),
        5_000,
      );
      if (keys) storeAlbumKeys(record, keys);
    }
    return !albumKeyOf(record);
  }

  /** Lists a locked album by its saved name: its drives read as empty and refuse writes, and nothing else runs for it until the next start. */
  async function listLockedAlbum(record: FolderRecord): Promise<void> {
    const key = record.adminChain?.at(-1) ?? record.shareKey;
    const folderDrive = lockedDrive({ key, discoveryKey: deps.drives.discoveryKeyOf(key) });
    let selfDrive = folderDrive;
    if (record.role !== "creator") {
      const selfKey = await deps.drives.keyOf(record.selfNs ?? "member/" + record.shareKey);
      selfDrive = lockedDrive({ key: selfKey, discoveryKey: deps.drives.discoveryKeyOf(selfKey) });
    }
    runtimes.set(record.id, {
      record: { ...record },
      folderDrive,
      selfDrive,
      locked: true,
      servingLists: NO_LISTS,
      memberDrives: new Map(),
      keptAt: new Map(),
      memberNameCache: new Map(),
      viewers: {},
      mounted: new Set(),
      watcherRemoves: new Set(),
      held: new Map(),
      heldBackfilled: false,
      listSeq: 0,
      lastEntries: new Map(),
      indexFetches: new Map(),
      deletedHere: new Set(),
      unheld: new Set(),
      former: [],
    });
    log("album.locked", { folder: short(record.id) });
  }

  async function refreshAlbumKeys(runtime: FolderRuntime): Promise<void> {
    if (runtime.record.role === "creator" || !runtime.record.keyring) return;
    const keys = await ownAlbumKeys(runtime.record.keyring, { folder: short(runtime.record.id) });
    if (keys) storeAlbumKeys(runtime.record, keys);
  }

  /** A keyring changed: accepted asks waiting on it join, and albums that read it take its keys. */
  async function onKeyringChanged(key: string): Promise<void> {
    for (const ask of state.asks) {
      if (ask.status === "accepted" && ask.keyring === key) {
        void completeAccepted(ask).catch(answerErr("complete"));
      }
    }
    const affected = [...runtimes.values()].filter((runtime) => runtime.record.keyring === key);
    const refreshes = affected.map((runtime) => refreshAlbumKeys(runtime));
    await Promise.all(refreshes);
    helper.albumsMayHaveChanged();
  }

  /** The keys to try for an album's share drive, newest first. */
  interface ConfirmedAlbumKeyOptions {
    keys: readonly AlbumKey[];
    /** Probe even a single key: the join follows a move, whose new drives must open with the move's key. */
    mustConfirm?: boolean;
  }

  /** How long a probe waits for the share drive to report data before it gives up for now. */
  const PROBE_WAIT_MS = 20_000;

  /** The key, among `keys`, that the album's share drive was made with: the one its `/folder.json` names.
   * A lone key is returned at once unless `mustConfirm` asks for a probe. Several keys are probed, newest
   * first; the probe drive that confirmed a key is returned open (`probe`) for the join to release.
   * Undefined while none can be confirmed (no data yet, or a stale list); the ask is tried again. */
  async function confirmedAlbumKey(
    shareKey: string,
    options: ConfirmedAlbumKeyOptions,
  ): Promise<{ albumKey: Uint8Array; probe?: Drive } | undefined> {
    const [onlyKey] = options.keys;
    const loneKey = options.keys.length === 1 ? onlyKey : undefined;
    if (loneKey && !options.mustConfirm) {
      return { albumKey: Buffer.from(loneKey.key, "hex") };
    }
    for (const candidate of options.keys) {
      const albumKey = Buffer.from(candidate.key, "hex");
      const drive = await openDriveWithTopic(shareKey, { server: false, albumKey }).catch(
        () => undefined,
      );
      if (!drive) continue;
      // A drive just opened has no length until a peer answers: wait for data, up to PROBE_WAIT_MS.
      const deadline = Date.now() + PROBE_WAIT_MS;
      while (drive.stats().length === 0 && Date.now() < deadline) {
        await withTimeout(
          drive.update().catch(() => undefined),
          2_000,
        );
        if (drive.stats().length === 0) await sleep(200);
      }
      if (drive.stats().length === 0) {
        await deps.drives.release(drive).catch(() => {});
        return undefined;
      }
      const text = await readText(drive, DRIVE_PATH_FOLDER, { timeout: 5_000 });
      if (parseFolderKeyId(text ?? undefined) === candidate.id) {
        return { albumKey, probe: drive };
      }
      await deps.drives.release(drive).catch(() => {});
    }
    return undefined;
  }

  /** One join at a time for each album being followed: two moves close together never swap its drives at once.
   * A read that never answers gives up its turn; `joinAlbum` refuses that join should it end after a newer one. */
  const oneFollowPerAlbum = oneAtATime({ turnMs: FOLLOW_TURN_MS });

  /** Albums whose drives a join is swapping right now, by local id. */
  const switching = new Set<string>();

  /** How many runs still bring this phone's own photos to an album's new drives, by local id. */
  const catchingUp = new Map<string, number>();

  /** Albums followed to new drives before the Admin's list there names this phone, by local id, and since when. Until it does, a Collaborator counts as a reader and the photos stay behind. */
  const awaitingEnrolment = new Map<string, number>();

  /** Counts a catch-up of the album from now until the returned function is called; calling that again does nothing. */
  function startCatchUp(folderId: string): () => void {
    catchingUp.set(folderId, (catchingUp.get(folderId) ?? 0) + 1);
    let isRunning = true;
    return () => {
      if (!isRunning) return;
      isRunning = false;
      const left = (catchingUp.get(folderId) ?? 1) - 1;
      if (left > 0) catchingUp.set(folderId, left);
      else catchingUp.delete(folderId);
    };
  }

  /** True while the album was just followed to new drives and this phone's own photos are not all there yet. False once this phone left it, was removed, may only look or waited too long to be named there: nothing is to be waited for then. */
  function isCatchingUp(folderId: string): boolean {
    if (switching.has(folderId)) return true;
    const rt = runtimes.get(folderId);
    if (!rt || !isStaying(rt)) return false;
    if (catchingUp.has(folderId)) return true;
    const since = awaitingEnrolment.get(folderId) ?? 0;
    const enrolmentWaitMs = deps.enrolmentWaitMs ?? FOLLOW_TURN_MS;
    return lacksEnrolment(folderId) && Date.now() - since < enrolmentWaitMs;
  }

  /** True while the Admin's list on the album's new drives does not name this phone, which was a Collaborator there. */
  function lacksEnrolment(folderId: string): boolean {
    const rt = runtimes.get(folderId);
    if (!rt || !isStaying(rt) || !awaitingEnrolment.has(folderId)) return false;
    return rt.viewers[selfKeyOf(rt)] === undefined;
  }

  /** Joins the album an accepted ask opened. A failure leaves the ask accepted:
   * the next boot, or the Admin's next connection, tries again. */
  function completeAccepted(ask: AskRecord): Promise<void> {
    return oneFollowPerAlbum(ask.replaces ?? ask.code, async () => {
      // A newer move this phone followed meanwhile answered this request: joining it now would go back to drives the Admin left.
      const isAnswered = !state.asks.some((other) => other.code === ask.code);
      if (!isAnswered) await joinAccepted(ask);
    });
  }

  /** A Remove came after this accept: its "out" note is newer than the "in" note the accept brought. */
  function isAcceptOver(ask: AskRecord): boolean {
    const known = [...runtimes.values()].find((rt) => rt.record.shareKey === ask.shareKey);
    return known !== undefined && ask.note !== undefined && isNotedOut(known);
  }

  /** An ask whose accept is over goes, so this person can ask through the same link again. */
  async function dropEndedAsk(ask: AskRecord): Promise<void> {
    const { code } = ask;
    state.asks = state.asks.filter((other) => other.code !== code);
    unopenableAsks.delete(code);
    saveState();
    leaveAskTopic(code);
    await pruneJoinRequests();
    deps.onChanged({ cause: "ask", code });
  }

  /**
   * The album follows the Admin's move through this ask: nobody made it, and dropping it would lose the move.
   * An ask can also name an album this phone was removed from, to bring it back: that one the person made, and
   * may take back.
   */
  function followsMove(ask: AskRecord): boolean {
    if (ask.replaces === undefined) return false;
    if (ask.replacedKey !== undefined) return true;
    // Before v1.1.0 a move did not save that key.
    const kept = runtimes.get(ask.replaces)?.record;
    return kept !== undefined && kept.notice?.kind !== "removed";
  }

  async function joinAccepted(ask: AskRecord): Promise<void> {
    if (!ask.shareKey || !setupDone) return;
    if (completing.has(ask.code)) {
      completeAgain.add(ask.code);
      return;
    }
    completing.add(ask.code);
    try {
      askDriveKeys.set(ask.code, await deps.drives.keyOf(`ask/${ask.code}`));
      // The old copy is still being deleted: joined now, the album would go with it.
      const copy = state.folders.find((f) => f.shareKey === ask.shareKey && isBeingDeleted(f));
      if (copy) await lifecycles.get(copy.id)?.settled();
      if (closed) return;
      const albumKeys = ask.keyring
        ? await ownAlbumKeys(ask.keyring, { code: short(ask.code) })
        : undefined;
      // An encrypted album joins only with its key: until it is read the ask waits; a change to the keyring, the Admin's next connection or the next start tries again.
      if (ask.keyring && !albumKeys) return;
      // An album that was encrypted never follows a move to a plain one.
      const replaced = ask.replaces ? runtimes.get(ask.replaces)?.record : undefined;
      const replacedEncrypted = Boolean(replaced?.albumKeys?.length);
      const movesToPlain = !ask.keyring && replacedEncrypted && replaced?.shareKey !== ask.shareKey;
      if (movesToPlain) {
        // Permanent: an accepted ask gets its keyring only once, from the Admin's arrival, so no retry brings one.
        log("albumKey.missing", { code: short(ask.code), reason: "plain" });
        markUnopenable(ask.code, { reason: "plain" });
        return;
      }
      // A list that has not reached the move yet names only the keys the replaced album already uses: wait for the new one.
      const replacedKey =
        replaced && replaced.shareKey !== ask.shareKey ? replaced.albumKeys?.[0]?.id : undefined;
      if (replacedKey !== undefined && albumKeys?.[0]?.id === replacedKey) {
        log("albumKey.stale", { code: short(ask.code) });
        return;
      }
      // The album is on this phone already: the note is kept before anything else is heard about it.
      const known = [...runtimes.values()].find((rt) => rt.record.shareKey === ask.shareKey);
      if (known && ask.note) await hearNote(known, { sender: ask.owner, text: ask.note });
      if (isAcceptOver(ask)) return await dropEndedAsk(ask);
      const joined = await joinAlbum(ask.shareKey, ask.names?.album, {
        invite: { code: ask.code, owner: ask.owner },
        selfNs: `ask/${ask.code}`,
        replaces: ask.replaces,
        adminDrive: ask.adminDrive,
        note: ask.note,
        helperNote: ask.helperNote,
        keepAll: ask.keepAll,
        ...(ask.keyring && albumKeys ? { keyring: ask.keyring, albumKeys } : {}),
      });
      if (joined[0]) {
        if (isAcceptOver(ask)) return await dropEndedAsk(ask);
        log("error", { where: "ask.join", code: short(ask.code), err: joined[0].message });
        return;
      }
      // Requests are kept in the order they were made, whatever the clock said: joining this move also answers the older ones for the same album, and a newer one now leaves the drives joined here.
      const position = state.asks.findIndex((other) => other.code === ask.code);
      const isSameAlbum = (other: AskRecord) =>
        ask.replaces !== undefined && other.replaces === ask.replaces;
      const done = state.asks.filter(
        (other, index) => other.code === ask.code || (isSameAlbum(other) && index < position),
      );
      for (const other of done) leaveAskTopic(other.code);
      state.asks = state.asks.filter((other) => !done.includes(other));
      const heldBefore = state.offers.length;
      state.offers = state.offers.filter((o) => !(o.code === ask.code && o.owner === ask.owner));
      saveState();
      for (const other of done) endAtHelper(other.code);
      if (state.offers.length !== heldBefore) deps.onChanged({ cause: "offer" });
      for (const other of done) unopenableAsks.delete(other.code);
      giveNotesToConnected();
      await pruneJoinRequests();
      const album = state.folders.find((f) => f.shareKey === ask.shareKey);
      deps.onChanged({ cause: "ask", code: ask.code, answer: "accepted", folderId: album?.id });
    } finally {
      completing.delete(ask.code);
      if (completeAgain.delete(ask.code) && !closed) {
        void completeAccepted(ask).catch(answerErr("complete"));
      }
    }
  }

  /** An Admin waiting for a friend's phone to answer an invite, by `identity:code`. */
  const offerWaiters = new Map<string, (reply: "seen" | "refused" | "declined") => void>();
  /** Invites taken back while they were being sent, by the same key. */
  const takenBackOffers = new Set<string>();
  /** Invites whose album is being read before they are sent, as folder:identity. */
  const offersStarting = new Set<string>();
  const invitePorts: InvitePorts = {
    connections: () => Array.from(conns, ([conn, c]) => ({ conn, identity: c.identityKey })),
    provenIdentity: (conn, { timeoutMs }) => withTimeout(verifiedIdentity(conn), timeoutMs),
    sendAnswer: (conn, message) => network.sendAnswer(conn, message),
  };

  /** A friend message arrived on connection `connId`. Only a connection proven
   * to belong to an identity ({@link verifiedIdentity}) can act as that identity. */
  async function onFriendMessage(connId: number, value: unknown): Promise<void> {
    if (conns.get(connId)?.refused)
      return log("friend.ignored", { conn: connId, reason: "version" });
    const holdMessage = parseHoldMessage(value);
    if (holdMessage) {
      const identity = await verifiedIdentity(connId);
      if (!identity) return log("friend.ignored", { conn: connId, reason: "unverified" });
      return holding.received(holdMessage, { conn: connId, identity });
    }
    const message = parseFriendMessage(value);
    if (!message) return log("friend.ignored", { conn: connId, reason: "malformed" });
    const sender = await verifiedIdentity(connId);
    if (!sender) return log("friend.ignored", { conn: connId, reason: "unverified" });
    if (message.kind === "offerSeen" || message.kind === "offerRefused") {
      const key = `${sender}:${message.code}`;
      if (message.kind === "offerSeen") moveSeen.add(key);
      settleOwed(sender, message.code, message.kind === "offerSeen");
      offerWaiters.get(key)?.(message.kind === "offerSeen" ? "seen" : "refused");
      return;
    }
    if (message.kind === "offerDeclined") {
      await onOfferDeclined({ connId, sender, code: message.code });
      return;
    }
    if (message.kind === "offerDeclinedSeen") {
      const before = state.declinedOffers.length;
      state.declinedOffers = state.declinedOffers.filter(
        (d) => !(d.code === message.code && d.owner === sender),
      );
      if (state.declinedOffers.length !== before) saveState();
      return;
    }
    if (message.kind === "offerWithdrawn") {
      unsureOffers = withoutUnsure(unsureOffers, { sender, code: message.code });
      const before = state.offers.length;
      state.offers = state.offers.filter((o) => !(o.code === message.code && o.owner === sender));
      if (state.offers.length !== before) {
        saveState();
        deps.onChanged({ cause: "offer" });
      }
      return;
    }
    if (message.kind === "copyDeletedSeen") {
      const before = state.gone.length;
      state.gone = state.gone.filter(
        (g) =>
          !(
            g.kind === "waitingForAdminToHearYouDeleted" &&
            g.admin === sender &&
            deps.drives.discoveryKeyOf(g.shareKey) === message.album
          ),
      );
      if (state.gone.length !== before) {
        saveState();
        log("copyDeleted.seen", { admin: short(sender) });
      }
      return;
    }
    if (message.kind === "copyDeleted") {
      await onCopyDeleted(connId, sender, message.album);
      return;
    }
    if (message.kind === "offerTaken") {
      void acceptOfferedFriend(sender).catch(answerErr("acceptOffered"));
      return;
    }
    if (message.kind === "handoverDone") return onHandoverDone(sender, message);
    if (message.kind === "membershipNote") return onMembershipNote(sender, message.note);
    if (isHelperMessage(message)) {
      // One that arrives while this phone starts waits: its albums are not here yet.
      await readyPromise;
      return helper.hear(message, { conn: connId, sender });
    }
    if (isFriendLinkMessage(message)) {
      await readyPromise;
      return friendLinks.hear(message, { conn: connId, sender });
    }
    if (isComputerCodeMessage(message)) {
      await readyPromise;
      return computers.hear(message, { conn: connId, sender });
    }
    if (isComputerAlbumMessage(message)) {
      await readyPromise;
      return computerAlbums.hear(message, { sender });
    }
    if (message.kind === "devices") {
      await readyPromise;
      return devices.hear(message, { sender });
    }
    if (isNewPhoneCodeMessage(message)) {
      await readyPromise;
      return phoneCodes.hear(message, { conn: connId, sender });
    }
    if (message.kind === "newPhone") {
      await readyPromise;
      return newPhones.hear(message, { sender });
    }
    if (message.kind === "newPhoneDrive") {
      await readyPromise;
      return albumPlaces.hear(message, { sender });
    }
    if (message.kind === "adminDrive") {
      await readyPromise;
      const { text, publicKey, signature } = message;
      return hearAdminWord({ text, publicKey, signature });
    }
    if (message.kind !== "offer") return;
    receiveOffer(connId, sender, message);
  }

  /** Admin: who still has a deleted album, without phones connected since the delete: those drop it at once. */
  function phonesOffStillToDrop(album: GoneRecord): string[] {
    const off: string[] = [];
    for (const [key, phone] of Object.entries(album.toDrop ?? {})) {
      if (!memberPresence(presence, key).connected) off.push(phone.name);
    }
    return off;
  }

  /** Admin: the person `identity` has dropped the album, so comes off its `toDrop`, also while it is still being deleted. */
  function markAlbumDropped(identity: string, album: string) {
    function isAlbum(shareKey: string) {
      return deps.drives.discoveryKeyOf(shareKey) === album;
    }
    const listed = state.gone.filter((gone) => gone.toDrop && isAlbum(gone.shareKey));
    for (const gone of listed) gone.toDrop = withoutDropped(gone.toDrop, identity);
    for (const rt of runtimes.values()) {
      if (rt.record.lifecycle !== "deleting" || !isAlbum(rt.record.shareKey)) continue;
      // Empty, not absent: absent means the list is not taken yet, and a restart would take it again.
      patchRecord(rt, { toDrop: withoutDropped(rt.record.toDrop, identity) ?? {} });
    }
    saveState();
    for (const gone of listed) deps.onChanged({ cause: "remove", folderId: gone.id });
  }

  /** Admin: a phone says it deleted its copy. Takes it off a deleted album's list; in a live album, marks a removed person as left. Answers once it has a final view. */
  async function onCopyDeleted(connId: number, sender: string, album: string): Promise<void> {
    if (!setupDone || closed) return;
    markAlbumDropped(sender, album);
    const results: string[] = [];
    for (const rt of runtimes.values()) {
      // A deleting album's drive is being cleared: nothing writes to it.
      if (rt.record.role !== "creator" || rt.record.lifecycle === "deleting") continue;
      const current = new Set<string>();
      for (const p of await albumPeople(rt)) {
        const identity = presence.identities.get(p.key);
        if (identity) current.add(identity);
      }
      for (const identity of Object.keys(rt.record.moving ?? {})) current.add(identity);
      const [markErr, result] = await markFormerLeft(
        rt.folderDrive,
        { identity: sender, album, current },
        log,
      );
      if (markErr) return log("copyDeleted.failed", { from: sender, err: markErr.message });
      results.push(result);
      if (result === "marked") {
        await refreshFormer(rt);
        log("copyDeleted.marked", { folder: rt.record.id, from: sender });
      }
    }
    log("copyDeleted.handled", { from: sender, result: results.join(",") || "no-album" });
    network.sendAnswer(connId, { kind: "copyDeletedSeen", album });
  }

  // --- Albums an earlier version handed to a new Admin (#824). No phone starts a handover any more. ---

  const advancing = new Set<string>();
  /** Albums that changed while their Admin was being followed: looked at once more after. */
  const advanceAgain = new Set<string>();

  // --- Membership notes: who the Admin says is in an album, signed. Rules in albums/keep-notes.ts. ---

  /** An album as the rules for its notes see it. */
  function noteAlbumOf(rt: FolderRuntime): NoteAlbum {
    const { shareKey, notes = {}, takeovers, adminWords: words } = rt.record;
    const admin = adminIdentityOf(rt.record);
    const before = adminsBefore(takeovers, { words, isFollowed: isFollowedAdmin });
    return {
      shareKey,
      notes,
      ...(admin === undefined ? {} : { admin }),
      ...(before.length === 0 ? {} : { adminsBefore: before }),
    };
  }

  function verifyNote(proof: IdentityProof): boolean {
    return deps.drives.verifyIdentity(proof);
  }

  function discoveryKeyOf(key: string): string {
    return deps.drives.discoveryKeyOf(key);
  }

  /** The takeovers with a note of the old Admin in them, as a no puts back what they knew. */
  function takeoversWith(rt: FolderRuntime, note: MembershipNote | undefined) {
    const { takeovers, shareKey, adminWords: words } = rt.record;
    if (!takeovers || note === undefined) return takeovers;
    return withOutBefore(takeovers, {
      note,
      words,
      isFollowed: isFollowedAdmin,
      isBy: (admin) =>
        note.state === "out" &&
        isByAdminBefore(note, {
          album: { shareKey, notes: {}, adminsBefore: [admin] },
          verify: verifyNote,
        }),
    });
  }

  interface KeepNotesOptions {
    notes: SavedNotes;
    /** Who the note that changed is about. */
    identity: string;
  }

  function keepNotes(rt: FolderRuntime, options: KeepNotesOptions): void {
    const { notes, identity } = options;
    const note = notes[identity];
    const known = standingsIn(rt.record);
    const standings = note
      ? tellPerson(known, {
          identity,
          news: { type: "noteHeard", payload: { says: note.state, counter: note.counter } },
        })
      : known;
    patchRecord(rt, { notes, standings, takeovers: takeoversWith(rt, note) });
    cutOffRemoved();
    servingMayHaveChanged(options.identity);
  }

  /** An album this phone is Admin of, open, and not on its way out. */
  function signsNotes(rt: FolderRuntime): boolean {
    const { role, handover, lifecycle } = rt.record;
    const isGoing = lifecycle === "leaving" || lifecycle === "deleting";
    return role === "creator" && !rt.locked && !isHandedOn({ handover }) && !isGoing;
  }

  /** Admin: signs and keeps the note `claimOf` asks for; no claim signs nothing. Asked again when the album's note about that person changed while this one was signed. */
  async function writeNote(
    rt: FolderRuntime,
    claimOf: (album: NoteAlbum) => MembershipClaim | undefined,
  ): Promise<OpenResult<MembershipNote | undefined>> {
    while (!closed) {
      const before = noteAlbumOf(rt);
      const claim = claimOf(before);
      if (claim === undefined) break;
      const { identity } = claim;
      const [error, note] = await makeNote(claim, {
        sign: (message) => deps.drives.signAsIdentity(message),
      });
      if (error) {
        log("error", { where: "writeNote", folder: short(rt.record.id), err: error.message });
        return [error, null];
      }
      const after = noteAlbumOf(rt);
      // Taken back while it was signed.
      if (claimOf(after) === undefined) break;
      const isSame =
        after.shareKey === before.shareKey && after.notes[identity] === before.notes[identity];
      if (!isSame) continue;
      keepNotes(rt, { notes: putNote(after.notes, note), identity });
      log("note.written", { folder: short(rt.record.id), who: short(identity), state: note.state });
      return [null, note];
    }
    return [null, undefined];
  }

  /** Admin: the album's notes name a person by their first phone, so a new phone that took its place there has none of its own. */
  function isNotedAsPerson(rt: FolderRuntime, options: { identity: string }): boolean {
    const { identity } = options;
    const { answers = {}, notes = {} } = rt.record;
    if (answers[identity] !== undefined || notes[identity] !== undefined) return false;
    return personOnLists(identity) !== identity;
  }

  interface ListedIdentitiesOptions {
    /** A drive that is about to go off the lists. */
    except?: string;
  }

  /** The proven identities behind the people an album lists now, as far as this phone knows them. */
  async function listedIdentities(
    rt: FolderRuntime,
    options: ListedIdentitiesOptions = {},
  ): Promise<string[]> {
    const people = (await albumPeople(rt)).filter(({ key }) => key !== options.except);
    return people.flatMap(({ key }) => presence.identities.get(key) ?? []);
  }

  /** Admin: the signed "out" of a Remove, handed to every phone connected. Nothing while nobody knows who they are: `learnRemoved` writes it then. Resolves to why it failed. */
  async function writeOutNote(
    rt: FolderRuntime,
    options: GoneOptions,
  ): Promise<string | undefined> {
    const { key, identity } = options;
    if (identity === undefined) return undefined;
    // Listed with another drive too: they are still in the album.
    if ((await listedIdentities(rt)).includes(identity)) return undefined;
    // An accept from before the Remove would sign them in again.
    setAnswer(rt, identity, undefined);
    const [error] = await writeNote(rt, (album) =>
      claimOwed(album, { identity, state: "out", now: Date.now(), verify: verifyNote }),
    );
    if (error) return error.message;
    dropUnsure(rt, { identity });
    const counter = rt.record.notes?.[identity]?.counter;
    if (counter === undefined) return undefined;
    const [listErr] = await noteOutCounter(rt.folderDrive, { key, identity, counter, log });
    if (listErr) return listErr.reason;
    giveNotesToConnected();
    return undefined;
  }

  interface OutOnListOptions {
    identity: string;
  }

  /** Admin: writes the counter of somebody's "out" beside each of their entries on the removed list. Resolves to why it failed. */
  async function noteOutOnList(
    rt: FolderRuntime,
    options: OutOnListOptions,
  ): Promise<string | undefined> {
    const { identity } = options;
    const note = rt.record.notes?.[identity];
    if (note?.state !== "out") return undefined;
    const { counter } = note;
    for (const person of await readPeople(rt.folderDrive, { log })) {
      if (person.identity !== identity) continue;
      const { key } = person;
      const [error] = await noteOutCounter(rt.folderDrive, { key, identity, counter, log });
      if (error) return error.reason;
    }
    return undefined;
  }

  /** Admin: they get nothing because a drive that went could have been theirs, and nobody asked to remove or block them. */
  function isOnlySuspected(runtime: FolderRuntime, options: OutOnListOptions): boolean {
    const { identity } = options;
    if (runtime.record.removals?.[identity] || isTheirsBlocked(identity)) return false;
    return standingsIn(runtime.record)[identity]?.name === "removing";
  }

  /** Whether the lists, read anew, name a drive that stays and that nobody is known to hold. So do lists that cannot be read. */
  async function hasUnnamedDrive(runtime: FolderRuntime): Promise<boolean> {
    await refreshViewers(runtime);
    await refreshServing(runtime);
    if (!runtime.servingLists?.areNewest) return true;
    const listed = await listedKeys(runtime);
    const holders = holdersOf(runtime.record, servingOptionsOf(runtime));
    const { moveOwed = [], movingUnknown = {} } = runtime.record;
    const waiting = Object.values(movingUnknown).map(({ key }) => key);
    return [...listed, ...waiting].some((key) => {
      if (key === selfKeyOf(runtime) || moveOwed.includes(key)) return false;
      return (holders[key] ?? presence.identities.get(key)) === undefined;
    });
  }

  interface SignOutsOptions {
    /** Also of somebody who only might have held the drive that went. */
    areSuspectsOut?: boolean;
  }

  /**
   * Admin: signs each "out" still owed. Runs inside `oneChangePerAlbum`. Somebody only suspected stays owed while an
   * unnamed drive is listed, as it can be theirs. Resolves to why one failed; it stays owed.
   */
  async function signOutsOwed(
    rt: FolderRuntime,
    options: SignOutsOptions = {},
  ): Promise<string | undefined> {
    const { areSuspectsOut = false } = options;
    let isDriveUnnamed: boolean | undefined;
    for (const identity of rt.record.outOwed ?? []) {
      if (isOnlySuspected(rt, { identity })) isDriveUnnamed ??= await hasUnnamedDrive(rt);
      if (closed || !signsNotes(rt)) return undefined;
      const holders = holdersOf(rt.record, servingOptionsOf(rt));
      const going = rt.record.moveOwed ?? [];
      const isSuspected = isOnlySuspected(rt, { identity });
      // Let in with a drive of their own meanwhile: they stay.
      if (hasPlace(rt.record, { identity, holders, going })) {
        if (isSuspected) tell(rt, { identity, news: { type: "removeTakenBack" } });
      } else {
        if (isSuspected && isDriveUnnamed && !areSuspectsOut) continue;
        dropWaysBackIn(rt, { identity });
        const [error] = await writeNote(rt, (album) =>
          claimOwed(album, { identity, state: "out", now: Date.now(), verify: verifyNote }),
        );
        if (error) return error.message;
        dropUnsure(rt, { identity });
        const unlisted = await noteOutOnList(rt, { identity });
        if (unlisted) return unlisted;
        giveNotesToConnected();
      }
      if (closed) return undefined;
      dropOutOwed(rt, { identity });
    }
    return undefined;
  }

  const learningRemoved = new Set<string>();

  /** Admin: signs the "out" notes still owed, and finds out who was removed while their phone had never said who they are, and signs theirs. */
  async function learnRemoved(): Promise<void> {
    if (closed || !setupDone) return;
    for (const rt of runtimes.values()) {
      if (!rt.record.outOwed || !signsNotes(rt)) continue;
      const failed = await oneChangePerAlbum(rt.record.id, () => signOutsOwed(rt));
      if (failed) log("error", { where: "signOutsOwed", folder: short(rt.record.id), err: failed });
    }
    const albums = [...runtimes.values()].filter(
      (rt) => signsNotes(rt) && !learningRemoved.has(rt.record.id),
    );
    await Promise.all(
      albums.map(async (rt) => {
        learningRemoved.add(rt.record.id);
        try {
          await signOutsOfRemovals(rt);
          await signForFormerKeys(rt);
          const people = await readPeople(rt.folderDrive, { log });
          for (const { key, identity } of people) {
            if (identity === undefined) await learnRemovedPerson(rt, key);
          }
        } finally {
          learningRemoved.delete(rt.record.id);
        }
      }),
    );
  }

  /** Admin: signs the "out" of each Remove from before notes were kept. An invitation made since then stays. */
  async function signOutsOfRemovals(runtime: FolderRuntime): Promise<void> {
    for (const identity of Object.keys(runtime.record.removals ?? {})) {
      await oneChangePerAlbum(runtime.record.id, async () => {
        await writeNote(runtime, (album) => {
          const { removals, moveOwed = [], notes } = runtime.record;
          // Let in again while this one waited.
          const isUnsaid = removals?.[identity] !== undefined && notes?.[identity] === undefined;
          if (!isUnsaid || !signsNotes(runtime)) return undefined;
          const holders = holdersOf(runtime.record, servingOptionsOf(runtime));
          if (hasPlace(runtime.record, { identity, holders, going: moveOwed })) return undefined;
          return nextClaim(album, { identity, state: "out", now: Date.now() });
        });
      });
    }
    giveNotesToConnected();
  }

  /** The keys this phone knows the album by from before. */
  function formerKeysOf(record: FolderRecord): string[] {
    const keys = new Set([...(record.pastKeys ?? []), ...Object.keys(record.pastKeyIds ?? {})]);
    keys.delete(record.shareKey);
    return [...keys];
  }

  /** Admin: signs the "out" of everybody removed for each key the album had before, as somebody who was off knows it by one of those only. */
  async function signForFormerKeys(runtime: FolderRuntime): Promise<void> {
    const { formerKeyNotes = [], removals = {}, pastKeys: formerKeys = [] } = runtime.record;
    const removed = Object.keys(removals);
    const owed = formerClaimsOwed(formerKeyNotes, { removed, formerKeys, now: Date.now() });
    if (owed.length === 0) return;
    for (const claim of owed) {
      const [error, note] = await makeNote(claim, {
        sign: (message) => deps.drives.signAsIdentity(message),
      });
      if (closed || !signsNotes(runtime)) return;
      if (error) {
        log("error", { where: "signForFormerKeys", err: error.message });
        return;
      }
      patchRecord(runtime, {
        formerKeyNotes: withFormerKeyNote(runtime.record.formerKeyNotes ?? [], note),
      });
    }
    giveNotesToConnected();
  }

  /** Keeps an "out" signed for a key an album had before, and hands it to whom it is about. False when no album here had that key. */
  async function keepFormerKeyNote(wire: MembershipNote): Promise<boolean> {
    for (const runtime of runtimes.values()) {
      const { admin } = noteAlbumOf(runtime);
      if (admin === undefined || runtime.record.role === "creator") continue;
      const formerKeys = formerKeysOf(runtime.record);
      const note = hearFormerKeyNote(wire, {
        admin,
        formerKeys,
        verify: verifyNote,
        discoveryKeyOf,
      });
      if (!note) continue;
      const known = runtime.record.formerKeyNotes ?? [];
      const formerKeyNotes = withFormerKeyNote(known, note);
      if (formerKeyNotes !== known) {
        patchRecord(runtime, { formerKeyNotes });
        await giveNotes(note.identity);
      }
      return true;
    }
    return false;
  }

  /** Who the signed `/device.json` on a drive no longer open says its person is. */
  async function identityOnDrive(rt: FolderRuntime, key: string): Promise<string | undefined> {
    const drive = await openDriveWithTopic(key, { server: false, albumKey: albumKeyOf(rt.record) });
    return identityOfDrive(drive).finally(() => deps.drives.release(drive));
  }

  async function learnRemovedPerson(rt: FolderRuntime, key: string): Promise<void> {
    const identity = await identityOnDrive(rt, key);
    if (identity === undefined) return;
    // The lock of Accept and Remove: they may have been let back in meanwhile.
    await oneChangePerAlbum(rt.record.id, async () => {
      if (closed || !signsNotes(rt)) return;
      const people = await readPeople(rt.folderDrive, { log });
      if (!people.some((person) => person.key === key)) return;
      if (await dropIfLetBackIn(rt, { key, identity })) return;
      const [error] = await addRemovedPerson(rt.folderDrive, { key, identity, log });
      if (error || (await writeOutNote(rt, { key, identity }))) return;
      if (rt.record.unknownRemovals?.[key]) keepRemoval(rt, { key, identity });
    });
  }

  interface FinishReturnOptions {
    identity: string;
  }

  /** Admin: ends letting somebody back in when the app closed after the accept was saved, but before the note of their removal was cleared. While that note is there this phone gives them nothing. */
  async function finishReturn(album: FolderRuntime, options: FinishReturnOptions): Promise<void> {
    const { identity } = options;
    if (!album.record.removals?.[identity]) return;
    await oneChangePerAlbum(album.record.id, async () => {
      if (closed || !signsNotes(album)) return;
      const { members } = await readRegistryIn(album.folderDrive);
      const listed = [...Object.values(members), ...Object.values(album.viewers)];
      const place = listed.find(
        ({ key, addedAt }) =>
          presence.identities.get(key) === identity &&
          !wasRemoved(album.record.removals, { identity, addedAt }),
      );
      if (place) await forgetFormer(album, { key: place.key, identity });
    });
  }

  /** Admin: signs an "in" for everybody listed who has none, in every album. */
  async function writeListedNotes(): Promise<void> {
    if (closed || !setupDone) return;
    for (const rt of [...runtimes.values()].filter(signsNotes)) {
      for (const identity of await listedIdentities(rt)) {
        if (isNotedAsPerson(rt, { identity })) continue;
        await finishReturn(rt, { identity });
        // The "out" can have come before this phone knew which of the listed people that is.
        if (isOutBefore(rt, identity)) void takeOffOut(rt, identity).catch(answerErr("notes"));
        const [, note] = await writeNote(rt, (album) => {
          const listed = [identity];
          const now = Date.now();
          return notesToWrite(album, { self: ownDrive.key, listed, now, verify: verifyNote })[0];
        });
        if (note) await giveNotes(identity);
      }
    }
  }

  /** Admin: the "in" note of each album that let `identity` in, as text for the wire, by album id. Signs those not signed yet. */
  async function acceptNotes(identity: string): Promise<Map<string, string>> {
    const texts = new Map<string, string>();
    for (const rt of [...runtimes.values()].filter(signsNotes)) {
      if (rt.record.answers?.[identity] !== "accepted" || isTheirsBlocked(identity)) continue;
      if (isYesUnsure(rt, { identity })) continue;
      await writeNote(rt, (album) =>
        // Removed again meanwhile: the answer is gone, and the "out" stays.
        rt.record.answers?.[identity] === "accepted" && !isTheirsBlocked(identity)
          ? claimOwed(album, { identity, state: "in", now: Date.now(), verify: verifyNote })
          : undefined,
      );
      const note = rt.record.notes?.[identity];
      if (note?.state === "in") texts.set(rt.record.id, wireTextOf(note, discoveryKeyOf));
    }
    return texts;
  }

  interface AcceptedAlbum {
    shareKey: string;
    admin: string | undefined;
  }

  /** The notes a newly joined album starts with, when they are good: the "in" that came with the accept, and that of the helper who brought it. */
  function notesOfAccept(via: JoinVia | undefined, options: AcceptedAlbum): { notes?: SavedNotes } {
    const { shareKey, admin } = options;
    if (via === undefined || admin === undefined) return {};
    let notes: SavedNotes = {};
    for (const text of [via.note, via.helperNote]) {
      const [parseError, wire] = parseNote(text);
      if (parseError) continue;
      const isHelpers = text === via.helperNote;
      const [error, received] = receiveNote(wire, {
        album: { shareKey, admin: admin.toLowerCase(), notes },
        // The Admin's letter shows the helper's note in the helper's place.
        sender: isHelpers ? wire.identity : via.invite.owner,
        self: via.given?.person ?? ownDrive.key,
        verify: verifyNote,
        discoveryKeyOf,
      });
      if (error) log("note.refused", { from: short(via.invite.owner), reason: error.message });
      else ({ notes } = received);
    }
    return Object.keys(notes).length > 0 ? { notes } : {};
  }

  /**
   * Whether `identity` is in the album, or may be. Two members who never met refuse each other their
   * own drives, so only a note can tell them who the other is: one who got the other's note knows
   * them by it and answers with their own. It tells a stranger nothing new: this phone proved its
   * identity to them, and they met on the album's topic.
   * Answers from memory: with no phone on that has the lists, reading them would never end.
   */
  function mayShareAlbum(rt: FolderRuntime, identity: string): boolean {
    const album = servingAlbum(rt);
    if (!album) return false;
    const isSomebodyUnknown = album.unknownHolders.size > 0;
    return mayBeInAlbum(identity, { album: album.serving, isSomebodyUnknown });
  }

  interface DeviceOfPerson {
    identity: string;
    person: string;
  }

  /** The notes for a person's device: theirs, and those about a computer that was let into the album itself. */
  function notesOfBoth(
    device: DeviceOfPerson,
    options: Parameters<typeof notesFor>[1],
  ): MembershipNote[] {
    const { identity, person } = device;
    const devicesOf = new Set([person, identity, ...newPhones.phonesFor(identity)]);
    return [...new Set([...devicesOf].flatMap((each) => notesFor(each, options)))];
  }

  /** Hands `identity`, on every connection proven to be them, the notes they should have. */
  async function giveNotes(identity: string): Promise<void> {
    if (closed || !setupDone || identity === ownDrive.key) return;
    // Their computer hears what they hear.
    const { person, isShutOut } = whoseDevice(identity);
    if (isShutOut) return;
    const phones = newPhones.phonesFor(identity);
    // Who gets this phone's own "in" takes it for in the album, and a helper forgets the yes: a restart would lose what is not saved.
    // Asked for each album: a save can fail while this phone tells somebody the notes of the one before.
    const isShown = (note: MembershipNote) => {
      const isOwn = note.identity === ownDrive.key || note.identity === ownPerson();
      const isHeldBack = isSaveOwed && isOwn && note.state === "in";
      if (isHeldBack) giveNotesOnceSaved();
      return !isHeldBack;
    };
    for (const rt of [...runtimes.values()]) {
      const { role, lifecycle, notes = {}, formerKeyNotes = [], removals = {} } = rt.record;
      const isGoing = lifecycle === "leaving" || lifecycle === "deleting";
      const isPaused = rt.locked || isGoing || (role === "creator" && !signsNotes(rt));
      if (isPaused) continue;
      const sharesAlbum = mayShareAlbum(rt, identity);
      const self = personIn(rt.record);
      const isOwn =
        person === whoseDevice(self).person || person === self || person === ownPerson();
      // So has a new phone in the Admin's place.
      const isNewAdmin =
        rt.record.takeovers !== undefined && identity === adminIdentityOf(rt.record);
      const given = Object.values(notes).filter(({ state: says, identity: about }) => {
        // The person's own other devices have to know who is out too, and by which phone the person is in.
        const isOwnIn = isOwn && about !== person && about === self;
        return isOwnIn || (says === "out" && (isOwn || isNewAdmin));
      });
      if (!isOwn) {
        const about = { album: noteAlbumOf(rt), self, sharesAlbum };
        given.push(...notesOfBoth({ identity, person }, about));
      }
      const isAdmin = role === "creator";
      const former = formerKeyNotesFor(person, {
        notes: formerKeyNotes,
        removed: isAdmin ? Object.keys(removals) : undefined,
        isGivenAll: isAdmin && [person, ...phones].some((each) => notes[each]?.state === "in"),
      });
      const sure = given.filter((note) => note.state !== "in" || !isYesUnsure(rt, note));
      await sendNotes(identity, [...sure, ...former].filter(isShown));
    }
    for (const { shareKey, admin, toMeet } of [...state.gone]) {
      if (!toMeet) continue;
      const album = { shareKey, notes: toMeet.notes, admin: admin?.toLowerCase() };
      const { standings } = toMeet;
      const known = {
        areListsRead: true,
        admin: album.admin,
        standings,
        whose: whoseDevice,
        phonesOf: newPhones.phonesFor,
      };
      const sharesAlbum = mayBeInAlbum(identity, { album: known, isSomebodyUnknown: true });
      const given = notesOfBoth({ identity, person }, { album, self: ownDrive.key, sharesAlbum });
      await sendNotes(identity, given);
    }
  }

  function giveNotesOnceSaved(): void {
    if (areNotesOwed) return;
    areNotesOwed = true;
    void stateSaved().then(() => {
      areNotesOwed = false;
      giveNotesToConnected();
    });
  }

  async function sendNotes(identity: string, notes: readonly MembershipNote[]): Promise<void> {
    for (const note of notes) {
      // To them it is a yes, and lets them back in. Asked for each note, as a block can come in between.
      const isTheirs = whoseDevice(note.identity).person === whoseDevice(identity).person;
      if (isTheirs && note.state === "in" && isTheirsBlocked(identity)) continue;
      await tellIdentity(invitePorts, {
        identity,
        message: { kind: "membershipNote", note: wireTextOf(note, discoveryKeyOf) },
        timeoutMs: 2_000,
      });
    }
  }

  function giveNotesToConnected(): void {
    for (const identity of connectedIdentities()) {
      void giveNotes(identity).catch(answerErr("notes"));
    }
  }

  /** A note from another phone. One that arrives while this phone starts waits: it is sent once per connection. */
  async function onMembershipNote(sender: string, text: string): Promise<void> {
    await readyPromise;
    const [error, wire] = parseNote(text);
    if (error) return log("note.refused", { from: short(sender), reason: error.message });
    const rt = runtimeOfAlbum(wire.album);
    if (!rt && hearLeaveSeen(wire, { sender })) return;
    if (!rt && hearNoteOfDeleted(wire, { sender })) return;
    if (!rt && (await keepFormerKeyNote(wire))) return;
    if (!rt) return log("note.refused", { from: short(sender), reason: "no such album" });
    await hearNote(rt, { sender, text });
    const known = rt.record.notes?.[wire.identity === sender ? sender : personShownBy(sender)];
    // Only who has the album shows their own "in". One that was refused, or is from before a Remove, says nothing.
    const isIn = known?.state === "in" && known.signature === wire.signature;
    if (isIn && wire.identity === sender) {
      if (rt.record.role === "creator") {
        cameInto.set(`${rt.record.id}/${sender}`, wire.counter);
        lookAtBlockedYes(sender);
        named.cameIn({ folderId: rt.record.id, identity: sender });
      }
      await helper.cameIn({ album: wire.album, identity: sender });
    }
  }

  interface HearNoteOptions {
    sender: string;
    text: string;
  }

  /** "In" notes that somebody showed about another: heard again once it is known whose computer they are. */
  let waitingNotes: HearNoteOptions[] = [];
  const MAX_WAITING_NOTES = 200;

  function keepWaitingNote(note: HearNoteOptions): void {
    const others = waitingNotes.filter(({ sender, text }) => {
      return sender !== note.sender || text !== note.text;
    });
    waitingNotes = [...others, note].slice(-MAX_WAITING_NOTES);
  }

  function hearWaitingNotes(): void {
    const known = waitingNotes.filter(({ sender }) => personShownBy(sender) !== sender);
    waitingNotes = waitingNotes.filter((note) => !known.includes(note));
    for (const { sender, text } of known) {
      void onMembershipNote(sender, text).catch(answerErr("notes"));
    }
  }

  /** Keeps a note about `rt` when it is good and news, and passes it on. */
  async function hearNote(rt: FolderRuntime, options: HearNoteOptions): Promise<void> {
    const { sender, text } = options;
    const [parseError, wire] = parseNote(text);
    if (parseError || closed) return;
    const ownPhones = ownPhonesIn(rt.record);
    const isOwn = ownPhones.includes(wire.identity);
    const self = isOwn ? wire.identity : personIn(rt.record);
    // A computer shows the "in" of its person, and a new phone that of the one it stands for.
    const shower = personShownBy(sender);
    const isTheirs = wire.identity === sender || personShownBy(wire.identity) === shower;
    const shownBy = isTheirs ? wire.identity : shower;
    const [error, received] = receiveNote(wire, {
      album: noteAlbumOf(rt),
      sender: shownBy,
      self,
      verify: verifyNote,
      discoveryKeyOf,
    });
    if (error) {
      if (await signAbove(rt, wire)) return giveNotes(wire.identity);
      // Whose computer it is may be told a moment later.
      if (wire.state === "in" && wire.identity !== shownBy) keepWaitingNote({ sender, text });
      return log("note.refused", { from: short(sender), reason: error.message });
    }
    const { isKept, notes, identity, amRemoved } = received;
    if (isKept) {
      keepNotes(rt, { notes, identity });
      log("note.kept", { folder: short(rt.record.id), who: short(identity), state: wire.state });
    }
    if (amRemoved && isNotedOut(rt)) return hearRemoved(rt);
    if (!isKept) return;
    if (wire.state === "out") void takeOffOut(rt, identity).catch(answerErr("notes"));
    if (isOwn) {
      giveNotesToConnected();
      if (rt.record.role !== "creator") void comeBack(rt).catch(answerErr("return"));
    } else await giveNotes(identity);
  }

  /** Sets `patch` on the live record and the saved one, then saves. */
  function patchRecord(rt: FolderRuntime, patch: Partial<FolderRecord>) {
    for (const target of [rt.record, state.folders.find((f) => f.id === rt.record.id)]) {
      if (target) Object.assign(target, patch);
    }
    saveState();
  }

  function runtimeOfAlbum(album: string): FolderRuntime | undefined {
    return [...runtimes.values()].find(
      (rt) => deps.drives.discoveryKeyOf(rt.record.shareKey) === album,
    );
  }

  /** The Admin's answer to a Viewer's ask: saved on the Admin's drive, so every phone of that Viewer reads it. */
  async function putAskAwayNow(
    rt: FolderRuntime,
    folderId: string,
    key: string,
    askedAt: number,
  ): Promise<EitherResult<{ ok: boolean }>> {
    // viewerAddAsks only holds Viewers' asks, so this also refuses a non-Viewer key.
    const isWaiting = viewerAddAsks.get(key) === askedAt;
    if (!isWaiting) return err(PhotoError.ASK_GONE, "That ask is no longer waiting");
    if (rt.record.putAwayAsks?.[key] === askedAt) return ok({ ok: true });
    /* Asks no longer waiting are dropped first, so the file does not fill with them. Refused, not dropped, when still too big to read. */
    const stillWaiting = pruneWaitingPutAway(rt.record.putAwayAsks ?? {}, {
      keep: (waitingKey, waitingAt) =>
        keepsPutAwayEntry(waitingKey, {
          askedAt: waitingAt,
          asks: viewerAddAsks,
          isOpen: (openKey) => viewerDeviceDrives.has(openKey),
        }),
    });
    const next: PutAwayAsks = { ...stillWaiting, [key]: askedAt };
    const [failed] = await writePutAwayAsks(rt.selfDrive, next);
    if (failed) return err(ErrorCode.HOST_ERROR, `Cannot put the ask away: ${failed.reason}`);
    for (const target of [rt.record, state.folders.find((f) => f.id === folderId)]) {
      if (target) target.putAwayAsks = next;
    }
    saveState();
    log("addAsk.putAway", { folder: short(folderId) });
    deps.onChanged({ cause: "enroll", folderId });
    return ok({ ok: true });
  }

  /** Admin: lets the Viewer `key` add photos, through the membership actor. */
  async function makeMemberNow(
    rt: FolderRuntime,
    folderId: string,
    key: string,
  ): Promise<EitherResult<{ ok: boolean }>> {
    let alreadyCollaborator = false;
    const actor = await sendToMember(rt, key, undefined, (a) => {
      if (String(a.state.name) === "collaboratorInAlbum") alreadyCollaborator = true;
      else a.send({ type: "makeCollaborator" });
    });
    if (!actor) return err(PhotoError.NOT_FOUND, "No such Viewer");
    if (alreadyCollaborator) {
      // Listed in both files after a half-finished change: already enrolled; only in the registry: no longer a Viewer.
      return rt.viewers[key]
        ? err(PhotoError.ALREADY_ENROLLED, "Member already enrolled")
        : err(PhotoError.NOT_FOUND, "No such Viewer");
    }
    if (String(actor.state.name) !== "makingCollaborator") return membershipRefusal(actor);
    await actor.settled();
    if (String(actor.state.name) === "collaboratorInAlbum") return ok({ ok: true });
    return lastRefusal.get(`${folderId}/${key}`) ?? membershipRefusal(actor);
  }

  /** Admin: a Collaborator becomes a Viewer, whose photos so far stay. */
  async function makeViewerNow(
    rt: FolderRuntime,
    options: DriveKeyOptions,
  ): Promise<EitherResult<{ ok: boolean }>> {
    const { key } = options;
    await refreshViewers(rt);
    const registry = await readRegistryIn(rt.folderDrive);
    if (!registry.members[key] && !rt.viewers[key])
      return err(PhotoError.NOT_FOUND, "No such Collaborator");
    const drive =
      rt.memberDrives.get(key) ??
      (await openDriveWithTopic(key, { server: false, albumKey: driveAlbumKey(rt.record, key) }));
    // Pick up what the person has added that has reached this phone.
    await Promise.race([
      drive.update().catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, 5_000)),
    ]);
    setSeen(rt, { key, isSeen: false });
    const [viewerErr] = await makeMemberViewer(rt.folderDrive, {
      viewers: { version: 1, viewers: rt.viewers },
      registry,
      memberKey: key,
      keptVersion: drive.version(),
    });
    if (viewerErr) {
      if (viewerErr.kind === "no-such-member")
        return err(PhotoError.NOT_FOUND, "No such Collaborator");
      return err(ErrorCode.HOST_ERROR, `Cannot make them a Viewer: ${viewerErr.message}`);
    }
    await refreshMembersFor(rt);
    armFolderWatchers(rt);
    deps.onChanged({ cause: "enroll", folderId: rt.record.id, memberKey: key });
    return ok({ ok: true });
  }

  /** Old Admin: the new Admin's phone has the album, so it leaves this phone. */
  function onHandoverDone(
    sender: string,
    message: Extract<FriendMessage, { kind: "handoverDone" }>,
  ): void {
    const rt = runtimeOfAlbum(message.album);
    const handover = rt?.record.handover;
    if (!rt || !handover?.written || handover.to.identity !== sender)
      return log("handover.done.ignored", { from: short(sender) });
    const actor = lifecycleOf(rt);
    const name = actor.state.name;
    if (name !== "shownInYourAlbums" && name !== "archived") return;
    log("handover.done", { folder: short(rt.record.id) });
    actor.send({ type: "roleSeen", payload: { role: "creator" } });
    actor.send({ type: "handOverFinished" });
  }

  /** Follows the Admin role along `/admin.json`: each hop is the album's Admin from then on; a hop naming this phone's own drive makes this phone the Admin. */
  async function advanceAdmin(rt: FolderRuntime): Promise<void> {
    if (rt.locked || closed) return;
    const id = rt.record.id;
    if (advancing.has(id)) {
      advanceAgain.add(id);
      return;
    }
    advancing.add(id);
    try {
      await reviewAdmin(rt);
      if (rt.record.role === "creator") return;
      // Whoever a new phone made Admin could delete the album in its place.
      if (mayAdminNotDelete(rt.record)) return;
      const selfDrive = rt.selfDrive;
      const followed = await followAdmin(
        {
          open: async (key) => {
            if (key === selfDrive.key) return [null, selfDrive];
            const known = rt.memberDrives.get(key);
            if (known) return [null, known];
            try {
              return [
                null,
                await openDriveWithTopic(key, {
                  server: false,
                  albumKey: driveAlbumKey(rt.record, key),
                }),
              ];
            } catch (e) {
              return [e instanceof Error ? e : new Error(errText(e)), null];
            }
          },
          release: async () => {},
          verify: (p) => deps.drives.verifyIdentity(p),
          log,
        },
        { from: rt.folderDrive, chain: rt.record.adminChain ?? [rt.record.shareKey] },
      );
      for (const hop of followed.hops) {
        if (hop.drive === selfDrive) {
          const taking = rt.record.takingOver;
          if (taking && hop.next.identity === ownDrive.key) await becomeAdmin(rt, taking);
          return;
        }
        await followHop(rt, hop);
      }
    } finally {
      advancing.delete(id);
      // What changed meanwhile may be the note itself, or the lists it was waiting for.
      const changedMeanwhile = advanceAgain.delete(id);
      const follows = rt.record.role !== "creator" || rt.record.takeovers !== undefined;
      if (changedMeanwhile && follows && !closed && runtimes.get(id) === rt) {
        void advanceAdmin(rt).catch(answerErr("advance"));
      }
    }
  }

  /** Waits until the album's Admin, as its drives name them now, is the one on record. */
  async function catchUpWithAdmin(runtime: FolderRuntime): Promise<void> {
    while (!closed && advancing.has(runtime.record.id)) await sleep(50);
    if (!closed) await advanceAdmin(runtime).catch(answerErr("advance"));
  }

  interface AdminHop {
    drive: Drive;
    next: { key: string; identity: string; name: string };
    /** The person stays Admin: this is their new phone. */
    word?: AdminWord;
  }

  /** Another phone is the Admin now: its drive holds the lists this phone reads. */
  async function followHop(rt: FolderRuntime, hop: AdminHop): Promise<void> {
    const key = hop.drive.key;
    // The drive stays open as the album's drive, so it is not released with the member drives.
    rt.memberDrives.delete(key);
    rt.keptAt.delete(key);
    rt.memberNameCache.delete(key);
    const left = parseEarlier(
      await readText(hop.drive, DRIVE_PATH_EARLIER, { timeout: 2_000 }),
    ).find((e) => e.key === rt.folderDrive.key && e.keptVersion === undefined);
    if (left) {
      // The drive being left is listed as an earlier one: it stays a read source, so its photos never drop out.
      rt.memberDrives.set(left.key, rt.folderDrive);
      rt.memberNameCache.set(left.key, left.name);
    }
    rt.folderDrive = hop.drive;
    if (!hop.word) rt.adminChanged = { fromName: left?.name ?? "", toName: hop.next.name };
    const { takeovers = [] } = rt.record;
    patchRecord(rt, {
      ...(hop.word
        ? { takeovers: [...takeovers, { word: hop.word, before: knownBefore(rt.record) }] }
        : {}),
      adminChain: [...(rt.record.adminChain ?? [rt.record.shareKey]), key],
      ...(rt.record.invite ? { invite: { ...rt.record.invite, owner: hop.next.identity } } : {}),
      // Counters of two Admins do not compare, those of one Admin's phones do.
      standings: hop.word ? standingsIn(rt.record) : withoutCounters(standingsIn(rt.record)),
    });
    // The new Admin's keyring: an Admin that predates keyrings writes none, so the album keeps its keyring.
    await followFolderKeyring(rt, hop.drive);
    log("admin.followed", { folder: short(rt.record.id), to: short(key) });
    await refreshMembersFor(rt);
    await becomeViewerIfListed(rt);
    void checkDeleteNote(rt, 2_000).catch((e) =>
      log("error", { where: "checkDeleteNote", folder: short(rt.record.id), err: errText(e) }),
    );
    void checkRemovedNote(rt, 2_000).catch((e) =>
      log("error", { where: "checkRemovedNote", folder: short(rt.record.id), err: errText(e) }),
    );
    void notePutAway(rt).catch((e) =>
      log("error", { where: "notePutAway", folder: short(rt.record.id), err: errText(e) }),
    );
    deps.onChanged({ cause: "enroll", folderId: rt.record.id });
  }

  /** Puts `patch` in the saved record only. False when the disk refuses, and then that record is as it was. */
  function saveFirst(rt: FolderRuntime, patch: Partial<FolderRecord>): boolean {
    const saved = state.folders.find(({ id }) => id === rt.record.id);
    if (saved === undefined) return false;
    const before = new Map<string, unknown>(Object.entries(saved));
    Object.assign(saved, patch);
    if (saveState()) return true;
    for (const field of Object.keys(patch)) Object.assign(saved, { [field]: before.get(field) });
    return false;
  }

  /** This phone's own drive has the album's lists now: it is the Admin. False, and nothing changed, when that could not be saved. */
  async function leadFromHere(
    rt: FolderRuntime,
    patch: Partial<FolderRecord> & Pick<Required<FolderRecord>, "invite">,
  ): Promise<boolean> {
    const earlier = rt.folderDrive;
    const kept = parseEarlier(await readText(rt.selfDrive, DRIVE_PATH_EARLIER));
    const led: Partial<FolderRecord> = {
      earlier: kept.length > 0 ? kept : undefined,
      role: "creator",
      driveKey: selfKeyOf(rt),
      pending: false,
      adminChain: [...(rt.record.adminChain ?? [rt.record.shareKey]), selfKeyOf(rt)],
      keyring: undefined,
      ...patch,
    };
    // Before anything changes on these lists: a start that does not know of them copies the earlier Admin's over them.
    if (!saveFirst(rt, led)) return false;
    rt.pastAdmins = [...(rt.pastAdmins ?? []), earlier];
    joinTopic(topicOf(earlier), { server: true });
    const left = kept.find((e) => e.key === earlier.key);
    // Their drive is read before the swap, so no gallery pass runs without their photos.
    if (left) await loadEarlierDrive(rt, left);
    rt.folderDrive = rt.selfDrive;
    patchRecord(rt, led);
    // An encrypted album gets this phone's own keyring: members read its key from /folder.json.
    if (rt.record.albumKeys?.length) await publishOwnKeyring(rt.record, rt.folderDrive);
    joinTopic(topicOf(rt.folderDrive), { server: true });
    serveInvite(patch.invite.code);
    serveRetiredInvites(rt.record);
    lifecycleOf(rt).send({ type: "roleSeen", payload: { role: "creator" } });
    await refreshMembersFor(rt);
    armFolderWatchers(rt);
    return true;
  }

  /** This phone's drive now holds the album's lists: it is the Admin, with the invite state the earlier Admin handed over. */
  async function becomeAdmin(
    rt: FolderRuntime,
    taking: NonNullable<FolderRecord["takingOver"]>,
  ): Promise<void> {
    const { admin } = taking;
    const isLed = await leadFromHere(rt, {
      invite: {
        code: admin.invite.code,
        ...(admin.invite.links
          ? { links: admin.invite.links.map((l) => ({ ...l, by: l.by ?? taking.fromName })) }
          : {}),
      },
      retiredInvites: admin.retiredInvites,
      retiredWhy: admin.retiredWhy,
      answers: admin.answers ?? {},
      declinedAsks: admin.declinedAsks,
      removals: admin.removals,
      handoverChains: admin.chains,
      handedBy: { identity: taking.from, name: taking.fromName },
      notice: { kind: "madeAdmin", fromName: taking.fromName },
      takingOver: undefined,
    });
    if (!isLed) return reviewLater(rt);
    log("handover.became", { folder: short(rt.record.id), from: short(taking.from) });
    roleChangePush(rt, "member", "creator", taking.fromName);
    deps.onChanged({ cause: "enroll", folderId: rt.record.id });
    // Askers already connected were passed over while this phone was not yet the Admin: tell them now.
    for (const id of connectedIdentities()) void deliverAnswers(id).catch(answerErr("deliver"));
    void tellHandoverDone(taking.from).catch(answerErr("handoverDone"));
    void writeListedNotes().catch(answerErr("notes"));
    // At start `moveOldAlbums` does it: the earlier Admin's phone holds the key this album still has.
    if (setupDone) void moveToNewKey(rt);
  }

  // --- A new phone in the place of an Admin who lost theirs. Rules in new-phone/admin-takeover.ts. ---

  /** Words about an album or a new phone this device does not know, but may a moment later. The oldest goes first. */
  let earlyAdminWords: AdminWord[] = [];
  const MAX_EARLY_ADMIN_WORDS = 100;
  /** Drives with the lists that this device goes on to once it has them, by drive key. */
  const comingAdmins = new Map<string, Drive>();
  /** Albums whose Admin is looked at again in a moment. */
  const reviewsWaiting = new Set<string>();
  /** Whether this phone was replaced, when that was looked at last. */
  let wasReplaced = false;

  const adminTeller = createNewsTeller<{ kind: "adminDrive" } & Signed>({
    ownIdentity: () => ownDrive.key,
    connections: openConnections,
    provenIdentity: verifiedIdentity,
    send: (conn, message) => network.sendAnswer(conn, message),
    newsFor: adminNewsFor,
    log,
  });

  function adminNewsFor(options: { identity: string }): News<{ kind: "adminDrive" } & Signed>[] {
    const told = [...runtimes.values()].filter(({ record }) => record.adminWords !== undefined);
    return told.flatMap((rt) => {
      const album = servingAlbum(rt)?.serving;
      const isInAlbum =
        album && mayBeInAlbum(options.identity, { album, isSomebodyUnknown: false });
      return (isInAlbum ? (rt.record.adminWords ?? []) : []).map(({ signed }) => ({
        about: signed.text,
        version: signed.signature,
        message: { kind: "adminDrive", ...signed },
      }));
    });
  }

  /** The identity of the Admin's phone now. */
  function adminIdentityOf(record: Pick<FolderRecord, "role" | "invite">): string | undefined {
    return record.role === "creator" ? ownDrive.key : record.invite?.owner?.toLowerCase();
  }

  /** On a phone whose place a new one took, as far as this phone knows. It is Admin of nothing until its own no. */
  function isReplaced(): boolean {
    // Nearly always: nobody lost a phone. Asked before this phone knows its own identity as well.
    if (newPhones.all().length === 0 || !setupDone) return false;
    return !isSomebodysComputer() && newPhones.phoneNow(ownDrive.key) !== ownDrive.key;
  }

  /** Whether nobody counts on this phone any more: another one took its place, or the old phone refused it. */
  function isOutOfPlace(): boolean {
    return isReplaced() || (setupDone && newPhones.stateOf(ownDrive.key)?.state === "out");
  }

  /** Whether this phone may not act as the album's Admin any more. */
  function isHandedOn(record: Pick<FolderRecord, "handover">): boolean {
    return Boolean(record.handover?.written) || isReplaced();
  }

  /** Whether nothing the album's Admin says may make any device delete something yet. */
  function mayAdminNotDelete(record: FolderRecord): boolean {
    const admin = adminIdentityOf(record);
    // An album the new phone made itself is its own.
    if (admin === undefined || (record.role === "creator" && !record.takeovers)) return false;
    return newPhones.mayNotDelete(admin);
  }

  function deletesTooSoon(): EitherResult<never> {
    return err(
      PhotoError.NEW_PHONE_CANNOT_DELETE_YET,
      "A new phone cannot delete or leave this for 30 days, as the lost one can still say no",
    );
  }

  function isFollowedAdmin(said: { phone: string; old: string }): boolean {
    return newPhones.tookPlaceOf(said);
  }

  /** The drives with the lists of new phones this device follows, before it reads them. */
  function comingAdminDrives(rt: FolderRuntime): string[] {
    return (rt.record.adminWords ?? []).flatMap(({ said }) => {
      return isFollowedAdmin(said) ? [said.drive] : [];
    });
  }

  function hearAdminWord(signed: Signed): void {
    const word = readAdminDrive(signed, { verify: verifyNote });
    if (word && !closed) keepAdminWord(word);
  }

  function keepAdminWord(word: AdminWord): void {
    const { album, old, phone } = word.said;
    const rt = runtimeOfAlbum(album);
    const admin = rt && adminIdentityOf(rt.record);
    const people = [phone, old, admin ?? ""].map((each) => whoseDevice(each).person);
    if (!rt || people.some((person) => person !== people[0])) {
      const others = earlyAdminWords.filter(({ signed }) => signed.text !== word.signed.text);
      earlyAdminWords = [...others, word].slice(-MAX_EARLY_ADMIN_WORDS);
      return;
    }
    const known = rt.record.adminWords ?? [];
    const adminWords = withWord(known, { word, isFollowed: isFollowedAdmin });
    if (adminWords === known) return;
    patchRecord(rt, { adminWords });
    adminTeller.mayTellMore();
    void advanceAdmin(rt).catch(answerErr("newPhone.admin"));
  }

  /** Who stands for whom may have changed, or an album came: looks at who is Admin in every album. Never throws. */
  function reviewAdmins(): void {
    if (!setupDone || closed) return;
    const early = earlyAdminWords;
    earlyAdminWords = [];
    for (const word of early) keepAdminWord(word);
    const isNow = isReplaced();
    const isBack = wasReplaced && !isNow;
    wasReplaced = isNow;
    if (isBack) actAsAdminAgain();
    if (newPhones.all().length === 0) return;
    // The helper's phone can be one that was replaced, or this one.
    named.albumsMayHaveChanged();
    helper.albumsMayHaveChanged();
    for (const rt of runtimes.values()) {
      void advanceAdmin(rt).catch(answerErr("newPhone.admin"));
      void takeMissedPeople(rt).catch(answerErr("missed"));
    }
  }

  /** After this phone's own no: what waited meanwhile. */
  function actAsAdminAgain(): void {
    void writeListedNotes().catch(answerErr("notes"));
    void learnRemoved().catch(answerErr("notes"));
    void finishAccepts().then(endBlockedAccepts).catch(answerErr("accepts"));
    for (const identity of answerable()) void deliverAnswers(identity).catch(answerErr("deliver"));
    for (const { record } of runtimes.values()) {
      if (record.role === "creator") deps.onChanged({ cause: "enroll", folderId: record.id });
    }
  }

  /** One album: goes back when a new phone was refused, and on to the one that took the Admin's place. */
  async function reviewAdmin(rt: FolderRuntime): Promise<void> {
    if (!setupDone || newPhones.all().length === 0) return;
    const { takeovers = [], adminWords = [] } = rt.record;
    const isFollowed = isFollowedAdmin;
    const undone = afterNo(takeovers, { isFollowed });
    if (undone) {
      const { refused, left } = undone;
      return putAdminBack(rt, {
        drive: refused.word.said.from,
        patch: {
          ...putBack<FolderRecord>(refused.before),
          takeovers: left.length > 0 ? left : undefined,
        },
      });
    }
    if (rt.record.role === "creator") return;
    const drive = adminKeyOf(rt);
    const refused = refusedWord(adminWords, { drive, isFollowed });
    // It came to this device after the new phone took the Admin's place.
    if (refused && (rt.record.ofPerson || isSaidNoTo(refused.said.phone))) {
      return goBackBefore(rt, refused);
    }
    if (isOwnToLead(rt)) return leadInPlace(rt);
    const word = nextWord(adminWords, { drive, isFollowed });
    if (word && word.said.phone !== ownDrive.key) await followAdminWord(rt, word);
  }

  interface PutAdminBackOptions {
    /** The drive with the lists of the Admin before. */
    drive: string;
    patch: Partial<FolderRecord>;
  }

  /** The new phone was refused: the album is again as this device knew it before. Deletes nothing. */
  async function putAdminBack(rt: FolderRuntime, options: PutAdminBackOptions): Promise<void> {
    const { drive: key, patch } = options;
    const refused = rt.folderDrive;
    const code = rt.record.role === "creator" ? rt.record.invite?.code : undefined;
    const isOpen = !rt.keptAt.has(key);
    const open =
      (isOpen ? rt.memberDrives.get(key) : undefined) ??
      rt.pastAdmins?.find((drive) => drive.key === key) ??
      (await openDriveWithTopic(key, { server: false, albumKey: driveAlbumKey(rt.record, key) }));
    if (closed || runtimes.get(rt.record.id) !== rt) return;
    if (code !== undefined) leaveTopic(hex(inviteTopic(code, crypto)));
    if (isOpen) rt.memberDrives.delete(key);
    rt.memberNameCache.delete(key);
    rt.pastAdmins = rt.pastAdmins?.filter((drive) => drive.key !== key);
    rt.folderDrive = open;
    rt.viewers = {};
    // What the refused phone's lists said counts for nothing, also while these are not read yet.
    rt.servingLists = undefined;
    delete rt.adminChanged;
    patchRecord(rt, patch);
    void refreshServing(rt);
    lifecycles.get(rt.record.id)?.send({ type: "roleSeen", payload: { role: rt.record.role } });
    log("newPhone.adminBack", { folder: short(rt.record.id), to: short(key) });
    if (refused !== rt.selfDrive) await deps.drives.release(refused).catch(answerErr("release"));
    cutOffRemoved();
    servingMayHaveChanged();
    await refreshMembersFor(rt);
    armFolderWatchers(rt);
    giveNotesToConnected();
    deps.onChanged({ cause: "enroll", folderId: rt.record.id });
  }

  /** Not while this device waits: whoever a new phone let in may have heard of it only just now. */
  function isSaidNoTo(phone: string): boolean {
    return newPhones.stateOf(phone)?.state === "out";
  }

  /** Whose that drive is, by what is on it. */
  async function holderBefore(rt: FolderRuntime, key: string): Promise<string | undefined> {
    const known = presence.identities.get(key);
    if (known !== undefined) return known;
    const albumKey = driveAlbumKey(rt.record, key);
    const drive = await openDriveWithTopic(key, { server: false, albumKey });
    return identityOfDrive(drive).finally(() => deps.drives.release(drive));
  }

  /** On a device that got the album from the refused phone: the word says whose place it took. */
  async function goBackBefore(rt: FolderRuntime, word: AdminWord): Promise<void> {
    const { from, old } = word.said;
    const refused = rt.folderDrive;
    const holder = await holderBefore(rt, from).catch(() => undefined);
    const isStillSo = runtimes.get(rt.record.id) === rt && rt.folderDrive === refused;
    if (closed || !isStillSo || isFollowedAdmin(word.said)) return;
    if (holder === undefined) return reviewLater(rt);
    // The refused phone wrote the word: it must not choose whom this device follows.
    if (holder !== old) return;
    const { adminChain = [], invite, shareKey } = rt.record;
    const at = adminChain.indexOf(from);
    const chain = at === -1 ? [shareKey, from] : adminChain.slice(0, at + 1);
    return putAdminBack(rt, {
      drive: from,
      patch: {
        adminChain: from === shareKey ? undefined : chain,
        invite: invite && { ...invite, owner: old },
        // Signed by nobody who counts now.
        notes: undefined,
        standings: {},
        holders: undefined,
        keyring: undefined,
      },
    });
  }

  /** New phone: whether the album's Admin is the lost phone whose place this one took. */
  function isOwnToLead(rt: FolderRuntime): boolean {
    const { ofPerson, notice, endsAt, lifecycle } = rt.record;
    const old = adminIdentityOf(rt.record);
    const isGoing = lifecycle === "leaving" || lifecycle === "deleting";
    if (!ofPerson || old === undefined || isSomebodysComputer()) return false;
    if (isGoing || notice !== undefined || endsAt !== undefined) return false;
    return isFollowedAdmin({ phone: ownDrive.key, old });
  }

  /** Whether the lost phone said that the person with that drive is out. */
  function isDriveOut(rt: FolderRuntime, drive: string): boolean {
    const identity = presence.identities.get(drive) ?? rt.record.holders?.[drive];
    return identity !== undefined && rt.record.notes?.[identity]?.state === "out";
  }

  /** New phone: takes the lists over to its own drive, says so, and is the Admin. */
  async function leadInPlace(rt: FolderRuntime): Promise<void> {
    const { id, shareKey, pastKeyIds, albumKeys, adminWords = [], takeovers = [] } = rt.record;
    await oneChangePerAlbum(id, async () => {
      const old = adminIdentityOf(rt.record);
      if (closed || old === undefined || !isOwnToLead(rt)) return;
      // A disk that refuses: another copy of the lists would only fill it.
      if (isSaveOwed && !saveState()) return reviewLater(rt);
      const from = rt.folderDrive;
      // An earlier version handed the album on: it goes to the Admin the lost phone named.
      const isGone = await hasHandedOn(from).catch(() => undefined);
      if (isGone === undefined) return reviewLater(rt);
      if (isGone) return log("newPhone.handedOn", { folder: short(id) });
      const keyId = pastKeyIds?.[from.key] ?? albumKeys?.[0]?.id;
      const [copyError, copied] = await copyAdminLists(from, {
        to: rt.selfDrive,
        earlier: {
          key: from.key,
          name: await readDeviceName(from, { timeout: 2_000 }),
          ...(keyId === undefined || keyId === PLAIN_KEY_ID ? {} : { keyId }),
        },
        isOut: (drive) => isDriveOut(rt, drive),
      });
      if (copyError) {
        log("newPhone.adminWaits", { folder: short(id), why: copyError.message });
        return reviewLater(rt);
      }
      const [signError, word] = await writeAdminDrive(
        (message) => deps.drives.signAsIdentity(message),
        {
          v: 1,
          album: discoveryKeyOf(shareKey),
          old,
          from: from.key,
          phone: ownDrive.key,
          drive: selfKeyOf(rt),
        },
      );
      if (signError) throw signError;
      // It can have been refused while the lists were copied.
      if (closed || !isOwnToLead(rt)) return;
      const before = knownBefore(rt.record);
      const hasLed = [...runtimes.values()].some(({ record }) => {
        return record.role === "creator" && record.takeovers !== undefined;
      });
      // Whom the lost phone had picked is not known here. Once is enough, also when more albums follow.
      if (!hasLed && !named.hasHelper()) saveNoHelper(true);
      const isLed = await leadFromHere(rt, {
        invite: { code: newInviteCode() },
        adminWords: withWord(adminWords, { word, isFollowed: isFollowedAdmin }),
        takeovers: [...takeovers, { word, before, seen: copied.seen }],
        ofPerson: undefined,
        givenAs: undefined,
        personDrive: undefined,
        joinedUpTo: undefined,
        whoJoined: undefined,
      });
      if (!isLed) return reviewLater(rt);
      log("newPhone.admin", { folder: short(id), from: short(old) });
      deps.onChanged({ cause: "enroll", folderId: id });
      adminTeller.mayTellMore();
      computerAlbums.mayTellMore();
      void writeListedNotes().catch(answerErr("notes"));
      giveNotesToConnected();
    });
  }

  /** The new Admin's drive, once it proved whose it is and has the lists. */
  async function readyAdminDrive(rt: FolderRuntime, word: AdminWord): Promise<Drive | undefined> {
    const { drive: key, phone } = word.said;
    let drive = comingAdmins.get(key);
    if (!drive) {
      drive = await openDriveWithTopic(key, {
        server: false,
        albumKey: driveAlbumKey(rt.record, key),
      });
      comingAdmins.set(key, drive);
      const stop = drive.onChange(() => {
        if (!comingAdmins.has(key)) return stop();
        void advanceAdmin(rt).catch(answerErr("newPhone.admin"));
      });
      servingMayHaveChanged();
    }
    const [identity, members] = await Promise.all([
      identityOfDrive(drive),
      readText(drive, DRIVE_PATH_MEMBERS, { timeout: 5_000 }),
    ]);
    return identity === phone && members !== null ? drive : undefined;
  }

  async function followAdminWord(rt: FolderRuntime, word: AdminWord): Promise<void> {
    const { drive: key, phone } = word.said;
    const drive = await readyAdminDrive(rt, word).catch(() => undefined);
    // It can have been refused meanwhile.
    if (closed || !isFollowedAdmin(word.said)) return;
    if (!drive) return reviewLater(rt);
    comingAdmins.delete(key);
    const name = await readDeviceName(drive, { timeout: 2_000 });
    await followHop(rt, { drive, next: { key, identity: phone, name }, word });
    armFolderWatchers(rt);
    giveNotesToConnected();
  }

  /** Nothing says when the bytes of a list came. */
  function reviewLater(rt: FolderRuntime): void {
    const { id } = rt.record;
    if (closed || reviewsWaiting.has(id)) return;
    reviewsWaiting.add(id);
    const timer = setTimeout(() => {
      retryTimers.delete(timer);
      reviewsWaiting.delete(id);
      if (runtimes.get(id) !== rt) return;
      void advanceAdmin(rt).catch(answerErr("newPhone.admin"));
    }, ADMIN_AGAIN_MS);
    retryTimers.add(timer);
  }

  interface SeenOptions {
    key: string;
    /** False: this phone decides about their role from now on, whatever the lost phone's lists say. */
    isSeen: boolean;
  }

  /** New phone, as Admin: somebody's place in the album is changed here. */
  function setSeen(runtime: FolderRuntime, options: SeenOptions): void {
    const { key, isSeen } = options;
    const { takeovers = [] } = runtime.record;
    const last = takeovers.at(-1);
    if (!last?.seen || last.seen.includes(key) === isSeen) return;
    const others = last.seen.filter((each) => each !== key);
    const seen = isSeen ? [...others, key] : others;
    patchRecord(runtime, { takeovers: [...takeovers.slice(0, -1), { ...last, seen }] });
  }

  /** New phone, as Admin: lets in whom the lost phone had let in after the copy this one started with. */
  async function takeMissedPeople(rt: FolderRuntime): Promise<void> {
    if (rt.record.role !== "creator" || !rt.record.takeovers || rt.locked) return;
    const { id } = rt.record;
    await oneChangePerAlbum(id, async () => {
      const { takeovers = [] } = rt.record;
      const last = takeovers.at(-1);
      const from = last && rt.memberDrives.get(last.word.said.from);
      if (closed || !last?.seen || !from || !signsNotes(rt)) return;
      const before = last.seen;
      const [error, seen] = await onePhotoChange(id, () =>
        takeMissed(from, {
          to: rt.selfDrive,
          seen: before,
          isOut: (drive) => isDriveOut(rt, drive),
        }),
      );
      // Not here yet: the next change of that drive looks again.
      if (error || seen === before || rt.record.takeovers !== takeovers) return;
      patchRecord(rt, { takeovers: [...takeovers.slice(0, -1), { ...last, seen }] });
      await refreshMembersFor(rt);
      armFolderWatchers(rt);
      deps.onChanged({ cause: "enroll", folderId: id });
    });
    void writeListedNotes().catch(answerErr("notes"));
  }

  /** New phone, as Admin: an "in" of the lost phone lets this one know who shows it, and its own word has to count more. */
  async function signAbove(rt: FolderRuntime, wire: MembershipNote): Promise<boolean> {
    const { shareKey, takeovers } = rt.record;
    if (!takeovers || wire.state !== "in" || !signsNotes(rt)) return false;
    const { identity, counter } = wire;
    const album = noteAlbumOf(rt);
    if (!isByAdminBefore({ ...wire, album: shareKey }, { album, verify: verifyNote })) return false;
    // Whose drives the lists have may not be known here yet: this phone may have met nobody.
    if (!mayShareAlbum(rt, identity)) return false;
    const [, note] = await writeNote(rt, (now) => {
      const known = now.notes[identity];
      if (known && (known.state === "out" || known.counter > counter)) return undefined;
      return {
        ...nextClaim(now, { identity, state: "in", now: Date.now() }),
        counter: counter + 1,
      };
    });
    return note !== undefined;
  }

  /** New phone, as Admin: whether the lost phone took them out, and this one did not let them in again. */
  function isOutBefore(rt: FolderRuntime, identity: string): boolean {
    const note = rt.record.takeovers && rt.record.notes?.[identity];
    if (note?.state !== "out") return false;
    return isByAdminBefore(note, { album: noteAlbumOf(rt), verify: verifyNote });
  }

  /** New phone, as Admin: the lost phone had taken somebody out, and the copy of its lists did not say so. */
  async function takeOffOut(rt: FolderRuntime, identity: string): Promise<void> {
    if (!rt.record.takeovers || !signsNotes(rt)) return;
    if (rt.record.answers?.[identity] === "accepted") {
      // Let in again by this phone.
      await acceptNotes(identity);
      return giveNotes(identity);
    }
    const people = await albumPeople(rt);
    const theirs = people.find(({ key, self }) => {
      return !self && presence.identities.get(key) === identity;
    });
    if (theirs) await store.removeMember(rt.record.id, theirs.key);
  }

  /** New Admin: tells the earlier Admin's phone it has the album, on every connection proven to be them. */
  async function tellHandoverDone(identity: string): Promise<void> {
    for (const rt of Array.from(runtimes.values())) {
      if (rt.record.handedBy?.identity !== identity) continue;
      for (const key of [rt.record.shareKey, ...(rt.record.pastKeys ?? [])]) {
        await tellIdentity(invitePorts, {
          identity,
          message: { kind: "handoverDone", album: deps.drives.discoveryKeyOf(key) },
          timeoutMs: 2_000,
        });
      }
    }
  }

  /** Move offers a phone has said it saw, by `identity:code`. */
  const moveSeen = new Set<string>();

  /** Drives of the Admins before this phone, whose photos a move copies. */
  function earlierAdminDrives(rt: FolderRuntime): Drive[] {
    return pastAdminKeys(rt.record).flatMap((key) => {
      const drive = rt.memberDrives.get(key) ?? rt.pastAdmins?.find((d) => d.key === key);
      return drive ? [drive] : [];
    });
  }

  /** Accept, Decline and Remove for one album run one at a time, so a move never works from a member list an Accept is changing (or the reverse). Nothing run inside may await store.respond or store.removeMember: that would wait on itself. */
  const oneChangePerAlbum = oneAtATime();
  /** Adding or deleting a photo, and an album's change of drives: one at a time per album, so no photo lands on a drive it has left. Short work only; a move's switch may wait on a peer's copy. Taken after `oneChangePerAlbum`. */
  const onePhotoChange = oneAtATime();
  /** A copy gives way to whatever waits for its album, so two copies at once would make each other start again. */
  const oneCopyAtATime = oneAtATime();
  /** The copy an album lists now, by the key of the earlier Admin's drive a move copied it from. */
  const copiedDrives = new Map<string, string>();
  /** The drives moves are filling, so a failed or killed one gives its space back. */
  const moveTargets = unfinishedMoves(fs, {
    dir: deps.storageDir,
    join: (dir, name) => path.join(dir, name),
  });
  /** Accept or Decline tapped and waiting for its turn, as folderId:requesterKey. */
  const answering = new Set<string>();

  /** Admin: moves an album from before album keys, or one handed over by an earlier Admin,
   * to new drives and records who still has to follow. Returns an error text, or
   * undefined. The record changes only once every write succeeded; the drives of a move that
   * failed are deleted. */
  async function moveAndCleanUp(rt: FolderRuntime): Promise<string | undefined> {
    // The next Admin was offered the drives this leaves: taking them over would make a second album.
    if (rt.record.handover) {
      patchRecord(rt, { handover: undefined });
      log("handover.cancelled", { folder: short(rt.record.id) });
    }
    try {
      return await moveToNewDrives(rt);
    } finally {
      await clearUnfinishedMove(rt.record.id);
    }
  }

  /** Deletes the drives named for the album's moves that the album does not use: those of a move that failed or was killed, not those it switched to. A drive that cannot be deleted stays named for the next start. Runs inside `oneChangePerAlbum`. Never rejects. */
  async function clearUnfinishedMove(albumId: string): Promise<void> {
    try {
      const saved = JSON.stringify(state);
      for (const { driveKey, albumKey } of moveTargets.targetsOf(albumId)) {
        // The album switched to this one.
        if (saved.includes(driveKey)) continue;
        // Opened with its key first: only then does the drive know where its photos are.
        const [openErr] = await deps.drives.open(driveKey, {
          timeoutMs: 5_000,
          albumKey: Buffer.from(albumKey, "hex"),
        });
        if (openErr) throw openErr;
        await deps.drives.purge(driveKey);
        log("move.targetCleared", { folder: short(albumId), drive: short(driveKey) });
      }
      moveTargets.forget(albumId);
    } catch (thrown: unknown) {
      log("error", { where: "move.targets", folder: short(albumId), err: errText(thrown) });
    }
  }

  /** At start: deletes what moves cut short by a kill left behind. */
  async function clearUnfinishedMoves(): Promise<void> {
    if (unopened) return;
    const albums = moveTargets.albums();
    await Promise.all(
      albums.map((albumId) => oneChangePerAlbum(albumId, () => clearUnfinishedMove(albumId))),
    );
  }

  /** The work of `moveAndCleanUp`. */
  async function moveToNewDrives(rt: FolderRuntime): Promise<string | undefined> {
    const record = rt.record;
    // Every move makes a fresh key: whoever had only the one before cannot read what is added from now on.
    const currentKey = record.albumKeys?.[0];
    const [keyErr, made] = deps.drives.newAlbumKey();
    if (keyErr) return `album key: ${keyErr.message}`;
    const nextKey = made;
    const keyring = await adminKeyring(record.id).catch(() => undefined);
    if (!keyring) return "the album's keyring cannot be opened";
    const nextKeys = parseAlbumKeys([nextKey, ...(record.albumKeys ?? [])]);
    const registry = await readRegistryIn(rt.folderDrive);
    await resolveSwarmKeys().catch(() => false);
    const people = new Map<string, MovingEntry>();
    const unknownNow: MovingEntry[] = [];
    // Somebody removed on an earlier version can still be listed under a second drive.
    const isGone = ({ key, addedAt }: { key: string; addedAt?: number }) =>
      wasRemoved(record.removals, { identity: presence.identities.get(key), addedAt });
    const members = Object.fromEntries(
      Object.entries(registry.members).filter(([, member]) => !isGone(member)),
    );
    const viewers = Object.fromEntries(
      Object.entries(rt.viewers).filter(([, viewer]) => !isGone(viewer)),
    );
    for (const m of Object.values(members)) {
      const identity = presence.identities.get(m.key);
      const entry: MovingEntry = {
        role: "member",
        name: m.name,
        key: m.key,
        color: m.color,
        addedAt: m.addedAt,
      };
      if (identity) people.set(identity, entry);
      else unknownNow.push(entry);
    }
    for (const v of Object.values(viewers)) {
      const identity = presence.identities.get(v.key);
      const entry: MovingEntry = {
        role: "reader",
        name: v.name,
        key: v.key,
        color: v.color,
        addedAt: v.addedAt,
      };
      if (identity) people.set(identity, entry);
      else unknownNow.push(entry);
    }
    const moving: Record<string, MovingEntry> = {};
    for (const [identity, m] of Object.entries(record.moving ?? {})) {
      if (!wasRemoved(record.removals, { identity, addedAt: m.addedAt })) moving[identity] = m;
    }
    for (const [identity, m] of people) moving[identity] = m;
    const unknown: Record<string, MovingEntry> = {};
    for (const m of [...Object.values(record.movingUnknown ?? {}), ...unknownNow]) {
      if (!isGone(m)) unknown[m.key] = m;
    }
    for (const m of Object.values(record.movingUnknown ?? {})) {
      const identity = presence.identities.get(m.key);
      if (identity && !isGone(m) && !moving[identity]) moving[identity] = m;
    }
    const copiedAdmins = earlierAdminDrives(rt);
    const [moveErr, moved] = await moveAlbum(
      { drives: deps.drives, log },
      {
        record,
        oldDrive: rt.folderDrive,
        remaining: { members, viewers },
        device: (driveKey) => deviceJson(state.name, driveKey),
        inviteCode: newInviteCode(),
        freeBytes: () => freeBytesIn(fs, deps.storageDir),
        earlierAdmins: copiedAdmins.map((drive) => ({ drive })),
        albumKey: currentKey,
        newKey: nextKey,
        keyring: keyring?.key,
        onTargets: (driveKeys) =>
          moveTargets.add(record.id, {
            targets: driveKeys.map((driveKey) => ({ driveKey, albumKey: nextKey.key })),
          }),
      },
    );
    if (moveErr) {
      log("error", { where: "move.failed", folder: short(record.id), err: moveErr.message });
      return moveErr.message;
    }
    const [openErr, fresh] = await deps.drives.open(moved.shareKey, {
      timeoutMs: deps.driveOpenTimeoutMs ?? 45_000,
      albumKey: nextKey ? Buffer.from(nextKey.key, "hex") : undefined,
    });
    if (openErr) return openErr.message;
    const oldInvite = record.invite?.code;
    const held: Record<string, string> = {};
    const dropped: string[] = [];
    if (oldInvite) {
      const waiting = pendingJoinRequests(await readRequestsFromPeers(rt), {
        registry,
        denied: deniedRequesters,
        answers: record.answers,
        declinedAsks: record.declinedAsks,
        invited: new Set(record.invited ?? []),
        linkTimes: record.invite?.links,
        viewers: new Set(Object.keys(rt.viewers)),
        removals: record.removals,
        unknownRemovals: record.unknownRemovals,
      });
      for (const w of waiting) {
        const identity = w.requesterIdentity;
        if (!w.viaInvite || !identity) continue;
        if (answering.has(`${record.id}:${w.requesterKey.toLowerCase()}`)) {
          held[identity] = record.heldAsks?.[identity] ?? oldInvite;
        } else dropped.push(identity);
      }
      for (const identity of record.invited ?? []) {
        held[identity] = record.heldAsks?.[identity] ?? oldInvite;
      }
    }
    const answers: Answers = {};
    for (const [identity, answer] of Object.entries(record.answers ?? {})) {
      if (answer === "declined") answers[identity] = answer;
    }
    const carryOver = {
      from: rt.folderDrive,
      to: fresh,
      earlier: moved.earlier,
      copies: copiedAdmins.flatMap(({ key }, position) => {
        const copyKey = moved.earlierAdmins[position];
        return copyKey === undefined || copyKey === key ? [] : [{ from: key, to: copyKey }];
      }),
      albumKey: Buffer.from(nextKey.key, "hex"),
    };
    const newKey = nextKey;
    const staying = new Map(
      await Promise.all(
        Object.keys(moving).map(
          async (identity) => [identity, await peerXwingKey(identity)] as const,
        ),
      ),
    );
    const ports = { drives: deps.drives, log };
    // The long part of the copy runs while photos are still added and deleted; they wait only for the last pass and the switch.
    const [catchUpErr] = await catchUpChanges(ports, carryOver);
    const oldDrive = rt.folderDrive;
    /** The last pass, the new key for everyone who stays, and the switch to the new drives. */
    const switchDrives = async (): Promise<string | undefined> => {
      const [carryErr] = await carryOverChanges(ports, carryOver);
      if (carryErr) return carryErr.message;
      const [rotateErr, rotated] = await rotateKeyring(
        { keyring, drives: deps.drives },
        { keys: nextKeys, staying },
      );
      if (rotateErr) {
        log("error", { where: "move.keyring", folder: short(record.id), err: rotateErr.message });
        return rotateErr.message;
      }
      /** A staying person with no entry yet (an album from before keys had none to rotate) gets a first one; a failed seal waits for that person's accepted answer. */
      const resealedIds = new Set(rotated.resealed.map((identity) => identity.toLowerCase()));
      const firstSeals: Array<[string, string]> = [];
      for (const [identity, xwingKey] of staying) {
        if (xwingKey && !resealedIds.has(identity.toLowerCase())) {
          firstSeals.push([identity, xwingKey]);
        }
      }
      const firstSealed = await Promise.all(
        firstSeals.map(async ([identity, xwingKey]) => {
          const [sealErr] = await writeKeyEntry(
            { keyring, drives: deps.drives },
            { identity, xwingKey, keys: nextKeys },
          );
          return sealErr ? undefined : identity;
        }),
      );
      const sealedIds = [
        ...rotated.resealed,
        ...firstSealed.filter((identity): identity is string => identity !== undefined),
      ];
      log("albumKey.rotated", {
        folder: short(record.id),
        resealed: rotated.resealed.length,
        kept: rotated.kept.length,
        sealed: sealedIds.length,
      });
      noteKeyEntries(record, {
        sealed: Object.fromEntries(sealedIds.map((identity) => [identity, newKey.id])),
        dropped: rotated.kept,
      });
      const pastKeys = [
        ...new Set([rt.folderDrive.key, record.shareKey, ...(record.pastKeys ?? [])]),
      ].slice(0, MAX_PAST_KEYS);
      /** Each drive still in the album is named by the key it opens with: a drive from before keys is plain. */
      const pastKeyIds: Record<string, string> = Object.fromEntries(
        pastKeys.map((key) => [key, record.pastKeyIds?.[key] ?? currentKey?.id ?? PLAIN_KEY_ID]),
      );
      for (const [position, past] of copiedAdmins.entries()) {
        if (moved.earlierAdmins[position] !== past.key) continue;
        const entry = record.earlier?.find((e) => e.key === past.key);
        // An earlier entry without a key id is a drive from before keys.
        const before = entry ? (entry.keyId ?? PLAIN_KEY_ID) : (currentKey?.id ?? PLAIN_KEY_ID);
        pastKeyIds[past.key] = record.pastKeyIds?.[past.key] ?? before;
      }
      const patch: Partial<FolderRecord> = {
        shareKey: moved.shareKey,
        driveKey: moved.driveKey,
        pastKeys,
        pastKeyIds,
        albumKeys: nextKeys,
        moves: moved.moves,
        invite: moved.invite,
        retiredInvites: oldInvite
          ? [oldInvite, ...(record.retiredInvites ?? [])]
          : record.retiredInvites,
        retiredWhy: oldInvite
          ? { ...record.retiredWhy, [oldInvite]: "replaced" }
          : record.retiredWhy,
        answers,
        heldAsks: Object.keys(held).length > 0 ? held : undefined,
        moving: Object.keys(moving).length > 0 ? moving : undefined,
        movingUnknown: Object.keys(unknown).length > 0 ? unknown : undefined,
        earlier: moved.earlier,
        earlierAdmins: moved.earlierAdmins.length > 0 ? moved.earlierAdmins : undefined,
        adminChain: undefined,
        // Each note names the share key it is about.
        notes: undefined,
        standings: withoutCounters(standingsIn(record)),
      };
      const persisted = state.folders.find((f) => f.id === record.id);
      if (!persisted) return "the album is no longer on this phone";
      const before = { ...persisted };
      const recordBefore = { ...record };
      Object.assign(record, patch);
      Object.assign(persisted, patch);
      // Saved before anything else changes: until then the old drives are the album's, and `clearUnfinishedMove` deletes the new ones.
      if (!saveState()) {
        for (const field of Object.keys(patch)) {
          Object.assign(record, { [field]: Reflect.get(recordBefore, field) });
          Object.assign(persisted, { [field]: Reflect.get(before, field) });
        }
        return "the move could not be saved";
      }
      // The next listing serves them from the new drives; the old one is cleared below.
      endVideos(rt);
      rt.folderDrive = fresh;
      rt.selfDrive = fresh;
      rt.viewers = {};
      for (const copy of carryOver.copies) copiedDrives.set(copy.from, copy.to);
      return undefined;
    };
    const switchFailed = catchUpErr
      ? catchUpErr.message
      : await onePhotoChange(record.id, switchDrives);
    if (switchFailed) {
      log("error", { where: "move.failed", folder: short(record.id), err: switchFailed });
      await deps.drives.release(fresh).catch(() => {});
      return switchFailed;
    }
    // The moved album's /folder.json names the keyring too.
    if (record.albumKeys?.length) await publishOwnKeyring(record, fresh);
    void clearOldDrive(oldDrive, { folderId: record.id, why: "moved", copiedTo: fresh });
    for (const [i, past] of copiedAdmins.entries()) {
      const copyKey = moved.earlierAdmins[i];
      if (copyKey === undefined || copyKey === past.key) continue;
      void deps.drives
        .open(copyKey, { timeoutMs: 2_000, albumKey: albumKeyOf(record) })
        .then(([openErr, copy]) => {
          if (openErr) return;
          return clearOldDrive(past, { folderId: record.id, why: "moved", copiedTo: copy });
        })
        .catch(answerErr("clearEarlierAdmin"));
    }
    joinTopic(topicOf(fresh), { server: true });
    rediscover(topicOf(fresh), fresh);
    if (oldInvite) joinTopic(inviteTopic(oldInvite, crypto), { server: true });
    serveInvite(moved.invite.code);
    log("move.start", {
      folder: short(record.id),
      moves: moved.moves,
      kept: copiedAdmins.filter((d, i) => moved.earlierAdmins[i] === d.key).length,
    });
    if (Object.keys(unknown).length > 0) {
      log("move.unknown", { folder: short(record.id), n: Object.keys(unknown).length });
    }
    for (const identity of Object.keys(moving)) {
      void deliverMoveOffers(identity).catch(answerErr("moveOffer"));
    }
    for (const identity of dropped) void deliverAnswers(identity).catch(answerErr("deliver"));
    return undefined;
  }

  /** Admin: true for an album to give a new key at start: a plain one, or one handed over, whose earlier Admin holds its key. Not while a Remove is unfinished, nor on the identity drive, which the saved-state move leaves first. */
  function needsNewKey(record: FolderRecord): boolean {
    const isPlain = !albumEncrypted(record) && !record.albumKeys?.length;
    const wasHandedOver = (record.adminChain?.length ?? 0) > 1;
    return (
      record.role === "creator" &&
      // An Originals album keeps its drives: a move would send every original to every phone again.
      record.kind !== "originals" &&
      (isPlain || wasHandedOver) &&
      // A no puts the lost phone back in the Admin's place, and it has only the key from before.
      !record.takeovers?.length &&
      !isHandedOn(record) &&
      record.lifecycle !== "leaving" &&
      record.lifecycle !== "deleting" &&
      !record.moveOwed?.length &&
      record.shareKey !== ownDrive.key
    );
  }

  /** Admin, at start: each album from before album keys, or handed over by an earlier Admin, moves once to drives with a new key, and members follow it. A failure leaves the album as it was, and the next start tries again. */
  async function moveOldAlbums(): Promise<void> {
    const waiting = [...runtimes.values()].filter(
      (runtime) => !runtime.locked && needsNewKey(runtime.record),
    );
    await Promise.all(waiting.map((runtime) => moveToNewKey(runtime)));
  }

  /** Moves one album to a new key, unless it no longer needs to; logs a failure. */
  async function moveToNewKey(runtime: FolderRuntime): Promise<void> {
    if (closed) return;
    // The same lock as Accept, Decline and Remove, so the move never works from a member list one of them is changing.
    const failed = await oneChangePerAlbum(runtime.record.id, async () => {
      const canMove = !closed && !runtime.locked;
      if (!canMove || !needsNewKey(runtime.record)) return undefined;
      const moveErr = await moveAndCleanUp(runtime);
      if (moveErr) return moveErr;
      await refreshMembersFor(runtime);
      armFolderWatchers(runtime);
      deps.onChanged({ cause: "enroll", folderId: runtime.record.id });
      log("albumKey.moved", { folder: short(runtime.record.id) });
      return undefined;
    }).catch((thrown: unknown) => errText(thrown));
    if (failed) log("albumKey.moveFailed", { folder: short(runtime.record.id), err: failed });
    void writeListedNotes().catch(answerErr("notes"));
  }

  /** Admin: true for an album whose owed move (a Remove, or a leave, whose key change failed or was cut short) is still to be made. */
  function needsOwedMove(record: FolderRecord): boolean {
    return (
      record.role === "creator" &&
      !!record.moveOwed?.length &&
      !isHandedOn(record) &&
      record.lifecycle !== "leaving" &&
      record.lifecycle !== "deleting" &&
      record.shareKey !== ownDrive.key
    );
  }

  /** Why an album's owed move did not go through the last time, such as a full disk. */
  const owedFailures = new Map<string, string>();
  /** Albums with an owed move waiting for its timer: one timer per album. */
  const owedWaiting = new Set<string>();

  /** Tries an album's owed move again later: the first wait is `owedRetryMs`, doubling up to 30 minutes. */
  function scheduleOwedMove(runtime: FolderRuntime, attempt: number): void {
    const id = runtime.record.id;
    if (closed || owedWaiting.has(id)) return;
    owedWaiting.add(id);
    const wait = Math.min(30 * 60_000, (deps.owedRetryMs ?? 60_000) * 2 ** attempt);
    const timer = setTimeout(() => {
      retryTimers.delete(timer);
      owedWaiting.delete(id);
      void moveOwedAlbum(runtime, attempt).catch(answerErr("owedMove"));
    }, wait);
    retryTimers.add(timer);
  }

  /** Retries an album's owed move under its lock; a failure schedules the next try. */
  async function moveOwedAlbum(runtime: FolderRuntime, attempt: number): Promise<void> {
    if (closed) return;
    const failed = await oneChangePerAlbum(runtime.record.id, async () => {
      if (closed || runtimes.get(runtime.record.id) !== runtime || !needsOwedMove(runtime.record)) {
        return undefined;
      }
      // A locked album reads as empty: moving it would leave its photos behind.
      if (runtime.locked) return undefined;
      // Someone on the lists is in the album, unless their Remove was saved and cut off before it took them off. An earlier version saved only the mark.
      await refreshViewers(runtime);
      const { members } = await readRegistryIn(runtime.folderDrive);
      for (const key of runtime.record.moveOwed ?? []) {
        const isListed = key in members || key in runtime.viewers;
        const isTapped = runtime.record.unknownRemovals?.[key] !== undefined;
        if (isListed && !isTapped) setMoveOwed(runtime, { key, owed: false });
      }
      const owedKeys = runtime.record.moveOwed ?? [];
      if (owedKeys.length === 0) return undefined;
      for (const key of owedKeys) {
        const failure = await finishCutShort(runtime, key);
        if (failure) return failure;
      }
      await refreshMembersFor(runtime);
      armFolderWatchers(runtime);
      deps.onChanged({ cause: "enroll", folderId: runtime.record.id });
      log("move.owedDone", { folder: short(runtime.record.id) });
      return undefined;
    }).catch((thrown: unknown) => errText(thrown));
    if (failed) owedFailures.set(runtime.record.id, failed);
    else owedFailures.delete(runtime.record.id);
    if (failed) {
      log("move.owedFailed", { folder: short(runtime.record.id), err: failed });
      scheduleOwedMove(runtime, attempt + 1);
    }
  }

  /** The identity behind a drive that may be closed since its person was taken off the lists. */
  async function identityOfGone(rt: FolderRuntime, key: string): Promise<string | undefined> {
    const known = await identityOfMember(rt, key);
    if (known !== undefined) return known;
    const people = await readPeople(rt.folderDrive, { log });
    const noted = people.find((person) => person.key === key)?.identity;
    return noted ?? (await identityOnDrive(rt, key));
  }

  /** Finishes a Remove that was cut short: all its steps again, as each does nothing when it is done already. One from an earlier version stopped after the lists were written: the note, then the rest. */
  async function finishCutShort(rt: FolderRuntime, key: string): Promise<string | undefined> {
    if (rt.record.unknownRemovals?.[key]) {
      const ports: RemoveMemberPorts = {
        ...removePorts(rt),
        identityOf: (each) => identityOfGone(rt, each),
        // `moveOwedAlbum` schedules the next try.
        finishRemove: (each, options) => endRemoval(rt, { key: each, identity: options.identity }),
      };
      const [error] = await removeFromAlbum(ports, {
        memberKey: key,
        isAdmin: true,
        handedOver: false,
      });
      return error?.message;
    }
    const identity = await identityOfGone(rt, key);
    // An earlier version marked a leave as owed too: a person who left is not told they were removed.
    const drive = rt.memberDrives.get(key) ?? viewerDeviceDrives.get(key)?.drive;
    const note = drive && (await readLeftNote(drive, { log, timeoutMs: 2_000 }));
    // One that cannot be read holds no Remove up.
    if (note?.kind !== "left") {
      const [noteErr] = await addRemovedPerson(rt.folderDrive, {
        key,
        ...(identity === undefined ? {} : { identity }),
        log,
      });
      if (noteErr) return noteErr.reason;
      return endRemoval(rt, { key, identity });
    }
    return finishRemove(rt, { key, identity });
  }

  /** How many Removes are tapped and not finished, by album. */
  const beingRemovedFrom = new Map<string, number>();

  /** Waits for an album's running key change, or makes the owed one now. Never call it while holding an album's locks. */
  async function finishOwedMove(folderId: string): Promise<void> {
    await readyPromise;
    // A Remove was tapped but has not saved its owed change yet: its turn ends first.
    if (beingRemovedFrom.has(folderId)) await oneChangePerAlbum(folderId, () => Promise.resolve());
    const runtime = runtimes.get(folderId);
    if (runtime && needsOwedMove(runtime.record)) await moveOwedAlbum(runtime, 0);
  }

  /** Seats held by people still moving, except the one who is arriving now. */
  function movingColors(rt: FolderRuntime, arriving: string | undefined): number[] {
    const held: number[] = [];
    for (const [identity, m] of Object.entries(rt.record.moving ?? {})) {
      if (identity !== arriving && m.color !== undefined) held.push(m.color);
    }
    for (const m of Object.values(rt.record.movingUnknown ?? {})) {
      if (m.color !== undefined) held.push(m.color);
    }
    return held;
  }

  /** Admin: people left out of a move whose identity is now known join `moving`.
   * Returns the identities that were added. */
  function claimUnknownMoving(): string[] {
    const claimed: string[] = [];
    let hasChanged = false;
    for (const rt of runtimes.values()) {
      if (rt.record.role !== "creator") continue;
      const waiting = Object.values(rt.record.movingUnknown ?? {});
      const persisted = state.folders.find((f) => f.id === rt.record.id);
      for (const entry of waiting) {
        const identity = presence.identities.get(entry.key);
        if (!identity) continue;
        const isRemoved = wasRemoved(rt.record.removals, { identity, addedAt: entry.addedAt });
        hasChanged = true;
        for (const target of persisted ? [rt.record, persisted] : [rt.record]) {
          if (!isRemoved && !target.moving?.[identity]) {
            target.moving = { ...target.moving, [identity]: entry };
          }
          const { [entry.key]: _claimed, ...rest } = target.movingUnknown ?? {};
          target.movingUnknown = Object.keys(rest).length > 0 ? rest : undefined;
        }
        if (isRemoved) continue;
        log("move.unknown.claimed", { folder: short(rt.record.id), identity: short(identity) });
        claimed.push(identity);
      }
    }
    if (hasChanged) saveState();
    return claimed;
  }

  /** Tells `identity` the album moved, on every connection proven to be them,
   * until their phone says it saw the offer. */
  async function deliverMoveOffers(identity: string, attempt = 0): Promise<void> {
    if (closed || !setupDone) return;
    // A block takes nobody out: they follow once it ends, and keep the album as it was until then.
    if (isTheirsBlocked(identity)) return;
    let waiting = false;
    for (const rt of Array.from(runtimes.values())) {
      const entry = rt.record.role === "creator" ? rt.record.moving?.[identity] : undefined;
      const invite = rt.record.invite;
      if (!entry || !invite || moveSeen.has(`${identity}:${invite.code}`)) continue;
      if (isYesUnsure(rt, { identity })) continue;
      waiting = true;
      await tellIdentity(invitePorts, {
        identity,
        message: {
          kind: "offer",
          code: invite.code,
          albumName: rt.record.name,
          ownerName: state.name,
          move: { from: rt.record.pastKeys ?? [], role: entry.role },
        },
        timeoutMs: 2_000,
      });
    }
    if (waiting && attempt < 5) {
      const timer = setTimeout(() => {
        retryTimers.delete(timer);
        void deliverMoveOffers(identity, attempt + 1).catch(answerErr("moveOffer"));
      }, OFFER_RESEND_MS);
      retryTimers.add(timer);
    }
  }

  /** The friend answered an invite that was waiting: it becomes open (seen) or is dropped (refused). */
  function settleOwed(sender: string, code: string, seen: boolean) {
    let changed: string | undefined;
    for (const rt of runtimes.values()) {
      const record = rt.record;
      if (record.role !== "creator" || record.invite?.code !== code || !record.offerOwed?.[sender])
        continue;
      for (const target of [record, state.folders.find((f) => f.id === record.id)]) {
        if (!target) continue;
        target.offerOwed = dropOwed(target.offerOwed, sender);
        if (seen && !target.invited?.includes(sender)) {
          target.invited = [...(target.invited ?? []), sender];
        }
        target.invitedRoles = keepInvitedRoles(
          target.invitedRoles,
          target.invited,
          target.offerOwed,
        );
      }
      changed = record.id;
      if (seen) acceptEarlierJoin(rt, { identity: sender });
      log(seen ? "offer.owed.seen" : "offer.owed.refused", { friend: short(sender) });
    }
    if (changed === undefined) return;
    saveState();
    deps.onChanged({ cause: "offer", folderId: changed });
  }

  /** Sends the waiting friend invites to `identity` on every connection proven to be them. */
  async function deliverOwedOffers(identity: string, attempt = 0): Promise<void> {
    const isBlocked = isTheirsBlocked(identity);
    if (closed || !setupDone) return;
    if (isBlocked) return;
    let waiting = false;
    const now = Date.now();
    for (const rt of Array.from(runtimes.values())) {
      const { record } = rt;
      const owedInvite = () =>
        record.role === "creator" && !record.lifecycle && liveOwed(record.offerOwed, now)[identity]
          ? record.invite
          : undefined;
      if (!owedInvite()) continue;
      const others = await othersFor(rt, identity);
      // Asked again: the invite can be taken back while the lists are read.
      const invite = owedInvite();
      if (!invite) continue;
      waiting = true;
      await tellIdentity(invitePorts, {
        identity,
        message: {
          kind: "offer",
          code: invite.code,
          albumName: record.name,
          ownerName: state.name,
          ...withOthers(others),
        },
        timeoutMs: 2_000,
      });
      log("offer.owed.sent", { friend: short(identity), n: attempt + 1 });
    }
    if (waiting && attempt < 5) {
      const timer = setTimeout(() => {
        retryTimers.delete(timer);
        void deliverOwedOffers(identity, attempt + 1).catch(answerErr("owedOffer"));
      }, OFFER_RESEND_MS);
      retryTimers.add(timer);
    }
  }

  /** Looks for `identity`'s phone on its identity topic, so a waiting invite finds it. */
  function lookFor(identity: string) {
    openPeerOutbox(identity).catch(() => undefined);
    whenClean(() =>
      network.findPeers(
        deps.drives.discoveryKeyOf(identity),
        () => [...conns.values()].some((c) => c.identityKey === identity && !c.refused),
        { drive: identity },
      ),
    );
  }

  /** Drops expired waiting invites and starts looking for the friends of the rest. */
  function resumeOwed() {
    const now = Date.now();
    let expired = 0;
    const friends = new Set<string>();
    for (const target of state.folders) {
      if (!target.offerOwed) continue;
      const live = liveOwed(target.offerOwed, now);
      expired += Object.keys(target.offerOwed).length - Object.keys(live).length;
      target.offerOwed = Object.keys(live).length > 0 ? live : undefined;
      target.invitedRoles = keepInvitedRoles(target.invitedRoles, target.invited, target.offerOwed);
      for (const id of Object.keys(live)) friends.add(id);
    }
    for (const rt of runtimes.values()) {
      const persisted = state.folders.find((f) => f.id === rt.record.id);
      rt.record.offerOwed = persisted?.offerOwed;
      rt.record.invitedRoles = persisted?.invitedRoles;
    }
    if (expired > 0) {
      saveState();
      log("offer.owed.expired", { n: expired });
    }
    for (const id of friends) lookFor(id);
  }

  /** Identities whose auto-accept is running, so a repeated Join tap doesn't start a second one. */
  const acceptingFriends = new Set<string>();
  /** Those of them to look for once more after that: the running look may be past its last try. */
  const acceptFriendAgain = new Set<string>();

  /** The friend tapped Join: find their link request on their own identity drive and accept it. */
  async function acceptOfferedFriend(identity: string): Promise<void> {
    if (acceptingFriends.has(identity)) {
      acceptFriendAgain.add(identity);
      return;
    }
    acceptingFriends.add(identity);
    try {
      for (let attempt = 0; attempt < 5 && !closed; attempt++) {
        for (const rt of Array.from(runtimes.values())) {
          const moving = isYesUnsure(rt, { identity }) ? undefined : rt.record.moving?.[identity];
          const isExpected = rt.record.invited?.includes(identity) || moving !== undefined;
          if (rt.record.role !== "creator" || !isExpected) continue;
          if (isTheirsBlocked(identity)) continue;
          await openPeerOutbox(identity).catch(() => undefined);
          await withTimeout(peerOutboxDrives.get(identity)?.update() ?? Promise.resolve(), 2_000);
          const found = (await readRequestsFromPeers(rt)).find(
            (f) => f.identity === identity && f.viaInvite,
          );
          if (!found) continue;
          const [error] = await store.respond(
            rt.record.id,
            found.request.requesterKey,
            true,
            moving?.role ?? rt.record.invitedRoles?.[identity] ?? "member",
            { askedBy: found.identity },
          );
          if (error && error.code !== PhotoError.ALREADY_ENROLLED) {
            const folder = short(rt.record.id);
            log("error", { where: "acceptOffered", folder, err: error.message });
            continue;
          }
          for (const target of [rt.record, state.folders.find((f) => f.id === rt.record.id)]) {
            if (!target) continue;
            target.invited = target.invited?.filter((i) => i !== identity);
            target.invitedRoles = keepInvitedRoles(
              target.invitedRoles,
              target.invited,
              target.offerOwed,
            );
            if (target.moving) {
              const { [identity]: _arrived, ...rest } = target.moving;
              target.moving = Object.keys(rest).length > 0 ? rest : undefined;
            }
          }
          saveState();
          deps.onChanged({ cause: "offer", folderId: rt.record.id });
        }
        if (
          ![...runtimes.values()].some(
            (rt) => rt.record.invited?.includes(identity) || rt.record.moving?.[identity],
          )
        )
          return;
        await sleep(1_000);
      }
    } finally {
      acceptingFriends.delete(identity);
      const isAskedAgain = acceptFriendAgain.delete(identity);
      if (isAskedAgain && !closed) {
        void acceptOfferedFriend(identity).catch(answerErr("acceptOffered"));
      }
    }
  }

  /** Moves being followed, by invite code. */
  const following = new Set<string>();

  /** The identity of the album's Admin. Unset for a handed-over album whose lists cannot be read yet: its record may name the earlier Admin. */
  async function adminOf(album: FolderRuntime): Promise<string | undefined> {
    const proven = await identityOfDrive(album.folderDrive).catch(() => undefined);
    if (proven !== undefined) return proven;
    const isHandedOver = (album.record.adminChain?.length ?? 0) > 1;
    return isHandedOver ? undefined : album.record.invite?.owner;
  }

  /** The Admin moved an album this phone is in: copy this phone's own photos
   * to a new drive, ask through the new code and join the new key as the same
   * local album. Only the album's own Admin can send this. */
  async function followMove(
    connId: number,
    sender: string,
    offer: Extract<FriendMessage, { kind: "offer" }>,
    move: NonNullable<Extract<FriendMessage, { kind: "offer" }>["move"]>,
  ): Promise<void> {
    const { code } = offer;
    // Following a move clears the drives before it, and a new phone never moves an album whose Admin's place it took.
    if (newPhones.mayNotDelete(sender)) {
      return log("move.ignored", { sender: short(sender), reason: "new-phone" });
    }
    const held = Array.from(runtimes.values()).filter(
      (r) => r.record.role !== "creator" && move.from.includes(r.record.shareKey),
    );
    // The sender may be the new Admin this phone has not followed yet (a Viewer reads the handover late); the offer is resent only a few times.
    for (const r of held) {
      await catchUpWithAdmin(r);
    }
    // The drive with the album's lists says who the Admin is: a saved record may still name an earlier one.
    const admins = await Promise.all(held.map((album) => adminOf(album)));
    const rt = held.find((_album, index) => admins[index] === sender);
    if (!rt) {
      const already = state.folders.some(
        (f) => f.invite?.code === code && f.invite.owner === sender,
      );
      if (already) {
        network.sendAnswer(connId, { kind: "offerSeen", code });
        return;
      }
      log("move.ignored", {
        sender: short(sender),
        reason: held.length > 0 ? "not-admin" : "no-album",
      });
      return;
    }
    // The new phone's drive can name somebody else as its holder, who then passes for the Admin.
    if (mayAdminNotDelete(rt.record)) {
      return log("move.ignored", { sender: short(sender), reason: "new-phone" });
    }
    if (state.asks.some((a) => a.code === code)) {
      network.sendAnswer(connId, { kind: "offerSeen", code });
      network.sendAnswer(connId, { kind: "offerTaken", code });
      return;
    }
    if (following.has(code)) return;
    following.add(code);
    try {
      log("move.start", { folder: short(rt.record.id), code: short(code), phase: "follow" });
      // Nothing is copied yet: the join copies this phone's photos once the album's new key is here.
      const [askErr] = await fileAsk(
        code,
        sender,
        { album: offer.albumName, owner: offer.ownerName },
        rt.record.id,
      );
      if (askErr) {
        log("error", { where: "followMove.ask", err: askErr.message });
        return;
      }
      network.sendAnswer(connId, { kind: "offerSeen", code });
      network.sendAnswer(connId, { kind: "offerTaken", code });
    } finally {
      following.delete(code);
    }
  }

  interface DeclinedNoOptions {
    connId: number;
    sender: string;
    code: string;
  }

  /** Admin: a friend's phone says it declined the invite with `code`. Moves the friend from the open invites to the declined list, and always answers so the friend can stop. */
  async function onOfferDeclined(options: DeclinedNoOptions) {
    const { connId, sender, code } = options;
    // Answered only once the albums are loaded, so a No at start-up is not lost.
    await readyPromise;
    const key = `${sender}:${code}`;
    let changed: string | undefined;
    for (const runtime of runtimes.values()) {
      const { record } = runtime;
      const holdsInvite =
        record.role === "creator" &&
        !isHandedOn(record) &&
        (record.invite?.code === code || record.heldAsks?.[sender] === code) &&
        (record.invited?.includes(sender) ||
          Boolean(record.offerOwed?.[sender]) ||
          offerWaiters.has(key));
      if (!holdsInvite) continue;
      for (const target of [record, state.folders.find((f) => f.id === record.id)]) {
        if (!target) continue;
        const left = (target.invited ?? []).filter((i) => i !== sender);
        target.invited = left.length > 0 ? left : undefined;
        target.offerOwed = dropOwed(target.offerOwed, sender);
        target.heldAsks = withoutHeld(target.heldAsks, [sender]);
        target.invitedRoles = keepInvitedRoles(
          target.invitedRoles,
          target.invited,
          target.offerOwed,
        );
        target.declinedFriends = holdDeclinedFriend(target.declinedFriends, { identity: sender });
      }
      changed = record.id;
    }
    if (changed === undefined) {
      log("offer.declined.ignored", { friend: short(sender) });
    } else {
      saveState();
      log("offer.declined", { friend: short(sender), folder: short(changed) });
      deps.onChanged({ cause: "offer", folderId: changed });
    }
    offerWaiters.get(key)?.("declined");
    network.sendAnswer(connId, { kind: "offerDeclinedSeen", code });
  }

  /** Invites from somebody of whom this phone cannot tell yet whether they share an album. */
  let unsureOffers: readonly UnsureOffer[] = [];

  function lookAtUnsureOffers(): void {
    const waiting = unsureOffers;
    unsureOffers = [];
    if (closed) return;
    for (const { connId, sender, offer } of waiting) receiveOffer(connId, sender, offer);
  }

  /** When an invite came one time to an album this phone is in, by sender and code. */
  const invitedWhileIn = new Map<string, number>();

  /** The friend side of an invite: show it, or turn it down when the sender is a stranger. */
  function receiveOffer(
    connId: number,
    sender: string,
    offer: Extract<FriendMessage, { kind: "offer" }>,
  ) {
    if (offer.move) {
      // A moved album is followed by the phones already in it, never shown as an invite.
      void followMove(connId, sender, offer, offer.move).catch((e) =>
        log("error", { where: "followMove", err: errText(e) }),
      );
      return;
    }
    const known = {
      isFriend: deps.isFriend?.(sender) ?? false,
      metSinceStart: new Set(presence.identities.values()),
      albums: servingAlbums().filter(({ isPutAway }) => !isPutAway),
      albumAdmins: new Set([
        ...state.folders.flatMap((f) => (f.invite?.owner ? [f.invite.owner] : [])),
        ...state.asks.map((a) => a.owner),
      ]),
    };
    const answer = whoseDevice(sender).isShutOut ? "refuse" : answerToOffer(sender, known);
    if (answer === "sayNothing") {
      log("offer.unsure", { sender: short(sender) });
      unsureOffers = holdUnsure(unsureOffers, { connId, sender, offer });
      return;
    }
    if (answer === "refuse") {
      log("offer.refused", { sender: short(sender), code: short(offer.code) });
      network.sendAnswer(connId, { kind: "offerRefused", code: offer.code });
      return;
    }
    if (state.declinedOffers.some((d) => d.code === offer.code && d.owner === sender)) {
      network.sendAnswer(connId, { kind: "offerDeclined", code: offer.code });
      return;
    }
    const isIn = state.folders.some((f) => {
      return f.invite?.code === offer.code && f.invite.owner === sender && !isCopyOnly(f);
    });
    const invite = `${sender}:${offer.code}`;
    const isSecond = Date.now() - (invitedWhileIn.get(invite) ?? 0) < SECOND_OFFER_MS;
    invitedWhileIn.delete(invite);
    if (isIn && !isSecond) {
      // The Remove before this invite can still be on its way. Unanswered, the invite is sent again after `OFFER_RESEND_MS`.
      invitedWhileIn.set(invite, Date.now());
      return;
    }
    if (isIn) {
      network.sendAnswer(connId, { kind: "offerSeen", code: offer.code });
      return;
    }
    state.offers = holdOffer(state.offers, {
      code: offer.code,
      owner: sender,
      albumName: offer.albumName,
      ownerName: offer.ownerName,
      ...withOthers(offer.others),
    });
    saveState();
    // A blocked person is not told: the invite is kept, and shows if they are let back in.
    if (!isTheirsBlocked(sender)) deps.onChanged({ cause: "offer" });
    network.sendAnswer(connId, { kind: "offerSeen", code: offer.code });
  }

  /** The counter of the "in" note somebody showed this phone since the start, by folderId/identity. One from before a Remove says nothing about the yes after it. */
  const cameInto = new Map<string, number>();

  interface UncollectedOptions {
    identity: string;
    /** The drives they were let in with. */
    places: readonly string[];
  }

  interface YesOptions {
    identity: string;
  }

  /** Admin: their place on the way to the album's new drives, also when this phone knows whose it is only by their ask. */
  function movingPlace(rt: FolderRuntime, options: YesOptions): MovingEntry | undefined {
    const { identity } = options;
    const { moving, movingUnknown = {}, holders = {} } = rt.record;
    const unknown = Object.values(movingUnknown).find(({ key }) => holders[key] === identity);
    return moving?.[identity] ?? unknown;
  }

  /** Admin: they were let in. A move drops the yes, and takes along everybody on the lists. A yes that is ending counts until their place is off the lists. */
  function isLetInto(rt: FolderRuntime, options: YesOptions): boolean {
    const { identity } = options;
    const isAccepted = rt.record.answers?.[identity] === "accepted";
    const isGiven = isAccepted || movingPlace(rt, { identity }) !== undefined;
    return signsNotes(rt) && (isGiven || isYesUnsure(rt, { identity }));
  }

  function isYesUnsure(rt: FolderRuntime, options: YesOptions): boolean {
    return rt.record.unsureYeses?.includes(options.identity) ?? false;
  }

  /** Admin: whether a yes given to them may have to end: they are blocked, or were while this phone could not tell. */
  function isYesInDoubt(rt: FolderRuntime, options: YesOptions): boolean {
    const { identity } = options;
    if (!isLetInto(rt, { identity })) return false;
    return isTheirsBlocked(identity) || isYesUnsure(rt, { identity });
  }

  /** Admin: this phone knows, without looking, that they took up the yes. */
  function hasComeInto(rt: FolderRuntime, options: YesOptions): boolean {
    const { identity } = options;
    const { id, notes } = rt.record;
    const shown = cameInto.get(`${id}/${identity}`);
    return shown !== undefined && shown === (notes?.[identity]?.counter ?? 0);
  }

  /** From now on they get nothing of the album, until this phone can tell. */
  function keepUnsure(rt: FolderRuntime, options: YesOptions): void {
    const { identity } = options;
    if (isYesUnsure(rt, { identity })) return;
    patchRecord(rt, { unsureYeses: [...(rt.record.unsureYeses ?? []), identity] });
    servingMayHaveChanged(identity);
  }

  /** Admin: holds back each yes of this album that is in doubt, unless this phone knows that they took it up. Returns whose were not held back before. */
  function holdBlockedYeses(rt: FolderRuntime): string[] {
    const held = acceptedInto(rt).filter((identity) => {
      const isKnown = isYesUnsure(rt, { identity }) || hasComeInto(rt, { identity });
      return !isKnown && isYesInDoubt(rt, { identity });
    });
    for (const identity of held) keepUnsure(rt, { identity });
    return held;
  }

  /** Admin: somebody let in can turn out to be another phone, or a computer, of somebody blocked. For them this is the block. */
  function holdNewlyBlocked(): void {
    if (closed) return;
    // Before anything else ends those yeses: the helper that has them is told only here.
    void named.dropBlockedYeses().catch(answerErr("blockedYes"));
    endInvites(isTheirsBlocked);
    const held = [...runtimes.values()].flatMap(holdBlockedYeses);
    for (const identity of new Set(held)) lookAtBlockedYes(identity);
  }

  function dropUnsure(rt: FolderRuntime, options: YesOptions): void {
    const { identity } = options;
    if (!isYesUnsure(rt, { identity })) return;
    const others = (rt.record.unsureYeses ?? []).filter((each) => each !== identity);
    patchRecord(rt, { unsureYeses: others.length > 0 ? others : undefined });
    servingMayHaveChanged(identity);
  }

  /** They have the album: what was held back while this phone could not tell goes to them. */
  function endUnsure(rt: FolderRuntime, options: YesOptions): void {
    const { identity } = options;
    const { id, notes } = rt.record;
    // Without a note 0: only a new one is a reason to look again.
    cameInto.set(`${id}/${identity}`, notes?.[identity]?.counter ?? 0);
    if (!isYesUnsure(rt, { identity })) return;
    dropUnsure(rt, { identity });
    void deliverAnswers(identity).catch(answerErr("deliver"));
    void deliverMoveOffers(identity).catch(answerErr("moveOffer"));
    void giveNotes(identity).catch(answerErr("notes"));
  }

  /** A connection has 30 s to prove whose it is, and shares its drives only then. */
  const OUTBOX_WAIT_MS = 35_000;

  /** Gets the asks of `identity` as their phone has them now. False when it is not here, or told nothing in time: what this phone has can then be old. */
  async function isOutboxNew(identity: string): Promise<boolean> {
    // The newest: after a restart their phone has a new key, and the connection of before closes only later.
    const phone = [...conns.values()].findLast((c) => c.identityKey === identity && !c.refused);
    const peerKey = phone?.noiseKey;
    if (peerKey === undefined) return false;
    const updating = openPeerOutbox(identity).then((drive) =>
      drive.updateFrom(peerKey, { timeoutMs: OUTBOX_WAIT_MS }),
    );
    return (
      (await withTimeout(
        updating.catch(() => false),
        OUTBOX_WAIT_MS + 1_000,
      )) ?? false
    );
  }

  /** The asks of `identity` through a link of the album that are still open; undefined while their drive cannot tell. */
  async function openAsksOf(rt: FolderRuntime, identity: string): Promise<AskedCode[] | undefined> {
    const newest = await withTimeout(readNewestOutbox(openOutbox, { identity, log }), 10_000);
    if (newest) helper.sawOutbox(newest.text, { identity, version: newest.version });
    const relayed = relayedOutbox(helper.relayed(), { identity });
    if (newest === undefined && relayed === undefined) return undefined;
    const { invite, retiredInvites = [] } = rt.record;
    const codes = new Set([invite?.code, ...retiredInvites]);
    const asked = [newest?.text, relayed].flatMap((text) => invitesAsked(text ?? ""));
    return asked.filter(({ code }) => codes.has(code));
  }

  /** The drive of somebody on the lists, also when it did not open at the start. */
  async function openedDriveOf(
    rt: FolderRuntime,
    options: DriveKeyOptions,
  ): Promise<Drive | undefined> {
    const { key } = options;
    const isViewer = rt.viewers[key] !== undefined;
    if (driveOfPerson(rt, key) === undefined) {
      if (isViewer) openViewerDevice(rt, key);
      const opening = isViewer ? viewerDevices.get(key) : loadMemberDrive(rt, key);
      await withTimeout(
        Promise.resolve(opening).catch(() => undefined),
        5_000,
      );
    }
    return driveOfPerson(rt, key);
  }

  /** Whether the drive says that its phone is in the album; undefined while that cannot be read. */
  async function isHolding(
    rt: FolderRuntime,
    options: DriveKeyOptions,
  ): Promise<boolean | undefined> {
    const drive = await openedDriveOf(rt, options);
    if (!drive || drive.stats().length === 0) return undefined;
    const waited = { timeoutMs: 5_000 };
    try {
      const marker = await drive.readSmall(HOLDING_PATH, MAX_PEER_JSON_BYTES, waited);
      if (marker !== undefined) return true;
      // Missing can also mean that it did not arrive in time: this throws then.
      await drive.readSmall(HOLDING_PATH, MAX_PEER_JSON_BYTES, { ...waited, older: false });
      return false;
    } catch {
      return undefined;
    }
  }

  interface YesAsksOptions extends UncollectedOptions {
    /** Their asks that are still open; undefined while that cannot be read. */
    asks: readonly AskedCode[] | undefined;
    /** Their phone was here and told so itself. Without that they can be from before it took up the yes. */
    isAsksNew: boolean;
  }

  /** Their drives from before the album moved: who follows was in it there. */
  function earlierPlaces(rt: FolderRuntime, options: YesOptions): string[] {
    const { identity } = options;
    const { earlier = [], holders = {} } = rt.record;
    const keys = earlier.map(({ key }) => key);
    return keys.filter((key) => (holders[key] ?? presence.identities.get(key)) === identity);
  }

  /**
   * Admin: whether somebody let in took up the yes. Their phone takes the ask off its own drive once it has it,
   * and also when they take the ask back, so a missing ask alone tells nothing. While that drive cannot be read,
   * the one in the album can tell that they did, and nothing tells that they did not: a slow phone must put nobody out.
   */
  async function findYesState(
    rt: FolderRuntime,
    options: YesAsksOptions,
  ): Promise<"collected" | "uncollected" | "unknown"> {
    const { identity, places, asks = [], isAsksNew } = options;
    if (hasComeInto(rt, { identity })) return "collected";
    const isMoving = movingPlace(rt, { identity }) !== undefined;
    // Who follows a move asks through the new link.
    const unanswered = asks.filter(({ code }) => !isMoving || code !== rt.record.invite?.code);
    const isOpen = unanswered.length > 0;
    const isOnlyPlace = places.length <= 1;
    const marks = await Promise.all(
      [...places, ...earlierPlaces(rt, { identity })].map((key) => isHolding(rt, { key })),
    );
    if (marks.includes(true)) {
      // Somebody who was out before can have the mark from then: only their own "in" note tells, once their phone is here.
      const isMarkOld = (rt.record.notes?.[identity]?.counter ?? 0) > 1;
      if (!isMarkOld) return "collected";
      if (!isOpen) return "unknown";
      // An ask still open can be for a second place of somebody who is in the album by the first.
      if (!isOnlyPlace) return "collected";
    }
    // Without word from their phone, both the open ask and the missing mark can be of an old copy that this phone has.
    if (!isOpen || !isAsksNew) return "unknown";
    return !isOnlyPlace && marks.includes(undefined) ? "unknown" : "uncollected";
  }

  interface AskTimeOptions {
    identity: string;
    askedAt: number;
  }

  /** Admin: the answer they have now covers their asks up to this one. */
  function keepAskTime(rt: FolderRuntime, options: AskTimeOptions): void {
    const { identity, askedAt } = options;
    const { declinedAsks } = rt.record;
    const newest = Math.max(askedAt, declinedAsks?.[identity] ?? askedAt);
    patchRecord(rt, { declinedAsks: { ...declinedAsks, [identity]: newest } });
  }

  /** Admin: their asks up to this one are over for good, and their phone is told. Only a newer one is a request again. */
  function endAsks(rt: FolderRuntime, options: AskTimeOptions): void {
    const { identity, askedAt } = options;
    const { answers, declinedAsks } = rt.record;
    const isOver = askedAt <= (declinedAsks?.[identity] ?? askedAt);
    if (answers?.[identity] === "declined" && isOver) return;
    setAnswer(rt, identity, "declined");
    keepAskTime(rt, { identity, askedAt });
    deps.onChanged({ cause: "request", folderId: rt.record.id });
    void deliverAnswers(identity).catch(answerErr("deliver"));
  }

  interface NewestAskOptions {
    identity: string;
    asks: readonly AskedCode[];
  }

  /** When the newest of these asks that the Admin's list can show was made. One through a link that is off hears that instead. */
  function newestListed(rt: FolderRuntime, options: NewestAskOptions): number | undefined {
    const { identity, asks } = options;
    const { invite, heldAsks } = rt.record;
    const codes = new Set([invite?.code, heldAsks?.[identity]]);
    const times = asks.flatMap(({ code, requestedAt }) => (codes.has(code) ? [requestedAt] : []));
    return times.length > 0 ? Math.max(...times) : undefined;
  }

  interface EndOpenAsksOptions {
    identity: string;
    /** Whether the block is over: what is read after that can be a new ask. */
    isTooLate: () => boolean;
  }

  /** Admin: ends what somebody blocked asks for, in every album, as far as their asks are on this phone. */
  async function endOpenAsks(options: EndOpenAsksOptions): Promise<void> {
    const { identity, isTooLate } = options;
    const asks = invitesAsked((await heldOutboxOf(identity)) ?? "");
    if (closed || isTooLate()) return;
    for (const rt of runtimes.values()) {
      const askedAt = newestListed(rt, { identity, asks });
      if (rt.record.role !== "creator" || askedAt === undefined) continue;
      // The end of their yes, which can take until their phone is on, ends the ask too.
      if (isLetInto(rt, { identity })) keepAskTime(rt, { identity, askedAt });
      else endAsks(rt, { identity, askedAt });
    }
  }

  /** Admin: an invite from before a block is a yes too, and ends with it. Nothing is sent: a Join they tap is a request like any other. */
  function endInvites(isMeant: (identity: string) => boolean): void {
    for (const rt of runtimes.values()) {
      const { role, invited = [], offerOwed = {} } = rt.record;
      if (role !== "creator") continue;
      const everyone = new Set([...invited, ...Object.keys(offerOwed)]);
      for (const identity of [...everyone].filter(isMeant)) dropInvitation(rt, { identity });
    }
  }

  /** Admin: takes back a yes that was not collected, with the place on the lists and the "in" note it gave them. */
  async function endUncollected(rt: FolderRuntime, options: YesAsksOptions): Promise<void> {
    const { identity, places, asks = [] } = options;
    const answeredAt = rt.record.declinedAsks?.[identity];
    // All of it while they are blocked. After that a newer ask than the one the yes answered is for the Admin.
    const isAll = isTheirsBlocked(identity);
    const ending = asks.filter((ask) => isAll || ask.requestedAt <= (answeredAt ?? 0));
    const askedAt = newestListed(rt, { identity, asks: ending });
    // At once, whatever the rest does. The hold stays: the lists still name them, and reading those would give them the album again.
    endAccepts(rt, { ended: [identity] });
    if (places.length === 0) await learnRemoved();
    let isOff = true;
    for (const key of places) isOff = (await endPlace(rt, { identity, key })) && isOff;
    // They never came, so it was no Remove: a later ask of theirs may reach the Admin, also through the same link.
    if (places.length > 0) {
      const { [identity]: _ended, ...removals } = rt.record.removals ?? {};
      patchRecord(rt, { removals: Object.keys(removals).length > 0 ? removals : undefined });
    }
    // Still on the lists they go on getting nothing, and the next look tries again.
    if (!isOff) return;
    // The lists as read before would put them back in the album.
    await refreshServing(rt);
    // Let in again meanwhile, a hold is about that yes.
    if (closed || rt.record.answers?.[identity] === "accepted") return;
    dropUnsure(rt, { identity });
    // Last, as the end of a place takes their answer away. The Admin may have let them in again meanwhile.
    if (askedAt !== undefined && !isLetInto(rt, { identity })) endAsks(rt, { identity, askedAt });
  }

  /** Admin: takes one drive of a yes that ended off the lists. Another phone of theirs can be in the album, and stays. False when the drive is still on them. */
  async function endPlace(rt: FolderRuntime, options: AcceptedPerson): Promise<boolean> {
    const { identity, key } = options;
    // A yes cut short had not saved whose drive it is, and a Remove of nobody known ends everybody's yes.
    if (rt.record.holders?.[key] === undefined) keepAskHolder(rt, { key, identity });
    const [failed] = await store.removeMember(rt.record.id, key, { isOnlyThisDrive: true });
    if (failed) {
      log("error", { where: "blockedAccept", err: failed.message });
      // Not on the lists yet: only the "in" note is left to end.
      await learnRemoved();
    }
    deniedRequesters.delete(key);
    if (!failed) return true;
    // Only the "out" note can have failed. Lists that cannot be read take nobody off.
    await refreshServing(rt);
    const { areNewest = false, members = [], viewers = [] } = rt.servingLists ?? {};
    const isListed = members.includes(key) || viewers.includes(key);
    return areNewest && !isListed && movingPlace(rt, { identity }) === undefined;
  }

  const oneEndingAtATime = oneAtATime();
  /** Asks this phone has are read in this time. Those it would have to wait for are not here, and the page waits. */
  const ASKS_HERE_MS = 500;

  /** Admin: everybody let into this album. */
  function acceptedInto(rt: FolderRuntime): string[] {
    const { answers, moving, movingUnknown, holders = {}, unsureYeses = [] } = rt.record;
    const unknown = Object.values(movingUnknown ?? {}).flatMap(({ key }) => holders[key] ?? []);
    const all = new Set([...Object.keys({ ...answers, ...moving }), ...unknown, ...unsureYeses]);
    return [...all].filter((identity) => isLetInto(rt, { identity }));
  }

  /** Admin: everybody let in, in whichever album. */
  function acceptedPeople(): string[] {
    return [...new Set([...runtimes.values()].flatMap(acceptedInto))];
  }

  /** Admin: a yes that somebody blocked has not collected ends for good. After an unblock they ask again. */
  async function endBlockedAccepts(): Promise<void> {
    void named.dropBlockedYeses().catch(answerErr("blockedYes"));
    // Together: one phone that is off keeps nobody else waiting.
    await Promise.all(acceptedPeople().map(endBlockedAcceptsOf));
  }

  /** News from `identity` can tell what this phone could not before. */
  function lookAtBlockedYes(identity: string): void {
    if (!setupDone || closed) return;
    const isInDoubt = [...runtimes.values()].some((rt) => isYesInDoubt(rt, { identity }));
    if (isInDoubt) void endBlockedAcceptsOf(identity).catch(answerErr("blockedAccept"));
  }

  function endBlockedAcceptsOf(identity: string): Promise<void> {
    return oneEndingAtATime(identity, async () => {
      const inDoubt = [...runtimes.values()].filter((rt) => isYesInDoubt(rt, { identity }));
      await Promise.all(inDoubt.map((rt) => settleBlockedYes(rt, { identity })));
    });
  }

  async function settleBlockedYes(rt: FolderRuntime, options: YesOptions): Promise<void> {
    const { identity } = options;
    if (hasComeInto(rt, { identity })) return endUnsure(rt, { identity });
    // Before the look, which takes as long as their phone does: nobody gets the album on a yes in doubt meanwhile.
    keepUnsure(rt, { identity });
    const holders = holdersOf(rt.record, servingOptionsOf(rt));
    const held = Object.keys(holders).filter((each) => holders[each] === identity);
    const seat = rt.record.standings?.[identity]?.seat?.key;
    const place = movingPlace(rt, { identity })?.key ?? seat;
    const places = held.length === 0 && place !== undefined ? [place] : held;
    const isAsksNew = await isOutboxNew(identity);
    const asks = await openAsksOf(rt, identity);
    const found = await findYesState(rt, { identity, places, asks, isAsksNew });
    // The Admin may have answered them again meanwhile.
    if (closed || !isYesInDoubt(rt, { identity })) return;
    if (found === "collected") endUnsure(rt, { identity });
    else if (found === "uncollected")
      await endUncollected(rt, { identity, places, asks, isAsksNew });
  }

  /** Admin: finishes each yes that was cut short by the app stopping. */
  async function finishAccepts(): Promise<void> {
    for (const runtime of [...runtimes.values()].filter(signsNotes)) {
      for (const identity of Object.keys(runtime.record.standings ?? {})) {
        const [failed] = await oneChangePerAlbum(runtime.record.id, async () => {
          const seat = runtime.record.standings?.[identity]?.seat;
          // `endBlockedAccepts` ends the yes of somebody blocked since.
          if (closed || seat === undefined || isTheirsBlocked(identity)) return ok({ ok: true });
          if (isYesUnsure(runtime, { identity })) return ok({ ok: true });
          await refreshViewers(runtime);
          return finishAccept(respondPorts(runtime), { identity, seat });
        });
        if (failed) log("error", { where: "finishAccepts", err: failed.message });
      }
    }
  }

  function resumeAsks() {
    setupDone = true;
    for (const ask of state.asks) {
      if (ask.status === "accepted") void completeAccepted(ask).catch(answerErr("complete"));
    }
    helper.start();
    named.start();
    // With a state that was not opened nothing else is, and this device does not know who it is.
    if (!unopened) {
      friendLinks.start();
      devices.start();
      newPhones.start();
      computers.start();
      phoneCodes.start();
      computersMove.mayMove();
      computerAlbums.start();
      albumPlaces.start();
      settlePlaces();
      endGivenAlbums();
      wasReplaced = isReplaced();
      reviewAdmins();
    }
    resumeOwed();
    resumeDeleted();
    holding.start();
    refreshPresence();
    for (const identity of connectedIdentities()) sendWaitingTo(identity);
    // Asked for first, so each album's leftovers are gone before it moves again.
    void clearUnfinishedMoves().catch(answerErr("unfinishedMoves"));
    void writeListedNotes().catch(answerErr("notes"));
    void learnRemoved().catch(answerErr("notes"));
    void finishAccepts().then(endBlockedAccepts).catch(answerErr("accepts"));
    void moveOldAlbums().catch(answerErr("albumKeyMove"));
    for (const runtime of runtimes.values()) {
      if (needsOwedMove(runtime.record))
        void moveOwedAlbum(runtime, 0).catch(answerErr("owedMove"));
    }
  }

  interface GivenVia {
    person: string;
    /** The album's id on the phone. */
    id: string;
    /** The person's own drive in it. */
    drive: string;
  }

  interface JoinVia {
    invite: { code: string; owner: string };
    selfNs: string;
    replaces?: string;
    adminDrive?: string;
    keyring?: string;
    albumKeys?: AlbumKey[];
    /** The text of the "in" note that came with the accept. */
    note?: string;
    /** The text of the "in" note of the helper that brought the accept. */
    helperNote?: string;
    /** The ask chose to download all of the album, and whether mobile data may be used. */
    keepAll?: AskSummary["keepAll"];
    /** The phone of this computer's person gave the album: nobody was asked, and no list will name this device. */
    given?: GivenVia;
  }

  /** Joins the album with `key`. `via` is set when the Admin accepted an ask: the
   * join then files no request (the Admin already enrolled the ask's drive) and
   * keeps the ask's drive. */
  async function joinAlbum(
    key: string,
    nameHint?: string,
    via?: JoinVia,
  ): Promise<EitherResult<SyncStatus>> {
    if (!isHexKey(key)) return err(PhotoError.INVALID_KEY, "Share key must be a 64-char hex key");
    if (
      key === ownDrive.key ||
      state.folders.some((f) => f.role === "creator" && f.shareKey === key)
    )
      return err(PhotoError.INVALID_KEY, "You already own this album");

    // Idempotency (issue #47): re-joining a folder we already hold must not
    // mint a second `FolderRecord` with a fresh id — that leaves two folders
    // pointing at the same share key and double-counts it in `folders()`.
    // Reuse the existing record/runtime instead.
    const existing = state.folders.find((f) => f.shareKey === key);
    if (existing) {
      let rt = runtimes.get(existing.id);
      if (!rt && (await lockedAtStart(existing))) {
        await listLockedAlbum(existing);
        return ok(await computeStatus());
      }
      if (!rt) {
        // Runtime was dropped (e.g. after a restart re-setup): rebuild it from
        // the persisted record so the device's own view stays consistent.
        try {
          const fd = await openDriveWithTopic(key, {
            server: false,
            albumKey: albumKeyOf(existing),
          });
          const selfDrive = await openSelfDrive(key, {
            selfNs: existing.selfNs,
            albumKey: albumKeyOf(existing),
          });
          const selfKey = selfDrive.key;
          const enrolled =
            isEnrolled(await readRegistryIn(fd), selfKey) ||
            (await isStillMember(existing, { lists: fd, selfKey }));
          const role: Role = enrolled ? "member" : "reader";
          rt = {
            record: {
              ...existing,
              role,
              driveKey: role === "reader" ? "" : selfKey,
              pending: role === "reader" ? Boolean(existing.pending) : false,
            },
            folderDrive: fd,
            selfDrive,
            memberDrives: new Map(),
            keptAt: new Map(),
            memberNameCache: new Map(),
            viewers: {},
            mounted: new Set(),
            watcherRemoves: new Set(),
            held: new Map(),
            heldBackfilled: false,
            listSeq: 0,
            lastEntries: new Map(),
            indexFetches: new Map(),
            deletedHere: new Set(),
            unheld: new Set(),
            former: [],
          };
          runtimes.set(existing.id, rt);
          void refreshServing(rt);
          await refreshMembersFor(rt);
          watchDrive(fd, rt.record.id, fd.key, "add");
          // The Admin's drive may have replicated in while we joined, before the
          // watcher existed: catch up on its name now.
          void refreshAlbumName(rt).catch(nameErr(rt));
          refreshPresence();
        } catch (e) {
          log("error", { where: "join.reopen", folder: short(existing.id), err: errText(e) });
          return ok(await computeStatus());
        }
      }
      if (via && !(await takeUpAccept(rt, via))) {
        return err(PhotoError.NOT_PENDING, "The album's lists do not name this phone yet");
      }
      // Still not enrolled: maybe the Admin approved since, else ask again.
      // A membership from before #195 was enrolled with the identity drive,
      // so it lands here and re-requests with this album's own drive.
      // A joiner who asked through an invite code never files one.
      if (rt.record.role === "reader" && !(await upgradePendingRole(rt)) && !existing.invite) {
        await fileJoinRequest(rt, rt.record.name);
        existing.pending = true;
        saveState();
        deps.onChanged({ cause: "request", folderId: rt.record.id });
      }
      return ok(await computeStatus());
    }

    // Join the folder topic first so a peer serves the drive's blocks
    // (a remote `drive.ready()` otherwise waits forever).
    // An encrypted album's key, read from the Admin's keyring (none for a plain album).
    // The key the share drive was made with: a list read just after a move may name a newer key first.
    const confirmed = via?.albumKeys?.length
      ? await confirmedAlbumKey(key, { keys: via.albumKeys, mustConfirm: Boolean(via?.replaces) })
      : undefined;
    const albumKey = confirmed?.albumKey;
    if (via?.albumKeys?.length && !albumKey) {
      return err(PhotoError.INVALID_KEY, "Cannot open album: its key cannot be confirmed yet");
    }
    const [openErr, album] = await openAlbum(joinPorts, { shareKey: key, albumKey });
    // The album's own open holds the drive from here on: the probe's extra reference is released.
    if (confirmed?.probe) await deps.drives.release(confirmed.probe).catch(() => {});
    if (openErr) return err(PhotoError.INVALID_KEY, `Cannot open album: ${openErr.message}`);
    let { folderDrive: drive, registry, folderName } = album;
    // An album handed on since the link was made: its lists are on the Admin's drive now.
    const followed = await followAdmin(
      {
        open: async (hopKey) => {
          try {
            return [null, await openDriveWithTopic(hopKey, { server: false, albumKey })];
          } catch (e) {
            return [e instanceof Error ? e : new Error(errText(e)), null];
          }
        },
        release: async () => {},
        verify: (p) => deps.drives.verifyIdentity(p),
        log,
      },
      { from: drive, chain: [key] },
    );
    // Ada's drive may never show `/admin.json` (her phone is off): the Admin who accepted
    // this ask, proven by its identity, says where the lists are.
    const said = via?.adminDrive
      ? await openDriveWithTopic(via.adminDrive, { server: false, albumKey }).catch(() => undefined)
      : undefined;
    const adminChain = said
      ? [key, said.key]
      : followed.hops.length > 0
        ? [key, ...followed.hops.map((h) => h.drive.key)]
        : undefined;
    const handedTo = said ?? followed.hops.at(-1)?.drive;
    // The link's maker may have handed the album on since: the record names who the Admin is now.
    const joinedOwner =
      (said ? undefined : followed.hops.at(-1)?.next.identity) ?? via?.invite.owner;
    if (handedTo) {
      drive = handedTo;
      registry = await readRegistryIn(handedTo);
      folderName = parseFolderName(await readText(handedTo, DRIVE_PATH_FOLDER)) || folderName;
    }
    // A move is followed only when the drive is proven to be the Admin who sent the offer.
    if (via?.replaces) {
      const { owner } = via.invite;
      let proven = await identityOfDrive(drive).catch(() => undefined);
      // They handed the album on since: each hop was checked from their own drive on.
      if (proven !== owner && !said && followed.hops.length > 0) {
        proven = await identityOfDrive(album.folderDrive).catch(() => undefined);
      }
      if (!proven || proven !== owner) {
        log("move.ignored", {
          sender: short(via.invite.owner),
          reason: proven ? "not-admin" : "unproven",
        });
        return err(PhotoError.HANDOVER_PHONE_UNPROVEN, "The album's new Admin could not be proven");
      }
    }

    // The drive this device will add photos to in this album, and the key the
    // Admin enrolls (#195).
    const selfDrive = await openSelfDrive(key, { selfNs: via?.selfNs, albumKey }).catch(
      (thrown: unknown) => {
        // What this drive holds was written with another key, or with none: every retry opens the same drive.
        const isOtherKey =
          thrown instanceof Error && Reflect.get(thrown, "code") === "DECODING_ERROR";
        if (via && isOtherKey) markUnopenable(via.invite.code, { reason: "ownDrive" });
        throw thrown;
      },
    );
    // A note from an earlier membership must not drop this one.
    await clearLeftNote(selfDrive, { log });
    for (const waiting of state.gone.filter(
      (g) => g.kind === "waitingForAdminToSeeYouLeft" && g.shareKey === key,
    )) {
      waitingWatchers.get(waiting.id)?.();
      waitingWatchers.delete(waiting.id);
      lifecycles.delete(waiting.id);
      state.gone = state.gone.filter((g) => g !== waiting);
    }
    const selfKey = selfDrive.key;
    const enrolled = isEnrolled(registry, selfKey);
    const role: Role = enrolled ? "member" : "reader";
    // Following a move: the new album is the old one, so it keeps its local id.
    const old = via?.replaces ? runtimes.get(via.replaces) : undefined;
    const folderId = old ? old.record.id : newId(deps.crypto);
    // The follow of a move copies nothing; this catch-up is its only copy, made once the album's key is held.
    let catchUp: { from: Drive; removedIds: Set<string>; own: boolean } | undefined;
    if (old && old.selfDrive.key !== selfDrive.key) {
      const own = old.record.role === "member" && enrolled;
      const removedIds = new Set<string>();
      if (own) {
        const removed = await readRemovedIn(old.folderDrive);
        const oldKey = selfKeyOf(old);
        for (const id of Object.keys(removed)) {
          if (id.startsWith(`${oldKey}:`)) removedIds.add(id.slice(oldKey.length + 1));
        }
      }
      catchUp = { from: old.selfDrive, removedIds, own };
    }
    /** The old album's drives keep the key they were made with; the new record's newest key is the move's. An album from before album keys has none, so its drives are marked `PLAIN_KEY_ID` and open with no key. */
    const oldKeyId = old ? (old.record.albumKeys?.[0]?.id ?? PLAIN_KEY_ID) : undefined;
    // Drives this follow just left come first, so the 20-entry cap never drops them in favour of older entries.
    const fresh: Record<string, string> = {};
    if (old && oldKeyId) {
      for (const driveKey of [old.record.shareKey, old.folderDrive.key, old.selfDrive.key]) {
        fresh[driveKey] ??= oldKeyId;
      }
      for (const entry of old.record.earlier ?? []) {
        if (entry.keyId) fresh[entry.key] ??= entry.keyId;
      }
      // A former drive was made with the key it was recorded under; the rest with the left album's key.
      for (const driveKey of old.record.formerSelf ?? []) {
        fresh[driveKey] ??= old.record.pastKeyIds?.[driveKey] ?? oldKeyId;
      }
    }
    for (const [driveKey, keyId] of Object.entries(old?.record.pastKeyIds ?? {})) {
      fresh[driveKey] ??= keyId;
    }
    // Earlier drives from before album keys come last, so they never take a keyed drive's place under the cap.
    for (const entry of old?.record.earlier ?? []) {
      if (!entry.keyId) fresh[entry.key] ??= PLAIN_KEY_ID;
    }
    const pastKeyIds = Object.fromEntries(Object.entries(fresh).slice(0, 20));

    if (via?.replaces) {
      const current = runtimes.get(via.replaces);
      const isSwappedMeanwhile = current !== old || switching.has(via.replaces);
      const isGiven = via.given !== undefined;
      const question = {
        code: via.invite.code,
        albumId: via.replaces,
        asks: state.asks,
        currentKey: current?.record.shareKey,
      };
      // A refused join that is still wanted keeps its request: adds stay refused, and the Admin's next connection tries it again.
      if (isSwappedMeanwhile || !(isGiven || maySwitch(question))) {
        await Promise.all([drive, selfDrive].map((opened) => deps.drives.release(opened))).catch(
          answerErr("release"),
        );
        return err(PhotoError.ALBUM_NOT_CHANGED, "The album has moved on");
      }
    }
    // Cancelled while its drives were opening. Nothing below waits before the album is added, unless it follows a move.
    const isAsk = via && !via.replaces && !via.given;
    const isCancelled = isAsk && !state.asks.some((a) => a.code === via.invite.code);
    if (isCancelled) {
      await forgetDrives(drive, selfDrive, via.selfNs);
      return err(PhotoError.NOT_PENDING, "The request was cancelled");
    }
    if (old) {
      const wasMember = old.record.role === "member" || awaitingEnrolment.has(folderId);
      if (wasMember && !enrolled) awaitingEnrolment.set(folderId, Date.now());
      else awaitingEnrolment.delete(folderId);
      switching.add(folderId);
      await retireMovedAlbum(old);
    }
    // The earlier drives it read, and those of a follow before this one that are not cleared yet: the new album's `/earlier.json` says which it still lists.
    const unreadDrives = [
      ...new Set([
        ...(old?.record.unreadDrives ?? []),
        ...(old?.record.earlier ?? []).map((e) => e.key),
      ]),
    ];

    const rt: FolderRuntime = {
      record: {
        id: folderId,
        name: old?.record.name ?? (folderName || peerName(nameHint, JOINED_PLACEHOLDER_NAME)),
        role,
        shareKey: key,
        driveKey: enrolled ? selfKey : "",
        createdAt: old?.record.createdAt ?? Date.now(),
        ...(old?.record.lifecycle ? { lifecycle: old.record.lifecycle } : {}),
        ...(old ? (old.record.kind ? { kind: old.record.kind } : {}) : { kind: "unread" as const }),
        ...(old?.record.keepAll ? { keepAll: old.record.keepAll } : {}),
        ...(!old && via?.keepAll ? { keepAll: via.keepAll } : {}),
        ...(old
          ? old.record.joinedUpTo === undefined
            ? {}
            : { joinedUpTo: old.record.joinedUpTo }
          : { joinedUpTo: 0 }),
        ...(via ? { invite: { ...via.invite, owner: joinedOwner }, selfNs: via.selfNs } : {}),
        ...(via?.albumKeys?.length
          ? { albumKeys: keysStartingWith(via.albumKeys, { first: albumKey }) }
          : {}),
        ...(via?.keyring ? { keyring: via.keyring } : {}),
        ...(via?.given
          ? {
              ofPerson: via.given.person,
              givenAs: via.given.id,
              personDrive: via.given.drive,
              retiredDrive: old?.folderDrive.key,
            }
          : {}),
        ...(adminChain ? { adminChain } : {}),
        ...(old
          ? {
              formerSelf: [...new Set([old.selfDrive.key, ...(old.record.formerSelf ?? [])])].slice(
                0,
                MAX_PAST_KEYS,
              ),
            }
          : {}),
        ...(unreadDrives.length > 0 ? { unreadDrives } : {}),
        ...(Object.keys(pastKeyIds).length > 0 ? { pastKeyIds } : {}),
        ...notesOfAccept(via, { shareKey: key, admin: joinedOwner }),
      },
      folderDrive: drive,
      selfDrive,
      memberDrives: new Map(),
      keptAt: new Map(),
      memberNameCache: new Map(),
      viewers: {},
      mounted: new Set(),
      watcherRemoves: new Set(),
      held: new Map(),
      heldBackfilled: false,
      listSeq: 0,
      lastEntries: new Map(),
      indexFetches: new Map(),
      deletedHere: new Set(),
      unheld: new Set(),
      former: [],
    };
    runtimes.set(folderId, rt);
    void refreshServing(rt);
    switching.delete(folderId);
    // A newer move this phone still has to follow leaves these drives too: adds stay refused, with no moment in between.
    const position = state.asks.findIndex((ask) => ask.code === via?.invite.code);
    for (const newer of state.asks.slice(position + 1)) {
      if (newer.replaces === folderId) newer.replacedKey = key;
    }
    /** Clears what the album's new drives replace. Only once the new record is saved: the saved one names the old drives until then. */
    function clearReplacedDrives(): void {
      if (old && !via?.given) {
        void clearRetiredDrive(old.folderDrive, { folderId }).catch(answerErr("clearRetiredDrive"));
      }
      if (unreadDrives.length > 0) {
        void clearUnreadDrives(rt.record, drive).catch(answerErr("clearUnreadDrives"));
      }
      if (catchUp) {
        const { from, removedIds, own } = catchUp;
        const endCatchUp = startCatchUp(folderId);
        const run = copyHeld(from, selfDrive, { previewsOnly: true }).then(async () => {
          // The album's photos are on new drives now: a mark is kept once the bytes are found there.
          const before = await readHeld(from, { timeoutMs: 2_000, log });
          if (before.kind === "reports") {
            (rt.heldCheck ??= createHeldCheck()).addEarlier(before.ids);
            deps.onChanged({ cause: "holders", folderId });
          }
          if (!own) return;
          await copyOwnEntries(from, selfDrive, removedIds);
          // The clear can wait long for a save, and nobody has to wait for it.
          endCatchUp();
          await clearOldDrive(from, { folderId, why: "own", copiedTo: selfDrive });
        });
        void run
          .finally(endCatchUp)
          .catch((e) =>
            log("error", { where: "move.caughtup", folder: short(folderId), err: errText(e) }),
          );
      }
    }

    if (!enrolled) {
      // Not yet a member → file a JOIN REQUEST the creator can read. An ask
      // was answered already: the Admin enrolled its drive before sending the
      // key, so the registry watcher upgrades this reader once it replicates.
      if (!via) await fileJoinRequest(rt, folderName);

      // This device becomes a (read-only) reader of the requested folder —
      // the gallery shows it as pending until the creator approves.
      state.folders.push(rt.record);
      state.activeFolderId = folderId;
      saveState();
      clearReplacedDrives();
      await readKind(rt);
      await refreshMembersFor(rt);
      // Watch the folder (creator) drive so replication updates — including
      // the creator's approval that flips this device reader → member — reach
      // this store in-session (issue #52).
      watchDrive(drive, folderId, drive.key, "add");
      // The Admin's drive may have replicated in while we joined, before the
      // watcher existed: catch up on its name and on our role now.
      void refreshAlbumName(rt).catch(nameErr(rt));
      void upgradePendingRole(rt).catch((e) =>
        log("error", { where: "upgradePendingRole", folder: short(folderId), err: errText(e) }),
      );
      refreshPresence();
      deps.onChanged({ cause: "request", folderId });
      return ok(await computeStatus());
    }

    // Already enrolled → member; make it active.
    state.folders.push(rt.record);
    state.activeFolderId = folderId;
    saveState();
    clearReplacedDrives();
    await readKind(rt);
    await refreshMembersFor(rt);
    watchDrive(drive, folderId, drive.key, "add");
    // The Admin's drive may have replicated in while we joined, before the
    // watcher existed: catch up on its name now.
    void refreshAlbumName(rt).catch(nameErr(rt));
    refreshPresence();
    deps.onChanged({ cause: "enroll", folderId });
    return ok(await computeStatus());
  }

  /** Whether an invite for `identity` stands: their phone has it, or it goes out when both are open. */
  function invitedIn(folderId: string, identity: string): boolean {
    const { invited, offerOwed } = runtimes.get(folderId)?.record ?? {};
    return invited?.includes(identity) || offerOwed?.[identity] !== undefined;
  }

  const store: PhotoStore = {
    async ready() {
      if (readyPromise) return readyPromise;
      // A transient `setup()` failure (e.g. a flaky drive store or swarm) must not
      // permanently poison the store: clear the memoized promise on rejection so
      // the next `ready()` re-runs setup instead of re-throwing the same stale
      // error forever (issue #98).
      readyPromise = setup()
        .then(resumeAsks)
        .catch((e) => {
          readyPromise = null;
          throw e;
        });
      return readyPromise;
    },

    async list(opts) {
      await readyPromise;
      if (!opts?.all) {
        const rt = activeRuntime();
        return rt ? listPhotosIn(rt) : [];
      }
      const shown = shownFolders();
      for (const [id, rt] of runtimes) {
        if (!shown.some((f) => f.id === id)) rt.listing = undefined;
      }
      const photos: Photo[] = [];
      for (const record of shown) {
        const rt = runtimes.get(record.id);
        if (rt) photos.push(...(await listPhotosIn(rt)));
      }
      return photos.sort(compareGalleryOrder);
    },

    async add(filePath, name, folderId, opts) {
      await readyPromise;
      // Thread the picker's original display name through (#99); without it the
      // stored photo would be named after the host's temp staging file rather
      // than the user's file. `addFromPath` falls back to the basename when
      // `name` is absent, so the old behaviour is preserved for nameless adds.
      const result = await addFromPath(filePath, name, folderId, opts);
      // The host staged the original and its copies for this add alone; once
      // the album holds the photo they are dead weight in the cache. A failed
      // add keeps them, so Retry can use them again.
      if (!result[0] && opts?.original) {
        for (const staged of [opts.original, filePath, opts.thumb]) {
          if (!staged || !importRoots.some((r) => isWithinRoot(path.resolve(staged), r))) continue;
          try {
            fs.unlinkSync(path.resolve(staged));
          } catch {
            // already gone
          }
        }
      }
      return result;
    },

    discardStaged(filePath) {
      const staged = path.resolve(filePath);
      if (!importRoots.some((r) => isWithinRoot(staged, r))) return;
      try {
        fs.unlinkSync(staged);
      } catch {
        // already gone
      }
    },

    /** Adds a photo from bytes uploaded in-band (browser multi-file picker):
     * stages the bytes to a temp file so the path-based flow stays the single
     * source of truth, then imports it. */
    async addBytes(name, bytes, folderId) {
      await readyPromise;
      const rt = runtimeFor(folderId);
      if (!rt) return err(PhotoError.NO_ACTIVE_FOLDER, "No album is active");
      if (rt.record.role === "reader") {
        return err(PhotoError.NOT_A_MEMBER, "Readers cannot add photos");
      }
      // Refused before the bytes are staged: a locked album writes nothing.
      if (rt.locked)
        return err(
          PhotoError.INVALID_KEY,
          "This album is locked: its key is missing, so photos cannot be added",
        );
      const safeName =
        typeof name === "string" && name.trim() ? name.trim() : `photo-${newId(deps.crypto)}`;
      const ext = path.extname(safeName).toLowerCase().replace(/^\.$/, "");
      const staged = path.join(deps.cacheDir, `upload-${newId(deps.crypto)}${ext}`);
      try {
        fs.writeFileSync(staged, bytes as Buffer);
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        return err(ErrorCode.HOST_ERROR, `Failed to stage upload: ${message}`);
      }
      try {
        // Thread the real upload filename through (#82); the staged temp file is
        // named `upload-<id>`, so without this the stored photo would be named
        // after the temp file rather than the user's file.
        return await addFromPath(staged, safeName, rt.record.id);
      } finally {
        try {
          fs.unlinkSync(staged);
        } catch {
          // already gone — nothing to clean up
        }
      }
    },

    async addVideo(request) {
      await readyPromise;
      const rt = runtimeFor(request.folderId);
      if (!rt) {
        deleteVideoFiles(request, { fs, checkImport });
        return err(PhotoError.NO_ACTIVE_FOLDER, "No album is active");
      }
      return videoJobs.run(request, (cancelSwitch) => addVideoTo(rt, { request, cancelSwitch }));
    },

    async findVideoRefusal(claim, options) {
      await readyPromise;
      const rt = runtimeFor(options.folderId);
      if (!rt) return new CoreError(PhotoError.NO_ACTIVE_FOLDER, "No album is active");
      await readKindToAdd(rt);
      const [refusedKind] = (lacksAddRight(rt) ? undefined : refuseUnknownKind(rt.record)) ?? [];
      if (refusedKind) return refusedKind;
      const refusal = await findEarlyRefusal(claim, {
        target: videoTargetOf(rt),
        freeBytes: () => freeBytesIn(fs, deps.storageDir),
        neededBytes: options.neededBytes,
      });
      return refusal ? toCoreError(refusal) : undefined;
    },

    runVideoJob: (job, work) => videoJobs.run(job, work),

    cancelAddVideo: (jobId) => videoJobs.cancel(jobId),

    async copyTo(id, albums) {
      const { jobId, ...between } = albums;
      const inTurn = <T>(run: () => Promise<T>) => oneCopyAtATime("copy", run);
      const [error, done] = await videoJobs.run({ jobId, isCopy: true }, async (cancelSwitch) => {
        const ended = await takeTurn({ cancelSwitch, inTurn }, async () => {
          await readyPromise;
          return copyOwnPhotoTo(id, { ...between, cancelSwitch });
        });
        return "kind" in ended ? [toCoreError(ended), null] : ended;
      });
      return error ? [error, null] : ok({ copied: done.copied });
    },

    async copyOut(id, share) {
      await readyPromise;
      const { folderId, batch } = share;
      const album = runtimeFor(folderId);
      if (!album || album.locked) return err(PhotoError.NOT_FOUND, `No photo ${id} to share`);
      const refusedKind = refuseUnknownKind(album.record);
      if (refusedKind) return refusedKind;
      const out = await shareBatches.run(batch, (run) => copyOutOf(album, { id, share, run }));
      log("photo.copiedOut", { folder: short(folderId), photo: short(id), outcome: out.kind });
      switch (out.kind) {
        case "copied":
          return ok({ name: out.name });
        case "cancelled":
          return err(PhotoError.REQUEST_CANCELLED, "The share is cancelled");
        case "not-found":
          return err(PhotoError.NOT_FOUND, `No photo ${id} to share`);
        case "no-small-copy":
          return err(PhotoError.UNSUPPORTED_FORMAT, "The photo has no small copy");
        case "no-room":
          return err(PhotoError.VIDEO_NO_SPACE, "disk full: no room for the file to share");
        case "not-here":
          return err(PhotoError.ORIGINAL_NOT_HERE, "Nobody who has the photo can be reached");
        case "damaged":
          return err(PhotoError.ORIGINAL_DAMAGED, "The photo is not what its record says");
        case "failed":
          return err(ErrorCode.PLUGIN_ERROR, `Could not share the photo: ${out.reason}`);
      }
    },

    cancelCopyOut(batch) {
      shareListing.drop(batch);
      return Promise.resolve(shareBatches.cancel(batch));
    },

    async saveOut({ batch, names }) {
      await readyPromise;
      const { downloadsDir } = deps;
      if (downloadsDir === undefined) return err(ErrorCode.PLUGIN_ERROR, "no Downloads folder");
      const saved = await shareBatches.run(batch, (run) =>
        saveShare(names, {
          batch,
          dir: sharedOutDir,
          to: downloadsDir,
          run,
          hasRoom: (bytes) => (freeBytesIn(fs, downloadsDir) ?? Infinity) >= bytes + SPARE_BYTES,
          hashFile: (file) =>
            hashFile(file, { fs, createHash: () => crypto.createHash("sha-256") }),
          fs,
          path,
        }),
      );
      log("photo.savedOut", { outcome: saved.kind });
      switch (saved.kind) {
        case "saved":
          shareListing.drop(batch);
          return ok({ saved: saved.saved, folder: saved.folder });
        case "cancelled":
          return err(PhotoError.REQUEST_CANCELLED, "The share is cancelled");
        case "bad-request":
          return err(ErrorCode.PLUGIN_ERROR, "These are no files of a share");
        case "not-found":
          return err(PhotoError.NOT_FOUND, "The files of the share are gone");
        case "no-room":
          return err(PhotoError.VIDEO_NO_SPACE, "disk full: no room for the files");
        case "failed":
          return err(ErrorCode.PLUGIN_ERROR, `Could not save the files: ${saved.reason}`);
      }
    },

    async remove(id, folderId) {
      await readyPromise;
      const rt = runtimeFor(folderId);
      if (!rt) return err(PhotoError.NO_ACTIVE_FOLDER, "No album is active");
      const albumId = rt.record.id;
      const own = await onePhotoChange(albumId, () => removeOwnPhoto(albumId, id));
      return own ?? removeMemberPhoto(albumId, id);
    },

    async join(key, nameHint) {
      await readyPromise;
      return joinAlbum(key, nameHint);
    },

    async enroll(code) {
      await readyPromise;
      const rt = activeRuntime();
      if (!rt) return err(PhotoError.NO_ACTIVE_FOLDER, "No album is active");
      if (rt.record.role !== "creator")
        return err(PhotoError.NOT_CREATOR, "Only the creator can enroll members");
      if (isHandedOn(rt.record))
        return err(PhotoError.HANDOVER_REFUSED, "The album has been handed over");
      if (!isHexKey(code)) {
        return err(PhotoError.INVALID_KEY, "Drive key must be a 64-char hex key");
      }
      const ownKeys = new Set([...runtimes.values()].map(selfKeyOf));
      const holder = holderOfPhoneCode(code.toLowerCase(), {
        people: await albumPeople(rt),
        self: ownDrive.key,
        identityOf: (key) => (ownKeys.has(key) ? ownDrive.key : presence.identities.get(key)),
      });
      if (holder.kind === "thisPhone") {
        return err(PhotoError.INVALID_KEY, "You cannot enroll yourself");
      }
      if (holder.kind === "collaborator") {
        return err(PhotoError.ALREADY_ENROLLED, "Member already enrolled");
      }
      const isBlocked = holder.kind === "notInAlbum" && isTheirsBlocked(holder.identity);
      // The album's key goes only to a proven identity: nobody else is listed or invited.
      // Somebody removed is refused as well: their code may prove who they are until a restart, and not after it.
      const isRemoved =
        holder.kind === "notInAlbum" &&
        identitiesOfPerson(holder.identity).some((each) => rt.record.removals?.[each]);
      const isRefused = isBlocked || isRemoved;
      if (holder.kind === "unknown" || isRefused) {
        return err(PhotoError.PHONE_CODE_UNKNOWN, "Nobody known has this phone code");
      }
      const [failed] =
        holder.kind === "viewer"
          ? await store.makeMember(rt.record.id, holder.key)
          : await store.offerAlbum(rt.record.id, holder.identity, "member");
      if (failed) return [failed, null];
      const isTurnedDown =
        holder.kind === "notInAlbum" && !invitedIn(rt.record.id, holder.identity);
      if (isTurnedDown) {
        return err(PhotoError.FRIEND_REFUSED, "The friend's phone turned the invite down");
      }
      return ok(await computeStatus());
    },
    async status() {
      await readyPromise;
      return computeStatus();
    },

    async folders() {
      await readyPromise;
      const folders: FolderSummary[] = [];
      const archived: FolderSummary[] = [];
      for (const rt of runtimes.values()) {
        (rt.record.lifecycle === "archived" ? archived : folders).push(toSummary(rt));
      }
      const deleted: DeletedAlbum[] = state.gone.flatMap((g) => {
        const notice = { id: g.id, name: g.name, adminName: g.adminName ?? DEFAULT_ASK_OWNER };
        if (g.kind === "deletedByAdmin") return g.dismissed ? [] : [notice];
        const off = phonesOffStillToDrop(g);
        return off.length > 0 ? [{ ...notice, stillToDrop: off }] : [];
      });
      const visible = state.offers.filter(({ owner }) => !isTheirsBlocked(owner));
      const offers = visible.map(shownOffer);
      return {
        folders,
        archived,
        deleted,
        activeFolderId: activeFolderId() ?? "",
        userName: state.name,
        asks: state.asks
          .filter((a) => !followsMove(a))
          .filter((a) => !offers.some((o) => o.code === a.code && o.owner === a.owner))
          .map(askSummary),
        offers,
      };
    },

    async ask(args) {
      await readyPromise;
      const check = checkAsk(args, state);
      if (check.kind === "invalid")
        return err(PhotoError.INVALID_KEY, "Invite code and owner must be 64-char hex keys");
      if (check.kind === "have-album")
        return err(PhotoError.ALREADY_ENROLLED, "You already have this album");
      if (check.kind === "known") return ok({ ask: askSummary(check.ask) });
      const { code, owner } = check;
      const pending = askInflight.get(code);
      if (pending) return (await pending) as EitherResult<{ ask: AskSummary }>;
      const filing = fileAsk(code, owner, undefined, undefined, args);
      askInflight.set(code, filing);
      try {
        return await filing;
      } finally {
        askInflight.delete(code);
      }
    },

    async addOriginal(args) {
      await readyPromise;
      return addOriginalTo(args);
    },
    async setShownFormats(shown) {
      formats.setShown(shown);
      await readyPromise;
      return ok({ ok: true });
    },
    async storage() {
      await readyPromise;
      const report = await readStorage({
        albums: () => [...runtimes.values()].map(storedAlbumOf),
        totalBytes: bytesOnPhone,
        freeBytes: () => freeBytesIn(fs, deps.storageDir) ?? 0,
        clearing: holding.clearing,
        cleared: originals.cleared,
        isLocked: () => deps.drives.isLocked(),
      });
      return ok(report);
    },
    async clearSpace(request) {
      await readyPromise;
      const rt = runtimes.get(request.folderId);
      if (!rt) return err(PhotoError.NO_ACTIVE_FOLDER, `No album ${request.folderId}`);
      if (rt.record.kind !== "originals")
        return err(PhotoError.FORBIDDEN, "Only photos of an Originals album can be cleared");
      const refused = await findLockRefusal();
      if (refused) return refused;
      await startHolding(rt);
      formats.forgetAlbum(rt.record.id);
      return ok(await holding.clear(request));
    },
    async createFolder(name, { kind } = {}) {
      await readyPromise;
      if (!name || typeof name !== "string" || !name.trim()) {
        return err(PhotoError.NAME_REQUIRED, "Album name is required");
      }
      const rt = await startFolder(name.trim(), kind);
      deps.onChanged({ cause: "enroll", folderId: rt.record.id });
      return ok({ folder: toSummary(rt) });
    },

    async setActive(folderId) {
      await readyPromise;
      const rt = runtimes.get(folderId);
      if (!rt) return err(PhotoError.FOLDER_NOT_FOUND, `No album ${folderId}`);
      // Every album stays live (synced and mounted) so the Photos page can
      // show all of them at once; mounts and spools are per album, so nothing
      // leaks between them. Switching only changes which album status describes.
      state.activeFolderId = folderId;
      saveState();
      // Issue #86/#91/#96: switching away from this folder ran `unmountRuntime`,
      // which closed + cleared `rt.memberDrives`. If we now re-activate it, those
      // member drives must be re-opened and their update watchers re-armed —
      // otherwise peer/owner live updates stop reaching the gallery after a
      // folder round-trip. Re-sync the enrolled member set from the registry
      // (idempotent when already loaded) before arming watchers.
      await refreshMembersFor(rt);
      armFolderWatchers(rt);
      deps.onChanged({ cause: "enroll", folderId });
      return ok(await computeStatus());
    },

    async setName(name) {
      await readyPromise;
      if (!name || typeof name !== "string" || !name.trim()) {
        return err(PhotoError.NAME_REQUIRED, "Name is required");
      }
      const cleanName = name.trim();
      state.name = cleanName;
      saveState();
      await ownDrive.put(DRIVE_PATH_DEVICE, await deviceJson(cleanName));
      // Update the device.json on each drive this device writes in an album
      // (creator drives and per-album member drives) to match.
      for (const rt of runtimes.values()) {
        try {
          await rt.selfDrive.put(DRIVE_PATH_DEVICE, await deviceJson(cleanName, rt.selfDrive.key));
        } catch (e) {
          const message = errMsg(e);
          console.error(`[justus] failed to update device name: ${message}`);
        }
      }
      deps.onChanged({ cause: "enroll", folderId: activeFolderId() ?? undefined });
      return ok({ name: cleanName });
    },

    async requests() {
      await readyPromise;
      const out: JoinRequest[] = [];
      const declined: DeclinedAsk[] = [];
      for (const rt of runtimes.values()) {
        if (rt.record.role !== "creator") continue;
        // Enrolled, denied and answered invite requests are not pending (#84, #85).
        const registry = await readRegistryIn(rt.folderDrive);
        const found = await readRequestsFromPeers(rt);
        // A blocked person's ask is over and never listed. One behind a yes from before the block ends with it, in `endBlockedAccepts`.
        for (const { identity, viaInvite, request } of found) {
          if (!isTheirsBlocked(identity) || isLetInto(rt, { identity })) continue;
          if (viaInvite) endAsks(rt, { identity, askedAt: request.requestedAt });
          else deniedRequesters.add(request.requesterKey);
        }
        const visible = found.filter((f) => !isTheirsBlocked(f.identity));
        for (const f of visible) {
          const key = `${f.identity}:${f.request.requestedAt}`;
          if (
            !lateAskPushed.has(key) &&
            !isRefusedReturn(f, returnFacts(rt)) &&
            linkTurnsAway(f, {
              invited: new Set(rt.record.invited),
              linkTimes: rt.record.invite?.links,
            }) !== undefined
          ) {
            lateAskPushed.add(key);
            void deliverAnswers(f.identity).catch(answerErr("deliver"));
          }
        }
        const ownPlaces = new Set(
          visible.flatMap(({ identity, viaInvite, request: { requesterKey: key } }) => {
            return asksForOwnPlace(rt, { key, identity, viaInvite }) ? [key] : [];
          }),
        );
        const others = Object.entries(registry.members).filter(([key]) => !ownPlaces.has(key));
        const pending = pendingJoinRequests(visible, {
          registry: { version: 1, members: Object.fromEntries(others) },
          denied: deniedRequesters,
          answers: rt.record.answers,
          declinedAsks: rt.record.declinedAsks,
          invited: new Set(rt.record.invited ?? []),
          linkTimes: rt.record.invite?.links,
          viewers: new Set(Object.keys(rt.viewers).filter((key) => !ownPlaces.has(key))),
          checkCodeOf: (id) => checkCode(id, crypto),
          removals: rt.record.removals,
          unknownRemovals: rt.record.unknownRemovals,
        });
        out.push(...pending);
        const declines = Object.entries(rt.record.declines ?? {});
        const shown = declines.filter(([identity]) => !isTheirsBlocked(identity));
        declined.push(
          ...declinesShown(Object.fromEntries(shown), {
            folderId: rt.record.id,
            now: Date.now(),
            listed: new Set(pending.map((r) => r.requesterIdentity ?? "")),
          }),
        );
      }
      return { requests: out, declined };
    },

    blocksChanged() {
      for (const rt of runtimes.values())
        deps.onChanged({ cause: "blocks", folderId: rt.record.id });
      // The invites of a blocked person go off the screen, and come back with them.
      if (state.offers.length > 0) deps.onChanged({ cause: "offer" });
      recheckPictures();
      friendLinks.peopleChanged();
      tellOfDevices();
      endInvites(isTheirsBlocked);
      // At once, also while the app still starts: an older look at their phone can keep the next one waiting.
      for (const rt of runtimes.values()) holdBlockedYeses(rt);
      if (!setupDone) return;
      // Whoever was blocked while an album moved follows it after the block.
      const moving = [...runtimes.values()].flatMap(({ record }) =>
        Object.keys(record.moving ?? {}),
      );
      for (const identity of new Set(moving)) {
        acceptExpected(identity);
        void deliverMoveOffers(identity).catch(answerErr("moveOffer"));
      }
      void endBlockedAccepts().catch(answerErr("blockedAccept"));
      // What was held back while they were blocked.
      for (const identity of connectedIdentities()) {
        void deliverAnswers(identity).catch(answerErr("deliver"));
      }
    },

    otherPhonesOf(identity) {
      if (!setupDone) return [];
      // A computer, or a phone that still waits, is covered by the person's block and covers nobody.
      return identitiesOfPerson(identity).filter((each) => {
        return each !== identity && identitiesOfPerson(each).includes(identity);
      });
    },

    async blockEnding({ identity: blocked }) {
      await readyPromise;
      void named.dropBlockedYeses().catch(answerErr("blockedYes"));
      const identity = blocked.toLowerCase();
      function isTheirs(each: string): boolean {
        return identitiesOfPerson(each).includes(identity);
      }
      endInvites(isTheirs);
      const theirs = acceptedPeople().filter(isTheirs);
      // Saved before the block goes. What it is about can take as long as their phone is off.
      for (const each of theirs) {
        for (const rt of runtimes.values()) {
          const isInDoubt = !hasComeInto(rt, { identity: each });
          if (isInDoubt && isLetInto(rt, { identity: each })) keepUnsure(rt, { identity: each });
        }
      }
      const askers = [
        ...identitiesOfPerson(identity),
        ...theirs,
        ...[...peerIdentities].filter(isTheirs),
      ];
      let isOver = false;
      const ending = [...new Set(askers)].map((each) => {
        return endOpenAsks({ identity: each, isTooLate: () => isOver });
      });
      await withTimeout(Promise.allSettled(ending), ASKS_HERE_MS);
      isOver = true;
      for (const each of theirs) {
        void endBlockedAcceptsOf(each).catch(answerErr("blockedAccept"));
      }
    },

    friendsChanged({ removed } = {}) {
      recheckPictures();
      friendLinks.peopleChanged();
      if (removed !== undefined) {
        const identity = removed;
        void tellFriendGone({ identity }).catch(answerErr("computer.friendGone"));
      }
      if (!setupDone) return;
      tellOfDevices();
      computerAlbums.mayTellMore();
    },

    async friendLinks() {
      await readyPromise;
      return friendLinks;
    },

    async computers() {
      await readyPromise;
      return computers;
    },

    async newPhoneCodes() {
      await readyPromise;
      return phoneCodes;
    },

    async savedAlbums() {
      await readyPromise;
      const owner = computers.read().owner?.identity;
      const albums: SavedAlbum[] = [];
      for (const { id } of shownFolders()) {
        const rt = runtimes.get(id);
        if (!rt) continue;
        const listed = await listPhotosIn(rt, { isForScreen: false });
        const { name, keepAll, keptForPerson, notice } = toSummary(rt);
        // Once the person is out of the album, there is nothing left to save.
        const isKept = notice?.kind === "removed" || keptForPerson?.endsAt !== undefined;
        const isSaving = rt.record.givenAs !== undefined && !isKept;
        const shown = isKept ? listed.filter(({ holders }) => holders?.here) : listed;
        albums.push({
          id,
          name,
          photos: isSaving ? (rt.toKeep ?? listed.length) : shown.length,
          left: isSaving ? (rt.lacking?.size ?? "unread") : undefined,
          endsAt: keptForPerson?.endsAt,
          isFull: keepAll?.paused === "noSpace",
        });
      }
      for (const album of owner === undefined ? [] : computerAlbums.given()) {
        if (runtimeGivenAs(album)) continue;
        const { id, name } = album;
        albums.push({ id, name, photos: 0, left: "unread", isFull: false });
      }
      const isPersonConnected = openConnections().some((each) => {
        return each.isProven && each.identity === owner;
      });
      return { albums, isPersonConnected };
    },

    async deletedPhotos() {
      await readyPromise;
      const origin = await deps.server.origin();
      const newest = deletedPhotos.list().slice(0, MAX_DELETED_SHOWN);
      const photos = newest.map(({ id, name, album, isVideo, file, thumb, endsAt }) => {
        const picture = thumb ?? (isVideo ? undefined : file);
        if (picture === undefined) return { id, name, album, isVideo, endsAt };
        const route = `/deleted-photos/${picture}`;
        lazyMedia.serve(route, {
          mime: guessMime(path.extname(picture)),
          open: () => Promise.resolve(path.join(deletedPhotosDir, picture)),
        });
        return { id, name, album, isVideo, thumbUrl: `${origin}${route}`, endsAt };
      });
      return { photos };
    },

    async saveDeleted(ids) {
      await readyPromise;
      const { downloadsDir } = deps;
      if (downloadsDir === undefined) return err(ErrorCode.PLUGIN_ERROR, "no Downloads folder");
      return ok(await deletedPhotos.saveTo({ ids, dir: downloadsDir }));
    },

    async pictures() {
      await readyPromise;
      return pictureCalls ? pictureCalls.pictures() : { people: [] };
    },

    async setPicture(picture) {
      await readyPromise;
      if (!pictureCalls) return err(PhotoError.UPDATE_REQUIRED, "Profile pictures are off");
      return pictureCalls.setPicture(picture);
    },

    async readStaged(filePath) {
      await readyPromise;
      if (!pictureCalls) return err(PhotoError.UPDATE_REQUIRED, "Profile pictures are off");
      return pictureCalls.readStaged(filePath);
    },

    respond(folderId, requesterKey, approve, role = "member", shown) {
      const tapped = `${folderId}:${String(requesterKey).toLowerCase()}`;
      answering.add(tapped);
      return (approve ? finishOwedMove(folderId) : Promise.resolve())
        .then(() =>
          oneChangePerAlbum(folderId, async () => {
            await readyPromise;
            const rt = runtimes.get(folderId);
            if (!rt) return err(PhotoError.FOLDER_NOT_FOUND, `No album ${folderId}`);
            if (approve && rt.locked) return lockedRefusal();
            // Letting anyone in now could seal the old key to them, or lose the owed change of a person let in again.
            if (approve && needsOwedMove(rt.record)) {
              return moveOwedRefusal(rt.record.id);
            }
            const key = String(requesterKey).toLowerCase();
            const asker = requesterIdentity.get(key);
            // Blocked while the row was still shown.
            if (approve && asker !== undefined && isTheirsBlocked(asker)) {
              return err(PhotoError.REQUEST_CANCELLED, "They are blocked");
            }
            return respondToRequest(respondPorts(rt), {
              ownPlace: ownPlaceOf(rt, { key, approve }),
              requesterKey,
              approve,
              role,
              isAdmin: rt.record.role === "creator",
              handedOver: isHandedOn(rt.record),
              hasInvite: Boolean(rt.record.invite),
              askedBy: shown?.askedBy,
              isUnseen: shown === undefined,
            });
          }),
        )
        .finally(() => answering.delete(tapped));
    },

    async turnOffInvite(folderId) {
      await readyPromise;
      const rt = runtimes.get(folderId);
      if (!rt) return err(PhotoError.FOLDER_NOT_FOUND, `No album ${folderId}`);
      if (rt.record.role !== "creator")
        return err(PhotoError.NOT_CREATOR, "Only the creator can turn off invite links");
      if (isHandedOn(rt.record))
        return err(PhotoError.HANDOVER_REFUSED, "The album has been handed over");
      const next = await withdrawInvite(invitePorts, {
        album: rt.record,
        newCode: newInviteCode(),
      });
      rt.record.invited = undefined;
      rt.record.offerOwed = undefined;
      rt.record.invitedRoles = undefined;
      rt.record.heldAsks = undefined;
      rt.record.invite = next.invite;
      if (next.retired) {
        rt.record.retiredInvites = next.retiredInvites;
        rt.record.retiredWhy = { ...rt.record.retiredWhy, [next.retired]: "turnedOff" };
      }
      const persisted = state.folders.find((f) => f.id === folderId);
      if (persisted) {
        persisted.invite = next.invite;
        persisted.invited = undefined;
        persisted.offerOwed = undefined;
        persisted.invitedRoles = undefined;
        persisted.heldAsks = undefined;
        persisted.retiredInvites = rt.record.retiredInvites;
        persisted.retiredWhy = rt.record.retiredWhy;
      }
      saveState();
      await publishLinksOff();
      serveInvite(next.invite.code);
      deps.onChanged({ cause: "request", folderId });
      for (const id of answerable()) void deliverAnswers(id).catch(answerErr("deliver"));
      return ok({ invite: { code: next.invite.code, owner: ownDrive.key } });
    },

    async setHelper({ identity }) {
      await readyPromise;
      const chosen = identity?.toLowerCase();
      if (chosen !== undefined) {
        if (!isHexKey(chosen) || chosen === ownDrive.key) {
          return err(PhotoError.INVALID_KEY, "Not the identity of somebody else");
        }
        if (albumsToHelp({ helper: chosen }).length === 0) {
          return err(
            PhotoError.NOT_FOUND,
            "Not a Collaborator in an album of this phone, nor a computer of its person",
          );
        }
      }
      const [error] = named.choose(chosen);
      const isNews = noHelperNotice.load().isDue;
      const unsaved = error ?? saveNoHelper(false);
      if (unsaved) return err(ErrorCode.HOST_ERROR, `Cannot save the helper: ${unsaved.message}`);
      for (const { record } of isNews ? runtimes.values() : []) {
        if (record.role === "creator") deps.onChanged({ cause: "enroll", folderId: record.id });
      }
      return ok({ ok: true });
    },

    async linkTurnedOff(code, owner) {
      await readyPromise;
      if (!isHexKey(code) || !isHexKey(owner)) return err(PhotoError.INVALID_KEY, "Invalid link");
      const deadline = Date.now() + 5_000;
      const text = await withTimeout(
        openPeerOutbox(owner.toLowerCase()).then(async (drive) => {
          // The list may not have replicated yet: wait, but only until the timeout.
          while (!closed && Date.now() < deadline) {
            await withTimeout(drive.update(), 3_000);
            const list = await readText(drive, DRIVE_PATH_LINKS);
            if (list !== null) return list;
            await sleep(100);
          }
          return null;
        }),
        5_000,
      ).catch(() => null);
      const turnedOff = linksOffIn(text ?? null).includes(linkOffId(code.toLowerCase(), crypto));
      return ok({ turnedOff });
    },

    async saveInviteLink(folderId, expiresAt) {
      await readyPromise;
      const rt = runtimes.get(folderId);
      if (!rt) return err(PhotoError.FOLDER_NOT_FOUND, `No album ${folderId}`);
      if (rt.record.role !== "creator" || !rt.record.invite)
        return err(PhotoError.NOT_CREATOR, "Only the creator can make invite links");
      if (isHandedOn(rt.record))
        return err(PhotoError.HANDOVER_REFUSED, "The album has been handed over");
      const now = Date.now();
      if (!Number.isInteger(expiresAt) || expiresAt <= now || expiresAt > now + MAX_LINK_MS) {
        return err(PhotoError.INVALID_LINK_TIME, "Link end time must be in the next 7 days");
      }
      if (rt.record.invite.links?.some((l) => l.to === expiresAt)) return ok({ ok: true });
      // A Remove still under way goes by the times saved with it.
      if (!rt.record.moveOwed?.length) patchRecord(rt, withoutFutureTimes(rt.record, { now }));
      const known = rt.record.invite?.links ?? [];
      const links = [...known, { from: now, to: expiresAt }].slice(-MAX_LINK_TIMES);
      patchRecord(rt, { invite: { ...rt.record.invite, links } });
      return ok({ ok: true });
    },

    async endInviteLink(folderId, endsAt) {
      await readyPromise;
      const rt = runtimes.get(folderId);
      if (!rt) return err(PhotoError.FOLDER_NOT_FOUND, `No album ${folderId}`);
      if (rt.record.role !== "creator" || !rt.record.invite)
        return err(PhotoError.NOT_CREATOR, "Only the creator can end invite links");
      if (isHandedOn(rt.record))
        return err(PhotoError.HANDOVER_REFUSED, "The album has been handed over");
      if (!Number.isSafeInteger(endsAt))
        return err(PhotoError.INVALID_LINK_TIME, "Link end time must be a whole number");
      const known = rt.record.invite.links ?? [];
      const link = known.find((l) => l.to === endsAt);
      if (!link) return err(PhotoError.LINK_NOT_FOUND, "No link of this album ends then");
      if (link.ended !== undefined) return ok({ ok: true });
      const links = known.map((l) => (l === link ? { ...l, ended: Date.now() } : l));
      rt.record.invite = { ...rt.record.invite, links };
      const persisted = state.folders.find((f) => f.id === folderId);
      if (persisted?.invite) persisted.invite = { ...persisted.invite, links };
      saveState();
      deps.onChanged({ cause: "request", folderId });
      for (const id of answerable()) void deliverAnswers(id).catch(answerErr("deliver"));
      return ok({ ok: true });
    },

    async offerAlbum(folderId, identity, role = "member") {
      if (role !== "reader" && role !== "member")
        return err(PhotoError.INVALID_ROLE, "Role must be reader or member");
      await readyPromise;
      // Read before the checks below, so no await sits between them and the send.
      const album = runtimes.get(folderId);
      const sending = `${folderId}:${identity}`;
      if (offersStarting.has(sending))
        return err(PhotoError.OFFER_PENDING, "This invite is already waiting for that friend");
      // Of two calls the first one sends, however long its reads take.
      offersStarting.add(sending);
      const isAdmin = album?.record.role === "creator";
      const reading = isAdmin ? othersFor(album, identity) : Promise.resolve(undefined);
      const others = await reading.finally(() => offersStarting.delete(sending));
      const rt = runtimes.get(folderId);
      if (!rt) return err(PhotoError.FOLDER_NOT_FOUND, `No album ${folderId}`);
      if (rt.record.role !== "creator")
        return err(PhotoError.NOT_CREATOR, "Only the creator can invite a friend");
      if (isHandedOn(rt.record))
        return err(PhotoError.HANDOVER_REFUSED, "The album has been handed over");
      if (!isHexKey(identity) || identity === ownDrive.key)
        return err(PhotoError.INVALID_KEY, "Friend key must be a 64-char hex key");
      const invite = rt.record.invite;
      if (!invite) return err(PhotoError.FOLDER_NOT_FOUND, `No invite for album ${folderId}`);
      openPeerOutbox(identity).catch((e) =>
        log("error", { where: "offerAlbum.open", err: errText(e) }),
      );
      const key = `${identity}:${invite.code}`;
      if (offerWaiters.has(key))
        return err(PhotoError.OFFER_PENDING, "This invite is already waiting for that friend");
      const reply = new Promise<"seen" | "refused" | "declined">((resolve) =>
        offerWaiters.set(key, resolve),
      );
      /** Read each time: the album may move to a new record while the invite is on its way. */
      function saved() {
        return [runtimes.get(folderId)?.record, state.folders.find((f) => f.id === folderId)];
      }
      // Their phone's first sign of this invite already counts as invited, so it is read before the send.
      const wasInvited = rt.record.invited?.includes(identity) ?? false;
      const roleBefore = rt.record.invitedRoles?.[identity];
      // Saved before it is sent: an app closed while it looks for the friend's phone still asks them at the next start.
      for (const target of saved()) {
        if (!target) continue;
        target.offerOwed = holdOwed(target.offerOwed, identity, Date.now());
        target.invitedRoles = { ...target.invitedRoles, [identity]: role };
      }
      saveState();
      function forgetOwed() {
        for (const target of saved()) {
          if (!target) continue;
          target.offerOwed = dropOwed(target.offerOwed, identity);
          target.invitedRoles = keepInvitedRoles(
            target.invitedRoles,
            target.invited,
            target.offerOwed,
          );
          // An earlier invite still stands as it was sent.
          if (wasInvited && roleBefore && target.invited?.includes(identity)) {
            target.invitedRoles = { ...target.invitedRoles, [identity]: roleBefore };
          }
        }
        saveState();
      }
      try {
        const [offerErr, offerResult] = await offerAlbumTo(invitePorts, {
          identity,
          offer: {
            code: invite.code,
            albumName: rt.record.name,
            ownerName: state.name,
            ...withOthers(others),
          },
          reply,
          reachMs: deps.offerReachMs ?? OFFER_REACH_MS,
          resendMs: OFFER_RESEND_MS,
          isClosed: () => closed,
        });
        if (offerErr?.kind === "refused") {
          forgetOwed();
          return err(PhotoError.FRIEND_REFUSED, offerErr.message);
        }
        // The friend's phone declined it again: the lists stay as the decline left them.
        if (offerResult === "declined") return ok({ ok: true });
        // Asked directly, never read off the waiting list: that one drops its oldest when many people are invited at once.
        const current = runtimes.get(folderId)?.record;
        const isEnded = takenBackOffers.has(key) || current?.invite?.code !== invite.code;
        if (isEnded || current?.moveOwed?.length) {
          // The Admin is told it was not sent, so nothing of it may let them in or ask them later.
          const moved = runtimes.get(folderId);
          if (wasInvited || !moved) forgetOwed();
          else dropInvitation(moved, { identity });
          return err(PhotoError.FRIEND_UNREACHABLE, "The invite ended while it was being sent");
        }
        if (offerErr?.kind === "unreachable") {
          const now = Date.now();
          for (const target of saved()) {
            if (!target) continue;
            target.offerOwed = holdOwed(target.offerOwed, identity, now);
            target.invitedRoles = { ...target.invitedRoles, [identity]: role };
            target.declinedFriends = withoutDeclinedFriend(target.declinedFriends, { identity });
          }
          saveState();
          log("offer.owed", { friend: short(identity), folder: short(folderId) });
          lookFor(identity);
          deps.onChanged({ cause: "offer", folderId });
          return ok({ ok: true, waiting: true });
        }
        if (offerErr) return err(PhotoError.FRIEND_UNREACHABLE, offerErr.message);
        for (const target of saved()) {
          if (!target) continue;
          target.offerOwed = dropOwed(target.offerOwed, identity);
          if (!target.invited?.includes(identity)) {
            target.invited = [...(target.invited ?? []), identity];
          }
          target.invitedRoles = { ...target.invitedRoles, [identity]: role };
          target.declinedFriends = withoutDeclinedFriend(target.declinedFriends, { identity });
        }
        saveState();
        acceptEarlierJoin(rt, { identity });
        deps.onChanged({ cause: "offer", folderId });
        return ok({ ok: true });
      } finally {
        offerWaiters.delete(key);
        takenBackOffers.delete(key);
      }
    },

    async takeBackOffer(folderId, identity) {
      await readyPromise;
      const rt = runtimes.get(folderId);
      if (!rt) return err(PhotoError.FOLDER_NOT_FOUND, `No album ${folderId}`);
      if (rt.record.role !== "creator")
        return err(PhotoError.NOT_CREATOR, "Only the creator can take back an invite");
      if (isHandedOn(rt.record))
        return err(PhotoError.HANDOVER_REFUSED, "The album has been handed over");
      if (!isHexKey(identity))
        return err(PhotoError.INVALID_KEY, "Friend key must be a 64-char hex key");
      const invite = rt.record.invite;
      if (!invite) return err(PhotoError.FOLDER_NOT_FOUND, `No invite for album ${folderId}`);
      const sending = `${identity}:${invite.code}`;
      const isBeingSent = offerWaiters.has(sending);
      const isInvited = rt.record.invited?.includes(identity) || rt.record.offerOwed?.[identity];
      if (!isInvited && !isBeingSent)
        return err(PhotoError.OFFER_GONE, "No invite to take back for that friend");
      const cardCode = rt.record.heldAsks?.[identity] ?? invite.code;
      dropInvitation(rt, { identity });
      log("offer.takenBack", { friend: short(identity), folder: short(folderId) });
      deps.onChanged({ cause: "offer", folderId });
      void tellIdentity(invitePorts, {
        identity,
        message: { kind: "offerWithdrawn", code: cardCode },
        timeoutMs: 2_000,
      }).catch(answerErr("takeBack"));
      return ok({ ok: true });
    },

    async declineOffer(code, owner) {
      await readyPromise;
      const held = state.offers.find((o) => o.code === code && o.owner === owner);
      if (!held) return err(PhotoError.OFFER_GONE, "This invite was taken back");
      state.offers = state.offers.filter((o) => o !== held);
      const waiting = state.asks.some(
        (a) => a.code === code && a.owner === owner && a.status === "waiting",
      );
      // A Join that timed out: without this the ask keeps going and the Admin gets a join request.
      if (waiting) await store.cancelAsk(code);
      state.declinedOffers = holdDeclined(state.declinedOffers, { code, owner });
      saveState();
      deps.onChanged({ cause: "offer" });
      void tellIdentity(invitePorts, {
        identity: owner,
        message: { kind: "offerDeclined", code },
        timeoutMs: 2_000,
      }).catch(answerErr("offerDeclined"));
      return ok({ ok: true });
    },

    async clearDeclinedFriend(folderId, identity) {
      await readyPromise;
      const runtime = runtimes.get(folderId);
      if (!runtime) return err(PhotoError.FOLDER_NOT_FOUND, `No album ${folderId}`);
      if (runtime.record.role !== "creator") {
        return err(PhotoError.NOT_CREATOR, "Only the creator can clear a declined invite");
      }
      if (!runtime.record.declinedFriends?.includes(identity)) {
        return ok({ ok: true });
      }
      for (const target of [runtime.record, state.folders.find((f) => f.id === folderId)]) {
        if (!target) continue;
        target.declinedFriends = withoutDeclinedFriend(target.declinedFriends, { identity });
      }
      saveState();
      deps.onChanged({ cause: "offer", folderId });
      return ok({ ok: true });
    },

    async joinOffer(code, owner) {
      await readyPromise;
      const take = offerToTake(state, { code, owner });
      if (take.kind === "gone") return err(PhotoError.OFFER_GONE, "This invite was taken back");
      let summary: AskSummary;
      if (take.kind === "file-ask") {
        const filed = await fileAsk(
          code,
          owner,
          { album: take.offer.albumName, owner: take.offer.ownerName },
          undefined,
          { firstKeepAll: JOIN_KEEP_ALL },
        );
        if (filed[0]) return filed;
        summary = filed[1].ask;
      } else {
        summary = askSummary(take.ask);
      }
      await tellIdentity(invitePorts, {
        identity: owner,
        message: { kind: "offerTaken", code },
        timeoutMs: 2_000,
      });
      return ok({ ask: summary });
    },

    async putAskAway(folderId, memberKey, askedAt) {
      await readyPromise;
      const rt = runtimes.get(folderId);
      if (!rt) return err(PhotoError.FOLDER_NOT_FOUND, `No album ${folderId}`);
      if (rt.record.role !== "creator")
        return err(PhotoError.NOT_CREATOR, "Only the Admin can answer an ask to add photos");
      if (isHandedOn(rt.record))
        return err(PhotoError.HANDOVER_REFUSED, "The album has been handed over");
      if (!isHexKey(memberKey)) {
        return err(PhotoError.INVALID_KEY, "Member key must be a 64-char hex key");
      }
      return oneChangePerAlbum(folderId, () =>
        putAskAwayNow(rt, folderId, memberKey.toLowerCase(), askedAt),
      );
    },

    async makeMember(folderId, memberKey) {
      await readyPromise;
      const rt = runtimes.get(folderId);
      if (!rt) return err(PhotoError.FOLDER_NOT_FOUND, `No album ${folderId}`);
      if (rt.locked) return lockedRefusal();
      if (rt.record.role !== "creator")
        return err(PhotoError.NOT_CREATOR, "Only the Admin can let a Viewer add photos");
      if (isHandedOn(rt.record))
        return err(PhotoError.HANDOVER_REFUSED, "The album has been handed over");
      if (!isHexKey(memberKey) || memberKey.toLowerCase() === adminKeyOf(rt).toLowerCase())
        return err(PhotoError.INVALID_KEY, "Member key must be a 64-char hex key");
      const key = memberKey.toLowerCase();
      const others = otherDrivesOf(rt, { key }).filter((each) => rt.viewers[each] !== undefined);
      // The one on the sheet last: until all are done it shows a Viewer, to try again.
      for (const other of others) {
        const [error] = await makeMemberNow(rt, folderId, other);
        // A change that stopped halfway put this one on the list of members already.
        if (error && error.code !== PhotoError.ALREADY_ENROLLED) return [error, null];
      }
      return makeMemberNow(rt, folderId, key);
    },

    async makeViewer(folderId, memberKey) {
      await readyPromise;
      const rt = runtimes.get(folderId);
      if (!rt) return err(PhotoError.FOLDER_NOT_FOUND, `No album ${folderId}`);
      if (rt.locked) return lockedRefusal();
      if (rt.record.role !== "creator")
        return err(PhotoError.NOT_CREATOR, "Only the Admin can make someone a Viewer");
      if (isHandedOn(rt.record))
        return err(PhotoError.HANDOVER_REFUSED, "The album has been handed over");
      if (!isHexKey(memberKey) || memberKey.toLowerCase() === adminKeyOf(rt).toLowerCase())
        return err(PhotoError.INVALID_KEY, "Member key must be a 64-char hex key");
      const key = memberKey.toLowerCase();
      return oneChangePerAlbum(folderId, async () => {
        // The one on the sheet last: until all are done it shows a Collaborator, to try again.
        for (const other of otherDrivesOf(rt, { key })) {
          const [error] = await makeViewerNow(rt, { key: other });
          // What this phone read last can name a drive that is off the lists by now.
          if (error && error.code !== PhotoError.NOT_FOUND) return [error, null];
        }
        return makeViewerNow(rt, { key });
      });
    },

    removeMember(folderId, memberKey, { isOnlyThisDrive } = {}) {
      beingRemovedFrom.set(folderId, (beingRemovedFrom.get(folderId) ?? 0) + 1);
      return oneChangePerAlbum(folderId, async () => {
        await readyPromise;
        const rt = runtimes.get(folderId);
        if (!rt) return err(PhotoError.FOLDER_NOT_FOUND, `No album ${folderId}`);
        if (rt.locked) return lockedRefusal();
        const key = memberKey.toLowerCase();
        const holder = await identityOfMember(rt, key);
        const who = holder && personOnLists(holder);
        const { members } = await readRegistryIn(rt.folderDrive);
        const listed = [...Object.keys(members), ...Object.keys(rt.viewers)];
        const others = who === undefined ? [] : listed.filter((each) => each !== key);
        const identities = await Promise.all(others.map((each) => identityOfMember(rt, each)));
        // Someone let in twice has two places in the album, and so has a computer of theirs that joined by itself, and their new phone: all go.
        const alsoTheirs = others.filter((_, index) => {
          if (isOnlyThisDrive) return false;
          const identity = identities[index];
          if (who === undefined || identity === undefined) return false;
          // Also a computer they took off their list before: it is nobody's now.
          const { person, formerly = [] } = whoseDevice(identity);
          return [person, ...formerly].includes(who);
        });
        const places = [key, ...alsoTheirs];
        for (const [index, each] of places.entries()) {
          const removed = await removeFromAlbum(removePorts(rt, places.slice(index + 1)), {
            memberKey: each,
            isAdmin: rt.record.role === "creator",
            handedOver: isHandedOn(rt.record),
          });
          if (!removed[0]) continue;
          // Stopped halfway, off the lists and not yet noted as removed: finished later.
          if (needsOwedMove(rt.record)) scheduleOwedMove(rt, 0);
          return removed;
        }
        return ok({ ok: true });
      }).finally(() => {
        const left = (beingRemovedFrom.get(folderId) ?? 1) - 1;
        if (left > 0) beingRemovedFrom.set(folderId, left);
        else beingRemovedFrom.delete(folderId);
      });
    },

    async report(input) {
      await readyPromise;
      const rt = runtimes.get(input.folderId);
      if (!rt) return err(PhotoError.FOLDER_NOT_FOUND, `No album ${input.folderId}`);
      return reportFlag(flagsPorts(rt), {
        about: input.about,
        reason: input.reason,
        note: input.note,
      });
    },

    async flags(args) {
      await readyPromise;
      const rt = runtimes.get(args.folderId);
      if (!rt) return err(PhotoError.FOLDER_NOT_FOUND, `No album ${args.folderId}`);
      return listReports(flagsPorts(rt));
    },

    async dismissFlag(args) {
      await readyPromise;
      const rt = runtimes.get(args.folderId);
      if (!rt) return err(PhotoError.FOLDER_NOT_FOUND, `No album ${args.folderId}`);
      return dismissReport(flagsPorts(rt), { id: args.id });
    },

    async archiveAlbum(folderId) {
      await readyPromise;
      const rt = runtimes.get(folderId);
      if (!rt) return err(PhotoError.FOLDER_NOT_FOUND, `No album ${folderId}`);
      if (rt.record.lifecycle === "archived") return ok({ ok: true });
      return changeLifecycle(rt, "archive");
    },

    async restoreAlbum(folderId) {
      await readyPromise;
      const rt = runtimes.get(folderId);
      if (!rt) return err(PhotoError.FOLDER_NOT_FOUND, `No album ${folderId}`);
      if (rt.record.lifecycle !== "archived") return ok({ ok: true });
      return changeLifecycle(rt, "restore");
    },

    async setKeepAll({ folderId, isOn, mobileData, skipsBigVideos }) {
      await readyPromise;
      const rt = runtimes.get(folderId);
      if (!rt) return err(PhotoError.FOLDER_NOT_FOUND, `No album ${folderId}`);
      if (rt.record.ofPerson && isSomebodysComputer() && !isOn) {
        return err(PhotoError.INVALID_ROLE, "Somebody's computer keeps everything in the album");
      }
      for (const target of [rt.record, state.folders.find((f) => f.id === folderId)]) {
        if (!target) continue;
        if (isOn) target.keepAll = readKeepAll({ mobileData, skipsBigVideos });
        else delete target.keepAll;
      }
      rt.keepAllPaused = undefined;
      saveState();
      log("keepAll.set", {
        folder: short(folderId),
        isOn,
        mobileData,
        skipsBigVideos: skipsBigVideos === true,
      });
      deps.onChanged({ cause: "enroll", folderId });
      keepSoon(rt);
      return ok({ ok: true });
    },

    async setNetwork({ mobileData }) {
      await readyPromise;
      if (onMobileData === mobileData) return ok({ ok: true });
      onMobileData = mobileData;
      log("network.told", { mobileData });
      for (const rt of runtimes.values()) {
        // The page lists the album again, and that starts a pass.
        if (rt.record.keepAll) deps.onChanged({ cause: "holders", folderId: rt.record.id });
        keepSoon(rt);
      }
      return ok({ ok: true });
    },

    albumOfDrive(driveKey) {
      for (const [folderId, runtime] of runtimes) {
        const holds =
          runtime.folderDrive.key === driveKey ||
          runtime.selfDrive.key === driveKey ||
          runtime.memberDrives.has(driveKey) ||
          (runtime.pastAdmins ?? []).some((drive) => drive.key === driveKey);
        if (holds) return folderId;
      }
      return undefined;
    },

    async deleteAlbum(folderId) {
      await readyPromise;
      const rt = runtimes.get(folderId);
      if (!rt) return err(PhotoError.FOLDER_NOT_FOUND, `No album ${folderId}`);
      if (rt.record.role !== "creator") {
        return err(PhotoError.NOT_CREATOR, "Only the Admin can delete an album");
      }
      if (isHandedOn(rt.record))
        return err(PhotoError.HANDOVER_REFUSED, "The album has been handed over");
      if (mayAdminNotDelete(rt.record)) return deletesTooSoon();
      if (rt.record.lifecycle === "archived") {
        return err(PhotoError.ALBUM_ARCHIVED, "Restore the album before deleting it");
      }
      return changeLifecycle(rt, "deleteForEveryone");
    },

    async leaveAlbum(folderId, shown) {
      await readyPromise;
      const rt = runtimes.get(folderId);
      if (!rt) return err(PhotoError.FOLDER_NOT_FOUND, `No album ${folderId}`);
      // An earlier version's Admin was handing the album to this phone: it may be this phone's by now, and leaving would leave it without an Admin.
      if (rt.record.takingOver) await catchUpWithAdmin(rt);
      if (rt.record.role === "creator") {
        return err(
          PhotoError.ADMIN_CANNOT_LEAVE,
          "The Admin cannot leave; delete the album instead",
        );
      }
      if (isKeptForPerson(rt.record)) {
        return err(
          PhotoError.INVALID_ROLE,
          "The person's phone leaves the album, not their computer",
        );
      }
      const { ofPerson, asPerson, notice } = rt.record;
      const isInTheirPlace = (ofPerson ?? asPerson) !== undefined && notice?.kind !== "removed";
      // The photos of the lost phone would go too.
      if (isInTheirPlace && newPhones.mayNotDelete(ownDrive.key)) return deletesTooSoon();
      if (rt.record.lifecycle === "archived") {
        return err(PhotoError.ALBUM_ARCHIVED, "Restore the album before leaving it");
      }
      try {
        const lastCopies = await holding.startLeaving(folderId);
        if (lastCopies === "unknown") {
          if (!shown?.isUnchecked) return ok({ ok: false, isUnchecked: true });
        } else if (lastCopies > (shown?.lastCopies ?? 0)) return ok({ ok: false, lastCopies });
        return await changeLifecycle(rt, "leave");
      } finally {
        holding.endLeaving(folderId);
      }
    },

    async askToAddPhotos(folderId) {
      await readyPromise;
      const rt = runtimes.get(folderId);
      if (!rt) return err(PhotoError.FOLDER_NOT_FOUND, `No such album ${folderId}`);
      const listed = rt.viewers[selfKeyOf(rt)] !== undefined;
      if (rt.record.role === "creator" || (rt.record.role === "member" && !listed)) {
        return err(PhotoError.ALREADY_ENROLLED, "You can already add photos");
      }
      if (rt.record.pending || rt.record.notice || (rt.record.role === "reader" && !listed)) {
        return err(PhotoError.INVALID_ROLE, "Only a Viewer can ask to add photos");
      }
      const { askedToAdd: previous, askPutAway: previousPutAway } = rt.record;
      const putAway = previous !== undefined && previousPutAway === previous;
      if (previous !== undefined && !putAway) return ok({ askedAt: previous });
      // A put-away ask is asked again as a strictly newer ask, so the Admin's phone sees a new card.
      const askedAt = previous === undefined ? Date.now() : Math.max(Date.now(), previous + 1);
      // Set before the write: a let-in meanwhile clears it again.
      const targets = [rt.record, state.folders.find((f) => f.id === folderId)];
      for (const target of targets) {
        if (!target) continue;
        target.askedToAdd = askedAt;
        delete target.askPutAway;
      }
      const [failed] = await writeAddAsk(rt.selfDrive, { at: askedAt });
      if (failed) {
        for (const target of targets) {
          if (!target) continue;
          if (previous === undefined) delete target.askedToAdd;
          else target.askedToAdd = previous;
          if (previousPutAway === undefined) delete target.askPutAway;
          else target.askPutAway = previousPutAway;
        }
        return err(ErrorCode.HOST_ERROR, `Cannot save the ask: ${failed.reason}`);
      }
      saveState();
      log("addAsk.sent", { folderId });
      return ok({ askedAt });
    },

    async dismissWhoLeft(folderId) {
      await readyPromise;
      const rt = runtimes.get(folderId);
      if (!rt) return err(PhotoError.FOLDER_NOT_FOUND, `No such album ${folderId}`);
      for (const target of [rt.record, state.folders.find((f) => f.id === folderId)]) {
        if (!target) continue;
        delete target.whoLeft;
        // They still come back when a phone that has them connects.
        target.photosLeftOut = target.photosLeftOut?.map((photo) => ({
          ...photo,
          isDismissed: true,
        }));
      }
      saveState();
      return ok({ ok: true });
    },

    async dismissWhoJoined(folderId) {
      await readyPromise;
      const rt = runtimes.get(folderId);
      if (!rt) return err(PhotoError.FOLDER_NOT_FOUND, `No such album ${folderId}`);
      for (const target of [rt.record, state.folders.find((f) => f.id === folderId)]) {
        if (target) delete target.whoJoined;
      }
      saveState();
      return ok({ ok: true });
    },

    async dismissAdminChanged(folderId) {
      await readyPromise;
      const rt = runtimes.get(folderId);
      if (!rt) return err(PhotoError.FOLDER_NOT_FOUND, `No such album ${folderId}`);
      delete rt.adminChanged;
      return ok({ ok: true });
    },

    async dismissAlbumNotice(folderId) {
      await readyPromise;
      const found = state.gone.find(
        (g) =>
          g.id === folderId &&
          (g.kind === "deletedForEveryone" || (g.kind === "deletedByAdmin" && !g.dismissed)),
      );
      if (!found) return err(PhotoError.FOLDER_NOT_FOUND, `No notice for ${folderId}`);
      if (found.kind === "deletedForEveryone") {
        // The record stays to offer the note; only who still has the album is forgotten.
        delete found.toDrop;
      } else if (found.passOn) {
        state.gone = state.gone.map((g) => (g === found ? { ...g, dismissed: true as const } : g));
      } else {
        state.gone = state.gone.filter((g) => g !== found);
      }
      saveState();
      deps.onChanged({ cause: "remove", folderId });
      return ok({ ok: true });
    },

    async dismissDeclinedAsk(code) {
      await readyPromise;
      const found = state.asks.find((a) => a.code === code && a.status === "declined");
      if (!found) return err(PhotoError.NOT_FOUND, `No declined request for ${code}`);
      state.asks = state.asks.filter((a) => a !== found);
      saveState();
      deps.onChanged({ cause: "ask", code });
      return ok({ ok: true });
    },

    async cancelAsk(code) {
      await readyPromise;
      const found = state.asks.find(
        (a) =>
          a.code === code &&
          (a.status === "waiting" ||
            a.status === "linkOff" ||
            (a.status === "accepted" && !followsMove(a))),
      );
      if (!found) return err(PhotoError.NOT_FOUND, `No open request for ${code}`);
      if (found.status === "linkOff") {
        // The record stays so the link is still known to be off.
        found.closed = true;
        saveState();
        deps.onChanged({ cause: "ask", code });
        return ok({ ok: true });
      }
      // Too late: the join has added the album, and takes this ask away itself.
      const isSwitching = found.replaces !== undefined && switching.has(found.replaces);
      const isAdded =
        completing.has(code) &&
        (isSwitching || state.folders.some((f) => f.shareKey === found.shareKey));
      if (isAdded) return err(PhotoError.NOT_FOUND, `The album of ${code} is already here`);
      // A join in flight stops before it adds the album: it looks for this ask once more.
      await dropEndedAsk(found);
      await helper.takeBack(code);
      return ok({ ok: true });
    },

    identity() {
      return ownDrive ? ownDrive.key : undefined;
    },

    async keyringFiles(): Promise<KeyringFilesSnapshot> {
      const albums = await Promise.all(
        [...adminKeyrings].map(async ([album, opening]) => {
          const drive = await opening;
          return { album, drive: drive.key, ...(await listKeyringFiles(drive)) };
        }),
      );
      return { albums };
    },

    debugState() {
      const driveInfo = (drive: Drive) => ({
        key: drive.key,
        ...drive.stats(),
      });
      return {
        now: Date.now(),
        ...network.debug(),
        swarmKey: ownSwarmKey() ?? null,
        identityDrive: ownDrive ? ownDrive.key : null,
        connections: [...conns].map(([conn, c]) => ({
          conn,
          noiseKey: c.noiseKey ?? null,
          identityKey: c.identityKey ?? null,
          initiator: c.initiator ?? null,
          openedAt: c.openedAt,
        })),
        peerIdentities: [...peerIdentities],
        gone: state.gone.map((g) => ({
          id: g.id,
          kind: g.kind,
          shareKey: g.shareKey,
          ...(g.listedIn ? { listedIn: g.listedIn } : {}),
          ...(g.inviteCodes ? { inviteCodes: g.inviteCodes } : {}),
          ...(g.toDrop ? { toDrop: Object.keys(g.toDrop) } : {}),
        })),
        indexedPhotos: [...contentIndex.values()].reduce((n, arr) => n + arr.length, 0),
        asks: state.asks.map((a) => ({ code: a.code, owner: a.owner, status: a.status })),
        remoteDrives: [
          ...[...peerOutboxDrives].map(([key, d]) => ({
            role: "peer-outbox",
            ...driveInfo(d),
            key,
          })),
          ...[...runtimes.values()].flatMap((rt) =>
            [...rt.memberDrives.values()].map((d) => ({
              role: "member",
              folder: rt.record.id,
              ...driveInfo(d),
            })),
          ),
        ],
        folders: [...runtimes.values()].map((rt) => ({
          id: rt.record.id,
          role: rt.record.role,
          lifecycle: rt.record.lifecycle ?? "shown",
          pending: Boolean(rt.record.pending),
          invited: rt.record.invited ?? [],
          offerOwed: rt.record.offerOwed ?? {},
          invitedRoles: rt.record.invitedRoles ?? {},
          answers: rt.record.answers ?? {},
          shareKey: rt.record.shareKey,
          folderDrive: driveInfo(rt.folderDrive),
          selfDrive: driveInfo(rt.selfDrive),
          members: [...rt.memberDrives.keys()].map((key) => ({
            key,
            swarmKey: presence.peerKeys.get(key) ?? null,
            connected: memberPresence(presence, key).connected,
          })),
          stillToDrop: Object.fromEntries(
            [...rt.held.keys()]
              .filter((key) => key !== selfKeyOf(rt))
              .map((key) => [key, stillToDropIn(rt, key, lastProof.get(rt))] as const)
              .filter(([, ids]) => ids.length > 0),
          ),
          folderOwner: {
            swarmKey: presence.peerKeys.get(adminKeyOf(rt)) ?? null,
            connected: memberPresence(presence, adminKeyOf(rt)).connected,
          },
          ...(rt.record.adminChain ? { adminChain: rt.record.adminChain } : {}),
          ...(rt.record.invite ? { inviteOwner: rt.record.invite.owner } : {}),
          ...(rt.record.handover
            ? {
                handover: {
                  to: rt.record.handover.to.key,
                  written: rt.record.handover.written === true,
                },
              }
            : {}),
          ...(rt.record.takingOver ? { takingOver: rt.record.takingOver.from } : {}),
          ...(rt.record.handedBy ? { handedBy: rt.record.handedBy.identity } : {}),
        })),
      };
    },

    async close() {
      closed = true;
      unreadNotes.close();
      for (const stop of waitingWatchers.values()) stop();
      saidYes.close();
      listAgain?.stop();
      stopHearingPlaced();
      for (const rt of runtimes.values()) rt.servingWatch?.stop();
      serving.close();
      for (const t of retryTimers) clearTimeout(t);
      retryTimers.clear();
      helper.close();
      named.close();
      friendLinks.close();
      devices.close();
      newPhones.close();
      adminTeller.close();
      phoneCodes.close();
      computers.close();
      computerAlbums.close();
      albumPlaces.close();
      clearTimeout(endTimer);
      for (const timer of putAsideTimers.values()) clearTimeout(timer);
      for (const wake of clearUnreadWakers) wake();
      // Tear down every folder: drop update watchers, unmount loopback routes,
      // and remove the per-folder spool dir so a shutdown leaves no mounts or
      // stale cache behind (#101).
      for (const rt of runtimes.values()) {
        await unmountRuntime(rt);
      }
      for (const { drive, off } of viewerDeviceDrives.values()) {
        off();
        await deps.drives.release(drive).catch(() => {});
      }
      viewerDeviceDrives.clear();
      viewerAddAsks.clear();
      try {
        await network.close();
      } catch {
        // already closed
      }
      try {
        await deps.drives.close();
      } catch {
        // already closed
      }
    },
  };

  return unopened ? unopenedStore(store, unopened) : store;
}

const UPDATE_REQUIRED_TEXT = "Update Justus to open your albums.";
const SAVED_DATA_UNREADABLE_TEXT = "Could not read the saved data.";
/** A disk error can be over at once. When it is not, the last good copy is used; without one the next start of the app tries again. */
const STATE_READS = 3;

interface SavedState {
  version: number;
  state: PersistedState;
}

interface Unopened {
  code: string;
  text: string;
}

/** What is saved cannot be read here: every call says why and nothing is read
 * or written. */
function unopenedStore(inner: PhotoStore, reason: Unopened): PhotoStore {
  const refuse = (): Promise<EitherResult<never>> => Promise.resolve(err(reason.code, reason.text));
  const fail = (): Promise<never> => Promise.reject(new Error(reason.text));
  return {
    ready: () => inner.ready(),
    // Removing a staged original is still wanted: it may carry location data.
    discardStaged: (filePath) => inner.discardStaged(filePath),
    list: fail,
    add: refuse,
    addBytes: refuse,
    addVideo: refuse,
    addOriginal: refuse,
    setShownFormats: refuse,
    storage: refuse,
    clearSpace: refuse,
    findVideoRefusal: async () => new CoreError(reason.code, reason.text),
    runVideoJob: () => Promise.resolve(err(reason.code, reason.text)),
    cancelAddVideo: () => Promise.resolve(false),
    remove: refuse,
    copyTo: refuse,
    copyOut: refuse,
    cancelCopyOut: (batch) => inner.cancelCopyOut(batch),
    saveOut: refuse,
    join: refuse,
    enroll: refuse,
    status: fail,
    folders: fail,
    ask: refuse,
    createFolder: refuse,
    setActive: refuse,
    setName: refuse,
    requests: fail,
    blocksChanged: () => {},
    otherPhonesOf: () => [],
    blockEnding: async () => {},
    friendsChanged: () => {},
    pictures: fail,
    setPicture: refuse,
    readStaged: refuse,
    makeMember: refuse,
    makeViewer: refuse,
    removeMember: refuse,
    report: refuse,
    flags: refuse,
    dismissFlag: refuse,
    respond: refuse,
    turnOffInvite: refuse,
    setHelper: refuse,
    saveInviteLink: refuse,
    endInviteLink: refuse,
    offerAlbum: refuse,
    friendLinks: fail,
    computers: fail,
    newPhoneCodes: fail,
    savedAlbums: fail,
    deletedPhotos: fail,
    saveDeleted: refuse,
    takeBackOffer: refuse,
    declineOffer: refuse,
    clearDeclinedFriend: refuse,
    joinOffer: refuse,
    archiveAlbum: refuse,
    restoreAlbum: refuse,
    setKeepAll: refuse,
    setNetwork: refuse,
    albumOfDrive: () => undefined,
    deleteAlbum: refuse,
    leaveAlbum: refuse,
    dismissAdminChanged: refuse,

    dismissWhoLeft: refuse,
    askToAddPhotos: refuse,
    putAskAway: refuse,
    dismissWhoJoined: refuse,
    dismissAlbumNotice: refuse,
    dismissDeclinedAsk: refuse,
    cancelAsk: refuse,
    linkTurnedOff: refuse,
    debugState: () => inner.debugState(),
    keyringFiles: () => inner.keyringFiles(),
    identity: () => inner.identity(),
    close: () => inner.close(),
  };
}

// Seed data: real generated JPEGs (480x320 gradients), dev only.
const SAMPLE_1 = base64ToBytes(
  "/9j/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAFAAeADASIAAhEBAxEB/8QAGgABAQADAQEAAAAAAAAAAAAAAAEEBQYCA//EACgQAQACAQIGAgEFAQAAAAAAAAABAgMEEQUSITFRYUGBcRMiQlKhMv/EABkBAQEBAQEBAAAAAAAAAAAAAAIBAAQGA//EABwRAQEBAQADAQEAAAAAAAAAAAABEQISITEDUf/aAAwDAQACEQMRAD8A6YQeYx6wQCxhALEEELGAQpEVBFxgQKRgEKRAQLGEAsQQCxhBCxAEXGVBCxAEKRgELEBAsYQCkQEQsZUEWRlQQsRUELGAQpEAQsYECxBAKRhBFxFQQpGVBCxFQQsZ0AI8ZI7QELEEApGBAsQQRcZUApEEELGVBCxAEKRgELEBApGBBcYQCxBAKRhBCxFQQsYBCxFRBcYECkQECxhAKRBAKRhBCxFQQpGARcYECxAQKRgQLEEApGBApEdAgjxmO0BCkRUEXGBApGAQpEBAsYQCxBALGEELEVBFxlQQsQBCkYBCkQECxhALEBELGVBFkZUELEVBCxgEKRAELGBAsQQCkYQRcRUEKRlQQsRUELGAQsRUELGBBcZ0Ag8bjsEEXGVAKRBBCxlQQpEAQpGAQsQECkYEFxhALEEApGEELEVBCxgEKRFRBcYECkQECxhAKRBAKRhBCxFQZWk0c55577xjj/VS3PdfDFhyZrbY6zPtm4+F/OXJ9VZ1aVx1itIiIj4hVfC/pb8Y0cP00d6zP5mUnh+nntSY/FpZSMPlf61+Xhcd8WT6swcuHJhttkrMeJ+Jb55vSuSs1vETE/ElKU/Sz658ZWs0c4J56dcc/wCMR9Y+ssvsQCkUECkQQQsZUEWRFQQsZ0Ag8ZI7QEKRAQLGEAsQQCxhBCxFQRcZUELEAQpGAQpEBAsYQCxARCxlQRZGVBCxFQQsYBCkQBCxgQLEEApGfbS4J1GaK/xjrafTcxEVrFaxtEdIhi8Oxcmn59ut53+mWlc/fW0EGx8xAJgQXES1YtWa2jeJ6TDSarBOnzTX+M9az6bxh8Sxc+m5/mk7/R8/T4uVqUEfbH3BBcYECxBBCxlQCkR0CCPGY7VQQsQBCkYBCxAQWRgQLGEAsQQCkYQQsRUELGAQpEVEFxgQKRAQLGEApEEApGEELEVBCkYBFxgQLEb/AB15MVK+IiHpIneImPkFyAIqKgLjAIWMPGWvPivXzWYe0tO0TPhYznUEdEjqVBCxAQLGAQpEBAsR0CA8ZI7RALGEELEVBFxlQQsQBCkYBCkQECxhALEBELGVBFkZUELEVBCxgEKRAELGBAsQQFkYQQsRUEKRlQQsRvNLk/U0uO3raX2azhmfltOG0/8AXWv5bIbPbm6mUAYRAXGBBUHx1eT9PS5Leto+32avimo5rRhrPSvW35PmbS5m1r0EdGOhUApEEELGVBCxAELGdACPGY7AQWRgQLGEAsQQCkYQQsRUELGAQpEVEFxgQKRAQLGEApEEApGEELEVBCxgEXGBAsQECkYECxBAKRliZrMWidpjrEtxpNXXU02npkjvHn20q1valotWZiY7TC3nQ6510I1+n4nW0RXP+2f7R2lnVvW8b0tFo8xIZj4WWfXpAYQeb3rSvNa0VjzMsDU8UrWJrgjmn+09oKc2rJb8ffWauumptExOSe0ePbS2tNrTaZ3mesyXva9ptaZmZ7zLy+/POPtzz4gI+khAgWIIBYwgFIwgi4joUEeMx2qghYgCFIwCFIgIFjCAWICIWMqCLIyoIWIqCFjAIUiAIWMCBYggLIwghYioIUjKghYioIWMAhSIqCFjAguMLW9qTvS01n1OzyFiMiNdqa9s0/cRKW12pt3yz9REMdF8YmR6vkted72m0+Znd5A5GEEKRlQQsQBCxgEXEEAsYQCxHQIDxmO0QCkYQQsRUELGAQpEVEFxgQLEBAsYQCkQQCkYQQsRUELGARcYECxAQKRgQLEEApGBApEEELGVBFxlQQsQECxgEKRAQLGEAsQQCkYQRcQBCkYBCxAEKRnQAjxkjsBAsYQCkQEQsZUEWRlQQsRUELGAQpEAQsYECxBAXGBELEVBCkZUEKRFQQsYBCkRUELGBBcYECxBBCxlQCkQQQpGVBCxAELGARcQQCkYQCxBALGEApGEELEdCgjxmO0BCxFRBcYECxAQLGEApEEApGEELEVBCxgEXGVBCxAQKRgQLEEAsYECkQQQsZUEWRlQQsQECxgEKRAQLEEAsYQCkYQRcQBCxlQQsQBCkYBCkQECxhAXEdAIjxuO1UEWRlQQsRUELGAQpEAQsYECxAQWRgQLEEEKRlQQpEVBCxgEKRFQQsYEFxgQLEEAsYQCkQQQpGVBCxAEKRgEXEEApGBAsQQCxhAKRhBCxFQQsYBFkRUQLGdAIPGY7AQLGEApEEApGEELEVBCxgEXGVBCxAQLGBAsQQCxgQKRBBCxlQRZGVBCxAELGAQpEBAsYQCxBAKRhBFxAELGVBCxAEKRgEKRAQLGEBcQECkYQQsZUEKRHQoI8ZjtAQpEAQsYECxBAWRgQLEEEKRlQQpEVBCxgEKRFQQsYEFxgQKRBBCxlQCkQQQpGVBCxAEKRgEXEEApGBAsQQCxhAKRhBCxFQQsYBFkRUELGBAsQECkYQCxHQIDxkjtEELEVBFxgELGVBCxAQLGBAsQQCxgQKRBBFxlQQpGVBCxFRAsYBCkQECxhALEEBZGEELEAQsZUELEAQpGAQpEBAsYQFxAQKRhBCxlQQpEVBCkYBCxAEKRnQCDxmOwEFkYECxBBCkZUEKRFQQsYBCkRUELGBBcYECkQECxhAKRBBCkZUELEAQpGARcQQCkYECxBALGEApGEELEVBFxgEKRFQQsYECkQECkYQCxBALGEEXGVBCxHQoI8ZjtVBCxAQLGBAsQQCxgQKRBBFxlQQpGVBCxFQQsYBCkQECxhALEEBZGEELEVBCxlQQsQBCkYBCkQECxhAXEBApGEELGVBCkRUEKRgELEAQpGBBcQQCkYEQpEdCgjxkjtVBCkRUELGAQpEVBCxgQXGBApEBAsYQCkQQQpGVBCxAEKRgEXEBAsYECxBALGEApGEELEVBFxgEKRFQQsYECxAQKRhALEEAsYQRcZUELEAQpGVBCxAQLGdAIPGY7BALGBApEEEXGVBCkZUELEVBCxgEKRAQLGEAsQQFkYQQsRUEKRlQQsQBCxgEKRAQLGEBcQECkYQQsZUEKRFQQpGAQsQBCkYEFxBAKRgQKRBBCxlQQpEVBCkZ//9k=",
);
const SAMPLE_2 = base64ToBytes(
  "/9j/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAFAAeADASIAAhEBAxEB/8QAGgABAQEBAQEBAAAAAAAAAAAAAQAGBQQCA//EACkQAQEAAgIABAYCAwEAAAAAAAARAQIDBAUSIUETIjFRcYFCYVKRwdH/xAAaAQEBAAMBAQAAAAAAAAAAAAABAAMEBQIG/8QAHBEBAQEBAAMBAQAAAAAAAAAAAAERAgMhQRJR/9oADAMBAAIRAxEAPwDqqihsPjTQKkVQhUVQhSTRRUihVQkqEESKKCTQqKiqKhUiKFSUKKkUKqEVUAiQqKUqEKiqKhUSKFSUKqEVUKKkaAqighSVQhUTRRQiRVQilRQUaBRUTRQqihUKSRQKk2IqDXclCqhFKiikmhDOUVRUEUgKUaKFUUKqEVUKETQq+aSaEKiqKgkQFSVRVQihVQiqhQkaFRSVRUKiRRQiQqCVRVQklRRUTQhUVQhSTRQKiRRQkaFQiqhQSaBVUVQhUWwoQrA5JooqSQqoRVCCJFFBJoVFRVFQqRFCqKFFRKFVCKqARIqopSoQqKoqFRIoVJQqoRVQoqRoCqKCopKoQqJooqRQqoRSooKNAoqJooVRQqFJIoFSIqoRQqoqKqoopLY0IVruSqKgikBSjRQqihVQiqhQiaFXzSTQhUVRUEiKKqiqKqCUKqETQKEjQqKSqKhUSKKESFQShVQklRRUTQhUVQnt6Hh+e1n4nJdeLH+9k9Sa83D1+XsbeXi0zt98+2HQ4vBcS83L+tP/AF09NNOLTGmmuNdcfTGH083pmnjn149fCupj66Z2/O2Rt4T1M49NM6/jbL2ija9/mfxyubwTEvDy/rfH/XM5+tzdbby8umdftn2y0755OPTl0zpvrjbXP1xkzoXxz4ylT3eIeHbdXPxOO7cWf96ue9z2xWYaBVSlQhUVRVRSjRRUihVQi2FCDXckiigk0KioqioVIihVFDOVQShVQiqgKkaKqKSqEKiqqBUSKFSUKqEVUKKkaAqighSVRUKiaKKkUKqEUqKCnp6XWz2uxjT+OPXbP9NDrrjTXGuuJjGJjGHi8J4McfU+JnHzcmb+vZ7mPqtjjnIlRQGQhBIhBEb6676512xcZxM4yzXe6uep2c6fxz665/ppnP8AGOD4vT+JjHzceb+vd65vt46mxwBVRWRiVQFJNCFRVFQSSoopLY0UKtdyUKqEVUKETQqKSqEKiqKgkRRVUVRVQSlRQiaBQkaFRSVRUKiRRQiQqCUKqElVRRUTQhUVQhSTRQKiRRQk1XDr8Ph00x/HXGH2MZuuM/fCYm2kEigkkgkUn58+nxODk0z/AC1zh9jbaa5zn2wiyIoqZmuhVQiqEETQKKSaEKi2FFQrXcgihVFCqglCqhFVUUVI0IUlUIVE0UCokVCkoVUIqoUVI5yAqighSVVQKiaKKkUKqEUqKCjQKKiaKhUUKhSWm6PL8bpcW3v5Zn849H7uN4N2sa77dfbPpt66/l2GKzK2ObsSQD0kgSkqElXm7/Ljh6PLtfXyzH5z6PQ4njnaxtvr1tc+mvrt+fYybR1cjlUVBlYUqBSSKKkUKqEVUKEWxoVFYHJVCFRVFQqRooqRQqoJSooRNAqSVCopKoqFRIooRIVBKFVCRoooqJoQqKoQpJooFRIoqSVCoRVQoJNCFRONs6bY21zM4zcZx7ND0O/r3OOZzjHLrj5sff8AvDOHTk2498b6bZ12x9M4FmvXNxrQ5fU8a02xjTs48u3+ePpl0tOTTk182m2NsffGa8ZjPLK+hUA9EPnfk049fNvtjXGPfOY5fc8b01xnTrY8+3+efpgyaLZHp8Q8Q16fFMZxnl2x8uv2/vLN7bZ32zttnOc5zc5z7nk5N+XfO++2dts/XOXwySYxW6aBVXpKhCoqioVIihUlCqhFsBVRWu5KqooSNCFJVCFRNFAqJFQpKFVCKqFFSNAVRQQpKqoFRIoqRQqoRSooKNAoqJoqFRQqFJIoVSQqoRVFVCKqFFJNOnJvx5um+2mfvrmPkVF6seJ9zXHpz7fvGMjbxTu7Ymefb9Yxh5Qsh2vrfk35M+bk323z99s180ClEVUIoVUIqoUImhUUpUIVFCqhFsaAqwOShVQilRQiaBUkqEM5JVFQqJFFCJCoJQqoSNAoqJoQqKoQpJooFRIoqSVCoRVQoJNCoqKoqFRVFQpRFFSKFVCKoQRNAqpKoQqKoqFSIoVJQzlUIoKioqoCpGgIlsKEK13JNFAqJFQJQqzkIqoUVI0BIoIUlVUCokUVIoVUIpUUFGgUVE0VCooVCkkUKpIVUIqiqhE0CikmhCoqioJJUCkkVUIoVUIqoUImhUUpZyEKihVQiRRQSQgikKKk2NAqa7kqhCkqioVEiihEhAlCqhI0CiomhCoqhCkmigIkUZyklQqEVUKCTQqKiqKhUVVQKURRUihVQiqEETQKqSqEKiqKhUiKFSUKqEVQqKiqgKkaKESghUSKKKiRUCWwFVDXclVCipGgJFBCkqqgVEiipFCqhFKigo0AVE0VBFBCkkUKpIVUIqhUImgUUk0IVFUVBJKiikkVUIoVUIqoUImhUUpUVCooVUIkUUEmhBFKiipGgIlUIVFUVCotiKKGu5JCBKFVCRoFFRNCFRVCFJNFARIoqSVCCKQoJNCoqKoqFRSoBRFFSKFVCKoQqJoFVJVCFRVFQqRFCpKFVCKoVFRVQFSNFCJQQqJoooRIqopKoqoSVQoqJoCpLYBCtdyVVQKiRRUihVQilRnIKNAFRNFQRQQpJFCqSFVCKoVCJoApJoQqKoqCSVFFJIqoRQqoRVQoRNCopSoqFRQqoRIooJNCFRVVFFSNAVJVFVFRVFQqJFFCJoVBKqFFSbGiiitdyTQhUVQhSTRQESKKklQgiaBQSaFRUVRUKilQCiKKkUKqEVQhUTQqKSqEKiqKhUiKFSUKqEVUKKiqgKkaKEShVRUTRRQiRVRSVRVQkqhRUTRQqShUKiRRQiRRUk2Aqoa7lJUUFGgComioIpUCkkUKpIVUIqhUImgUUk0IZyiqKgklRUShVQihVQiqhQiaFRSlRUKiRRQiRRUSqEKiqqKKkaAqSqKhUUKhUSKKETQqClUKKiaAKiaEKiqKqCWxoooa7kkUVJKhBE0Cgk0KioqioVFKgUoiipFCqioqhComhCkqioVJUVCokUKkoVUIqoUVE0AVI0IUlUVUVEiihEiqglUKhJVCiomihUlCoVEiihEiipJCqikqhBE0IZyi2FFQa7kpUCkkUKpIVUIqhUVE0CikmhCoqiqhJKiolCqiooVUIqoUImhUUpUVCokUUIkUVEoVUVFVCipGgVUlUVCooVCokUUImhUFKoUVE0AVE0IVFUVUEpUJFCqhJUKiktjQKGu5JoVFRVFQqKVFFKNFFSKFVFRVCFRNCFJVCFSVFQqJFCpKFVCKqFFRNAFSNFVFJVFQqJFFFRIqoJQVCSqFFRNFCpKFQqJFFCJFFSSFVFJVCCJoQqKoqFJQqCRoFSL/2Q==",
);
const SAMPLE_3 = base64ToBytes(
  "/9j/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAFAAeADASIAAhEBAxEB/8QAGgABAQEBAQEBAAAAAAAAAAAAAAEFBAMCBv/EACgQAQEBAQACAQMDBAMBAAAAAAARAQIDBCESMUFRYYEiUnGxBRNCU//EABoBAQEBAQEBAQAAAAAAAAAAAAABBAUCAwf/xAAeEQEBAQACAwEBAQAAAAAAAAAAAgEDERIxUQQhE//aAAwDAQACEQMRAD8A/dgj80dsEBQQABFUQAEAUEqVRalEFABRCpVFqUQUBAAqVVKVAUBFAEFBAAQFBBVEABBBVQRRUAUQRQBBVQSiqlKgFBFUBKCpUoK30EZnPVAAQRVAQUBFFSpQUqAACUUKlFUqAAgVVEpUBagCiBVUQQFQQFQRVVBBQEAEFUEBQEAQFUEABKUUqUFBAFBKlFWpRFAAVvAjM54gAIAoIKCCCgAohUqi1KIKAgAVKqlKgKAigFQUogAICggqiAAggqoIoqAKIIoAgqoJQVKVBSgiqAlBUqUFKgKAJRQqVBW+CMzngIoqCCggACUUKlFUqAAgVVEpUBagCiBVUSiAqCAqCKqoIKAgAgqggKAgCAqgjo9f1t8v9XXxx/t6mdresTdzM715ePxd+XZxzXTx6P8Af3/HLq55545+nnJmK2x+ec9/1nrl3fTwz0/Dn353f86b6fh3/wA7n+Ne4+v+cfHjyr64u/Q/+ff8dOXyeLvxbO+dxrJ1zz3zvPWZub+Hzv8APO+v4+k8u57Y49/Z9bfD/Vz88f6c1YqnZ3rWnNzc7xalER6ABRCpQWpUFUBAb4gzOeIIKqAKIJVFqUQUBAAqVVKVAUBFAKgpRAAQFBKKogAIIKqCKKgCiCKAIKqCA9fB4v8Au8mc/jPnWnmZmZmZMxz+l4/p8P1fnr5dDo8EeM9/WXkrvegEfd4AKAlAVNzOs3Ny5rK9jw74fLvP435xrOb3vH9fg+r88/L480eU9/H14q6rpmglc9rCpUFWoCggUUSlQG+IMzngIKCCqIACBVUSlQFqAKIFVRKICoICoJVVUogoCACCqCAoCAICqCAAgKICjX4z6fHzz+mRTNuZo6+YwgIBQFUEAHz5Ofq8fXP65uPpN2ZuouMWpUHKdABAAqUUpUFUEAb6CMznqggoCABUqqUqAoCKAVBSiAAgKCUVSoACFQVUEUVAFEEUVBBVQQFQQUBFUBAa3r9/X4ON/aa+3D6PmnW+Ld+/zjudPiryjNY7nxoBH1eVQABAUeXs9/R6/e/tHrWf/wAh5vq6zxZv2+dfPlrxnde4nunGgVzW4SlQFqCKqoIKqFRRvoDK54IKolEBagCiBVUSiAqCAqCVVVKIKAlAKgqgIKAgAgqggAICiAoIAoIgKgiqububm5s3Gn63s55uJvx3n3xlrz1vHWdc7ubn5x9ePk2NebjKxsjj8Pv87n0+X439c+zq5657y87m5+zfNzXplqdn2+kCvbyJU66znL1uZn665PP7/POfT4vnf7t+zzVzPt6mdr09fZ9nPBxM+e9+2Mvet3d3du799Out763rrbu/l81g5OTb1siMnClQfN9AQAEKKJQUEAVvoIzOeqICgIoBUFKIACAoJRVKgAIVBVqAoIAogiioIKqCAqCCgIqgICogKICgCChUqCrTnrrnbz1ub+2oKPbPb8+fbyb/AD8pvt+ffv5N/j4eJXrzr6njPxeu+utvXW9b++vmlRHpaggqoIKqFRQoIKqCUFQRVb6AyueIFVRKICoICoJVVUogoCUAqCqAgoCACCqCAAgKICggCgiAqCKoAKIICogqgIAFSilKgqggAIUUSgoCAoJSilSgoIIK3wRmc8EABAUEoqlQAEKgq1AUEAUQRRUEFVBAVBBQEVQEBUQFEBQBBQRBVQFBAoolKgLUEVVQQVUKihQQVUEoKlKiqUEoAgKCArfQRmc5UEqqqUQUBKAVBVAQUBABBVBAASgogKCAKCICoIqgAoggKiCqAgAJRSlQVQQAEKKJQUBAUEpRSpQUEKgq1BAVBFUBBW+IMznlQAEKgq1AUEAUQRRUEFVBKCpSoKUEVQEBUQFEBQBBQRBVQFBAFEEBUEVVQQVUKihQQVUEoKlKiqUEoBUBQQFEBQQBRAUbwJWVzwqCqAgoCACCqCAAlKKVKCggCgiAqCKoAKIICogqgIACCggqggAIUUSgoCAoJSilSgoIVBVqCAqCKoFQAEFARVAQG/UBmc8QBRBFFQQVUEoKlKgpQRVASgqJQUQFAEFBEFVAUEAUQQFQRVVBBVQRQoIKqCUFSlRVKCUAqAoICiBVBKAogKCAKIAogKN4EZXPBBVBAASlFKlBQQBQSpQWpRFUAFEEBUQVQEABBQQVQQAEBRAUBAUEpRSpQUEKgq1BAVBFUCoBQQVUEVQEABFUBABAVvoIzOeqCUFSlQUoIqgJQVKlBSoCgCCgiCqgKCAKIICoIqqggqoIoAgqoJQVKVFUoJQCoCggKIFUEoCggoIAogCiAoIIKqCAAKreEpWVzypQUEAUEqUFqURVABRCpQWogqgIACCggqggAICiAoCAoICiUFBCoKtQQFQRVAqAUEFVBFUBAAQUBFAQFEAUBFARBW/QRmc8BKCpUoKVAUASihUoKVAUEAUQQFQRVVBBVQRQBBVQQFQRVASgFQFBAUQKoJQFBBQQBRAFEBQQSiqggACqIICogKAiq3xKlZXOWpRFUAFEKlBalEVQEABBQQVQQAEBRAUBAUEBRAUEEFVBAVBFUCoBQQVUEVQEABBQEUBKClQBQEUBEFVAUEAUQQV//9k=",
);
