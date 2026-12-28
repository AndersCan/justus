/**
 * Test builds let a new phone lead the albums of the lost one. No release did, and nobody follows such a phone any
 * more: an album saved by one of them opens as it was before. Decision in docs/adr/0011-a-lost-phone.md, rule 10.
 */
import { isTextJSON } from "../membership/records";

type SavedAlbum = { [field: string]: unknown };

/** What such a build changed in an album, and saved as it was before in `before`. */
const CHANGED = new Set([
  "name",
  "role",
  "driveKey",
  "pending",
  "keyring",
  "keyEntries",
  "invite",
  "adminChain",
  "earlier",
  "earlierAdmins",
  "leftDrives",
  "notes",
  "formerKeyNotes",
  "standings",
  "holders",
  "notice",
  "keptUntil",
  "joinedUpTo",
  "whoJoined",
  "askPutAway",
  "answers",
  "declinedAsks",
  "declines",
  "removals",
  "unknownRemovals",
  "outOwed",
  "moveOwed",
  "retiredInvites",
  "retiredWhy",
  "dismissedFlags",
  "putAwayAsks",
  "heldAsks",
  "invited",
  "offerOwed",
  "invitedRoles",
  "declinedFriends",
  "whoLeft",
  "ofPerson",
  "givenAs",
  "personDrive",
  "endsAt",
]);

/**
 * The saved album as it was before a new phone led it. Keeps the photos, and never gives this phone the role.
 * Whom such a phone let in saved nothing that says so, and stays with what they have.
 */
export function withoutTakeover(saved: SavedAlbum): SavedAlbum {
  const { takeovers, adminWords: _words, ...album } = saved;
  if (Array.isArray(takeovers) && takeovers.length > 0) {
    const [first]: unknown[] = takeovers;
    const before = isTextJSON(first) && isTextJSON(first.before) ? first.before : {};
    const kept = Object.entries(album).filter(([field]) => !CHANGED.has(field));
    const { name } = album;
    return { ...Object.fromEntries(kept), name, role: "reader", driveKey: "", ...before };
  }
  return album;
}
