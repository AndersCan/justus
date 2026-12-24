/** The membership notes of an album stay in the phone's saved record over a restart. */
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import { createFakeFiles } from "./fakes/fake-files.ts";
import { fakeStoreDeps } from "./fakes/fake-store-deps.ts";

const SHARE_KEY = "0123456789abcdef".repeat(4);
const BEN = "c".repeat(64);
const CLEO = "d".repeat(64);

interface SavedState {
  folders: { id: string; notes?: Record<string, unknown> }[];
}

it("keeps the good notes of an album over a restart and drops a damaged one", async () => {
  const files = createFakeFiles();
  const storageDir = files.mkdtempSync("/justus-notes-");
  const cacheDir = join(storageDir, "cache");
  files.mkdirSync(cacheDir, { recursive: true });
  const stateFile = join(storageDir, "justus.json");
  const note = {
    version: 1,
    album: SHARE_KEY,
    identity: BEN,
    state: "out",
    counter: 2,
    at: 5,
    publicKey: "e".repeat(64),
    signature: "f".repeat(128),
  };
  const album = {
    id: "trip",
    name: "Trip",
    role: "reader",
    pending: true,
    shareKey: SHARE_KEY,
    driveKey: "",
    createdAt: 0,
    notes: { [BEN]: note, [CLEO]: { ...note, identity: CLEO, counter: "2" } },
  };
  const state = { version: 2, name: "Ada", activeFolderId: "trip", folders: [album] };
  files.writeFileSync(stateFile, JSON.stringify(state), "utf8");

  const store = createPhotoStore(
    fakeStoreDeps({ storageDir, cacheDir, seedOnEmpty: false, fs: files }),
  );
  await store.ready();
  // Making an album saves every record again.
  await store.createFolder("Another");
  await store.close();

  const saved: SavedState = JSON.parse(files.readFileSync(stateFile, "utf8"));
  expect(saved.folders.find((folder) => folder.id === "trip")?.notes).toEqual({ [BEN]: note });
});
