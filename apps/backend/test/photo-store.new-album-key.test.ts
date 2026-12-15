/**
 * A new album is created with its own album key: the saved record carries it,
 * the album's folder drive is encrypted with it, and `/folder.json` names it.
 */
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { fakeStoreDeps, joinThroughAsk, restarted } from "./fakes/fake-store-deps.ts";

type Hub = ReturnType<typeof createFakeHub>;
type PhoneDeps = ReturnType<typeof phoneDeps>;

interface PhoneDepsOptions {
  deviceName: string;
}

interface AlbumKey {
  id: string;
  key: string;
}

interface SavedFolder {
  id: string;
  driveKey: string;
  albumKeys?: AlbumKey[];
}

interface SavedState {
  folders: SavedFolder[];
}

function phoneDeps(hub: Hub, options: PhoneDepsOptions) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  return fakeStoreDeps({ hub, node, deviceName: options.deviceName });
}

function savedFolders(deps: PhoneDeps): SavedFolder[] {
  const file = join(deps.storageDir, "justus.json");
  const parsed: SavedState = JSON.parse(deps.fs.readFileSync(file, "utf8"));
  return parsed.folders;
}

describe("a new album gets its own album key", () => {
  it("the saved record, the drive encryption and /folder.json all carry the key", async () => {
    const hub = createFakeHub();
    const annaDeps = phoneDeps(hub, { deviceName: "Anna" });
    const anna = createPhotoStore(annaDeps);
    await anna.ready();
    const created = await anna.createFolder("Trip");
    if (created[0]) throw created[0];
    const folder = created[1].folder;
    await anna.close();

    const record = savedFolders(annaDeps).find((f) => f.id === folder.id);
    if (!record) throw new Error("saved folder record not found");
    const albumKeys = record.albumKeys ?? [];
    expect(albumKeys).toHaveLength(1);
    const [albumKey] = albumKeys;
    if (!albumKey) throw new Error("album key missing");
    expect(albumKey.key).toMatch(/^[0-9a-f]{64}$/);
    expect(albumKey.id).toMatch(/^[0-9a-f]{16}$/);

    // The album's folder drive is encrypted with that key.
    expect(hub.writerAlbumKeys.get(record.driveKey)).toBe(albumKey.key);

    // `/folder.json` names the key and the Admin's keyring.
    const reopened = restarted(annaDeps);
    const drive = await reopened.drives.openOwn(`folder/${folder.id}`, {
      albumKey: Buffer.from(albumKey.key, "hex"),
    });
    const text = await drive.readSmall("/folder.json", 64 * 1024);
    if (text === undefined) throw new Error("folder.json not found");
    const json: unknown = JSON.parse(text);
    expect(json).toMatchObject({
      keyId: albumKey.id,
      keyring: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
  }, 30_000);

  it("a second phone joins the new album without saved keys and sees the Admin's photo", async () => {
    const hub = createFakeHub();
    const annaDeps = phoneDeps(hub, { deviceName: "Anna" });
    const nilsDeps = phoneDeps(hub, { deviceName: "Nils" });
    const anna = createPhotoStore(annaDeps);
    const nils = createPhotoStore(nilsDeps);
    await anna.ready();
    await nils.ready();
    const created = await anna.createFolder("Trip");
    if (created[0]) throw created[0];
    const folder = created[1].folder;
    await joinThroughAsk(anna, folder.id, nils, folder.shareKey);

    const added = await anna.addBytes("from-anna.jpg", new Uint8Array([1, 2, 3]), folder.id);
    if (added[0]) throw added[0];

    let seen = false;
    const deadline = Date.now() + 5_000;
    while (!seen && Date.now() < deadline) {
      seen = (await nils.list()).some((p) => p.name === "from-anna.jpg");
      if (!seen) await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await anna.close();
    await nils.close();
    expect(seen).toBe(true);
    const annaKeys = savedFolders(annaDeps).find((f) => f.id === folder.id)?.albumKeys;
    expect(annaKeys).toHaveLength(1);
    const nilsKeys = savedFolders(nilsDeps).find((f) => f.albumKeys?.length)?.albumKeys;
    expect(nilsKeys).toEqual(annaKeys);
  }, 30_000);
});
