import type { CoreError } from "@ekrooh/bare/core";

/** Canonical app-scoped error codes (preserved verbatim on the wire). */
export const PhotoError = {
  NOT_A_MEMBER: "justus.photos/not-a-member",
  NOT_CREATOR: "justus.photos/not-creator",
  ALREADY_ENROLLED: "justus.photos/already-enrolled",
  NOT_FOUND: "justus.photos/not-found",
  ASK_GONE: "justus.photos/ask-gone",
  INVALID_KEY: "justus.photos/invalid-key",
  PHONE_CODE_UNKNOWN: "justus.photos/phone-code-unknown",
  FOLDER_NOT_FOUND: "justus.photos/folder-not-found",
  NAME_REQUIRED: "justus.photos/name-required",
  NO_ACTIVE_FOLDER: "justus.photos/no-active-folder",
  NOT_PENDING: "justus.photos/not-pending",
  FORBIDDEN: "justus.photos/import-path-forbidden",
  UNSUPPORTED_FORMAT: "justus.photos/unsupported-format",
  UPDATE_REQUIRED: "justus.photos/update-required",
  /** The disk did not give the saved albums. Nothing is written then: they can be whole. */
  SAVED_DATA_UNREADABLE: "justus.photos/saved-data-unreadable",
  FRIEND_UNREACHABLE: "justus.photos/friend-unreachable",
  FRIEND_REFUSED: "justus.photos/friend-refused",
  OFFER_GONE: "justus.photos/offer-gone",
  OFFER_PENDING: "justus.photos/offer-pending",
  INVALID_ROLE: "justus.photos/invalid-role",
  VIEWER_NEEDS_INVITE: "justus.photos/viewer-needs-invite",
  ALBUM_ARCHIVED: "justus.photos/album-archived",
  ALBUM_NOT_CHANGED: "justus.photos/album-not-changed",
  /** A new phone took a lost one's place less than 30 days ago, and the lost one did not agree. */
  NEW_PHONE_CANNOT_DELETE_YET: "justus.photos/new-phone-cannot-delete-yet",
  ADMIN_CANNOT_LEAVE: "justus.photos/admin-cannot-leave",
  INVALID_LINK_TIME: "justus.photos/invalid-link-time",
  LINK_NOT_FOUND: "justus.photos/link-not-found",
  REQUEST_CANCELLED: "justus.photos/request-cancelled",
  /** The album is from Justus 0.6.0 or older and has no key of its own: it can only be looked at. */
  OLD_ALBUM: "justus.photos/old-album",
  HANDOVER_REFUSED: "justus.photos/handover-refused",
  ADMIN_UNPROVEN: "justus.photos/admin-unproven",
  FLAGS_UNREADABLE: "justus.photos/flags-unreadable",
  VIDEO_BAD_REQUEST: "justus.photos/video-bad-request",
  VIDEO_BAD_POSTER: "justus.photos/video-bad-poster",
  VIDEO_TOO_BIG: "justus.photos/video-too-big",
  VIDEO_LARGER_THAN_SOURCE: "justus.photos/video-larger-than-source",
  VIDEO_DAMAGED: "justus.photos/video-damaged",
  VIDEO_DUPLICATE: "justus.photos/video-duplicate",
  VIDEO_NO_SPACE: "justus.photos/video-no-space",
  /** An original that is not on this phone, and no phone or computer that has it can be reached now. */
  ORIGINAL_NOT_HERE: "justus.photos/original-not-here",
  /** An original whose file is damaged, or not what its record says. */
  ORIGINAL_DAMAGED: "justus.photos/original-damaged",
  VIDEO_FAILED: "justus.photos/video-failed",
  STORE_LOCKED: "justus.photos/store-locked",
  ORIGINAL_NO_SPACE: "justus.photos/original-no-space",
  ORIGINAL_TOO_LARGE: "justus.photos/original-too-large",
  /** The file is no photo Justus can keep, such as a damaged or moving one. */
  ORIGINAL_NOT_A_PHOTO: "justus.photos/original-not-a-photo",
  ORIGINAL_FAILED: "justus.photos/original-failed",
} as const;

/** Success/failure tuple matching the framework's `Either<E, A>` union. */
export type EitherResult<T> = [CoreError, null] | [null, T];
