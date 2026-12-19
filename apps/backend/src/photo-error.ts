import type { CoreError } from "@ekrooh/bare/core";

/** Canonical app-scoped error codes (preserved verbatim on the wire). */
export const PhotoError = {
  NOT_A_MEMBER: "justus.photos/not-a-member",
  NOT_CREATOR: "justus.photos/not-creator",
  ALREADY_ENROLLED: "justus.photos/already-enrolled",
  NOT_FOUND: "justus.photos/not-found",
  ASK_GONE: "justus.photos/ask-gone",
  INVALID_KEY: "justus.photos/invalid-key",
  FOLDER_NOT_FOUND: "justus.photos/folder-not-found",
  NAME_REQUIRED: "justus.photos/name-required",
  NO_ACTIVE_FOLDER: "justus.photos/no-active-folder",
  NOT_PENDING: "justus.photos/not-pending",
  FORBIDDEN: "justus.photos/import-path-forbidden",
  UNSUPPORTED_FORMAT: "justus.photos/unsupported-format",
  UPDATE_REQUIRED: "justus.photos/update-required",
  FRIEND_UNREACHABLE: "justus.photos/friend-unreachable",
  FRIEND_REFUSED: "justus.photos/friend-refused",
  OFFER_GONE: "justus.photos/offer-gone",
  OFFER_PENDING: "justus.photos/offer-pending",
  INVALID_ROLE: "justus.photos/invalid-role",
  VIEWER_NEEDS_INVITE: "justus.photos/viewer-needs-invite",
  ALBUM_ARCHIVED: "justus.photos/album-archived",
  ALBUM_NOT_CHANGED: "justus.photos/album-not-changed",
  ADMIN_CANNOT_LEAVE: "justus.photos/admin-cannot-leave",
  INVALID_LINK_TIME: "justus.photos/invalid-link-time",
  LINK_NOT_FOUND: "justus.photos/link-not-found",
  REQUEST_CANCELLED: "justus.photos/request-cancelled",
  HANDOVER_REFUSED: "justus.photos/handover-refused",
  HANDOVER_MOVE_OPEN: "justus.photos/handover-move-open",
  HANDOVER_PHONE_UNPROVEN: "justus.photos/handover-phone-unproven",
  FLAGS_UNREADABLE: "justus.photos/flags-unreadable",
} as const;

/** Success/failure tuple matching the framework's `Either<E, A>` union. */
export type EitherResult<T> = [CoreError, null] | [null, T];
