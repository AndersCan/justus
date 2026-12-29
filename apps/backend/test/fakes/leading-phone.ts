/** A new phone as test builds had it: it said that it leads the lost phone's album, and others believed it. */
import { join } from "node:path";
import type { FriendMessage } from "../../src/membership/records.ts";
import type { PhotoStore } from "../../src/photo-store.ts";
import type { FakeStoreDeps } from "./fake-store-deps.ts";

type Device = { deps: FakeStoreDeps; store: PhotoStore };
type Connections = { connections: { conn: number; identityKey: string | null }[] };

export interface Leading {
  shareKey: string;
  /** The new phone's own drive in the album. */
  drive: string;
  /** The identity of the lost phone. */
  old: string;
}

/** The signed word of such a phone, as the records of a test build have it. */
export async function leadingWord({ deps, store }: Device, leading: Leading) {
  const { shareKey, drive, old } = leading;
  const album = deps.drives.discoveryKeyOf(shareKey);
  const said = { v: 1, album, old, from: shareKey, phone: store.identity(), drive };
  const text = JSON.stringify(said);
  const [error, proof] = await deps.drives.signAsIdentity(
    Buffer.from(`justus-admin-drive/v1:${text}`),
  );
  if (error) throw error;
  const { publicKey, signature } = proof;
  return { said, signed: { text, publicKey, signature } };
}

/** Says it to everybody connected, in the message a test build sent. */
export async function sayLeads(phone: Device, leading: Leading): Promise<void> {
  const { signed } = await leadingWord(phone, leading);
  const { connections } = phone.store.debugState() as Connections;
  for (const { conn } of connections) {
    const message = { kind: "adminDrive", ...signed } as unknown as FriendMessage;
    phone.deps.network.sendAnswer(conn, message);
  }
}

type SavedRecord = { [field: string]: unknown };

/** Changes the first album in what a stopped device saved. */
export function changeSaved({ deps }: Device, change: (album: SavedRecord) => SavedRecord): void {
  const file = join(deps.storageDir, "justus.json");
  const saved: { folders: SavedRecord[] } = JSON.parse(String(deps.fs.readFileSync(file, "utf8")));
  const [first = {}, ...others] = saved.folders;
  deps.fs.writeFileSync(file, JSON.stringify({ ...saved, folders: [change(first), ...others] }));
}
