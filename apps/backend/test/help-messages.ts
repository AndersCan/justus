/** The Admin's side of a helper, message by message, for tests of what the helper and the asker make of each. The app's own side: `setHelper` of the store. */
import { wireTextOf } from "../src/albums/keep-notes.ts";
import { keyringNamespace } from "../src/albums/keyring.ts";
import type { MembershipNote } from "../src/albums/membership-note.ts";
import { type LetterText, writeCard, writeLetter } from "../src/membership/letters.ts";
import type { HelpedAlbum, Signed } from "../src/membership/records.ts";
import type { PhotoStore } from "../src/photo-store.ts";
import type { DriveStore } from "../src/ports/drive-store.ts";
import type { PeerNetwork } from "../src/ports/peer-network.ts";

export interface Phone {
  store: Pick<PhotoStore, "debugState" | "folders" | "identity">;
  drives: DriveStore;
  network: PeerNetwork;
}

export function identityOf(phone: Pick<Phone, "store">): string {
  const identity = phone.store.identity();
  if (identity === undefined) throw new Error("the phone has not started");
  return identity;
}

/** The connections of `phone` with this identity. */
export function connectionsWith(phone: Pick<Phone, "store">, identity: string): number[] {
  const { connections } = phone.store.debugState() as {
    connections: { conn: number; identityKey: string | null }[];
  };
  return connections.flatMap(({ conn, identityKey }) => (identityKey === identity ? [conn] : []));
}

interface CardOptions {
  /** The identity of the helper that may show it. */
  helper: string;
}

export async function cardOf(admin: Phone, options: CardOptions): Promise<Signed> {
  const [keyError, boxKey] = await admin.drives.boxPublicKey();
  if (keyError) throw keyError;
  const sign: DriveStore["signAsIdentity"] = (message: Uint8Array) =>
    admin.drives.signAsIdentity(message);
  const { helper } = options;
  const text = { v: 1, from: identityOf(admin), helper, boxKey } as const;
  const [signError, card] = await writeCard(sign, text);
  if (signError) throw signError;
  return card;
}

/** Every album `admin` made, as `help` names them. */
export async function albumsOf(admin: Phone): Promise<HelpedAlbum[]> {
  const { folders } = await admin.store.folders();
  return folders.flatMap(({ role, shareKey, invite }) =>
    role === "creator" && invite
      ? [{ album: admin.drives.discoveryKeyOf(shareKey), code: invite.code }]
      : [],
  );
}

interface YesOptions {
  /** The Admin's saved state, as `justus.json` has it. */
  saved: string;
  folderId: string;
  /** Identities. */
  asker: string;
  helper: string;
  /** The drive the asker asked with. */
  key: string;
  askedAt: number;
}

/** What the Admin's letter says to somebody they let in. */
export async function yesTo(admin: Phone, options: YesOptions): Promise<LetterText> {
  const { saved, folderId, asker, helper, key, askedAt } = options;
  const { folders } = JSON.parse(saved) as {
    folders: {
      id: string;
      shareKey: string;
      invite: { code: string };
      notes?: Record<string, MembershipNote>;
    }[];
  };
  const album = folders.find(({ id }) => id === folderId);
  if (album === undefined) throw new Error("no such album");
  const { shareKey, invite, notes = {} } = album;
  const noteAbout = (identity: string) => {
    const note = notes[identity];
    if (note === undefined) throw new Error("the Admin signed no note yet");
    return wireTextOf(note, (driveKey) => admin.drives.discoveryKeyOf(driveKey));
  };
  const keyring = await admin.drives.keyOf(keyringNamespace(folderId));
  const { code } = invite;
  return {
    v: 1,
    to: asker,
    askedAt,
    answeredAt: Date.now(),
    key,
    answer: { code, answer: "accepted", shareKey, keyring, note: noteAbout(asker) },
    helperNote: noteAbout(helper),
  };
}

interface GiveLetterOptions {
  helper: string;
  text: LetterText;
  /** The connections that had it already. Each that takes it now is added. */
  told?: Set<number>;
}

/** Signs `text` as `admin` and gives it to the helper on every connection. The same text gives the same letter. */
export async function giveLetter(admin: Phone, options: GiveLetterOptions): Promise<Signed> {
  const { helper, text, told = new Set<number>() } = options;
  const sign: DriveStore["signAsIdentity"] = (message: Uint8Array) =>
    admin.drives.signAsIdentity(message);
  const [error, letter] = await writeLetter(sign, text);
  if (error) throw error;
  for (const conn of connectionsWith(admin, helper)) {
    if (told.has(conn)) continue;
    if (admin.network.sendAnswer(conn, { kind: "letter", ...letter })) told.add(conn);
  }
  return letter;
}

interface NameHelperOptions {
  helper: string;
  /** Every album of the Admin unless given. */
  albums?: HelpedAlbum[];
  /** The connections that had it already. Each that takes it now is added. */
  told?: Set<number>;
}

/** Sends `help` on every connection with the helper: one that just opened can close again for a better one. */
export async function nameHelper(admin: Phone, options: NameHelperOptions): Promise<void> {
  const { helper, albums = await albumsOf(admin), told = new Set<number>() } = options;
  const card = await cardOf(admin, { helper });
  for (const conn of connectionsWith(admin, helper)) {
    if (told.has(conn)) continue;
    if (admin.network.sendAnswer(conn, { kind: "help", card, albums })) told.add(conn);
  }
}
