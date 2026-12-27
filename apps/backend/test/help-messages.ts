/** The Admin's side of naming a helper, by hand: the app itself has no switch for it yet. */
import { writeCard } from "../src/membership/letters.ts";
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
