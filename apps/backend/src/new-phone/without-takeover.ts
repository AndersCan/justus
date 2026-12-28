/**
 * Test builds let a new phone lead the albums of the lost one. No release did, and nobody follows such a phone any
 * more: an album saved by one of them opens as it was before. Decision in docs/adr/0011-a-lost-phone.md, rule 10.
 */
import { isHexKey, isTextJSON } from "../membership/records";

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

/** What a new phone said of the drive it kept the lists on: whose place it took, and that phone's drive. */
type Hop = { old: string; from: string; drive: string };

function keyOf(value: unknown): string | undefined {
  return typeof value === "string" && isHexKey(value) ? value : undefined;
}

function hopsIn(words: unknown): Hop[] {
  if (!Array.isArray(words)) return [];
  return words.flatMap((word: unknown) => {
    const said = isTextJSON(word) && isTextJSON(word.said) ? word.said : {};
    const [old, from, drive] = [said.old, said.from, said.drive].map(keyOf);
    return old && from && drive ? [{ old, from, drive }] : [];
  });
}

interface WordsOptions {
  words: unknown;
}

/** Whose album it was, on a device that a new phone let in. Undefined when the Admin is no such phone. */
function adminBefore(album: SavedAlbum, options: WordsOptions): string | undefined {
  const hops = hopsIn(options.words);
  const chain: unknown[] = Array.isArray(album.adminChain) ? album.adminChain : [];
  let drive = chain.at(-1);
  let admin: string | undefined;
  // Each hop is taken once, so words that go round in a circle end.
  for (let left = hops.length; left > 0; left--) {
    const hop = hops.find((each) => each.drive === drive);
    if (hop === undefined) break;
    drive = hop.from;
    admin = hop.old;
  }
  return admin;
}

/** The saved album with the Admin it had before a new phone led it. Keeps the photos, and never gives this phone the role. */
export function withoutTakeover(saved: SavedAlbum): SavedAlbum {
  const { takeovers, adminWords: words, ...album } = saved;
  if (Array.isArray(takeovers) && takeovers.length > 0) {
    const [first]: unknown[] = takeovers;
    const before = isTextJSON(first) && isTextJSON(first.before) ? first.before : {};
    const kept = Object.entries(album).filter(([field]) => !CHANGED.has(field));
    const { name } = album;
    return { ...Object.fromEntries(kept), name, role: "reader", driveKey: "", ...before };
  }
  const owner = adminBefore(album, { words });
  if (owner === undefined) return album;
  // The album's first drive names who came after it. What the new phone signed counts for nothing.
  const signed = {
    adminChain: undefined,
    notes: undefined,
    holders: undefined,
    keyring: undefined,
  };
  const invite = isTextJSON(album.invite) ? { ...album.invite, owner } : undefined;
  return { ...album, ...signed, invite, standings: {} };
}
