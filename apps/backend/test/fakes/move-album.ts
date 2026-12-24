/**
 * Moves an album to a new key and new drives the one way that is left: the Admin's phone does it
 * at its next start, once, for an album it was handed. A Remove or a leave moves nothing.
 */
import { join } from "node:path";
import { createPhotoStore, type PhotoStore } from "../../src/photo-store.ts";
import { restarted, type FakeStoreDeps } from "./fake-store-deps.ts";

export interface MovingPhone {
  deps: FakeStoreDeps;
  store: PhotoStore;
}

export interface MoveAlbumOptions {
  folderId: string;
  /** Changes the Admin's fresh parts before the store that makes the move starts. */
  prepare?: (deps: FakeStoreDeps) => void;
}

interface SavedAlbum {
  id: string;
  shareKey: string;
  adminChain?: string[];
  selfNs?: string;
}

const statePath = (deps: FakeStoreDeps) => join(deps.storageDir, "justus.json");

function savedAlbum(admin: MovingPhone, folderId: string) {
  const saved: { folders: SavedAlbum[] } = JSON.parse(
    admin.deps.fs.readFileSync(statePath(admin.deps), "utf8"),
  );
  const album = saved.folders.find(({ id }) => id === folderId);
  if (!album) throw new Error("no such album on the Admin's phone");
  return { saved, album };
}

/** Marks the album as handed over, unless it was, and restarts the Admin's phone, which then starts the move. Returns the key from before. */
export async function startMove(admin: MovingPhone, options: MoveAlbumOptions): Promise<string> {
  const { folderId, prepare } = options;
  await admin.store.close();
  const { saved, album } = savedAlbum(admin, folderId);
  const before = album.shareKey;
  // An album this phone was really handed already names its earlier Admin.
  if ((album.adminChain?.length ?? 0) < 2) {
    Object.assign(album, { adminChain: [before, before], selfNs: `folder/${folderId}` });
  }
  admin.deps.fs.writeFileSync(statePath(admin.deps), JSON.stringify(saved));
  admin.deps = restarted(admin.deps);
  prepare?.(admin.deps);
  admin.store = createPhotoStore(admin.deps);
  await admin.store.ready();
  return before;
}

/** Moves the album and waits until the Admin's phone is on the new key, which it returns. */
export async function moveAlbum(admin: MovingPhone, options: MoveAlbumOptions): Promise<string> {
  const before = await startMove(admin, options);
  for (let waited = 0; waited < 10_000; waited += 20) {
    const { shareKey } = savedAlbum(admin, options.folderId).album;
    if (shareKey !== before) return shareKey;
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("the album did not move to a new key");
}
