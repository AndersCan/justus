export type Friend = { identity: string; name: string };

export const FRIEND_NAME_MAX = 40;

/** What a friend link holds: a secret, a fingerprint of who made it, and their name. None of it is an identity. */
export type FriendLink = { secret: string; owner: string; name: string };

/** This phone's own link, and who became a friend through it, newest last. */
export type OwnFriendLink = FriendLink & { cameBy: readonly string[] };

/** A link this person accepted. "waiting" until the other phone answers. */
export type AcceptedFriendLink = FriendLink & { state: "waiting" | "friends" | "linkOff" };

export const FriendError = {
  INVALID_KEY: "justus.friends/invalid-key",
  NAME_REQUIRED: "justus.friends/name-required",
  NOT_FOUND: "justus.friends/not-found",
  WRITE_FAILED: "justus.friends/write-failed",
  /** The friend link is this phone's own. */
  OWN_LINK: "justus.friends/own-link",
  INVALID_LINK: "justus.friends/invalid-link",
  /** Too many accepted links wait for an answer. */
  TOO_MANY_WAITING: "justus.friends/too-many-waiting",
} as const;

/** Two people check each other: each phone shows the other person's six words, and its own to read out. */
export interface FriendWords {
  theirs: string;
  yours: string;
}
