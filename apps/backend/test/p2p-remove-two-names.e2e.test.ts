/** Somebody asked under one identity with a drive that proves another: a Remove leaves neither of the two anything. */
import { afterEach, expect, it } from "vite-plus/test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { makeNote } from "../src/albums/membership-note.ts";
import { changedApp, closeChangedApps, coresIn } from "./changed-app.ts";
import { addPhoto, ok } from "./p2p-old-drives.helpers.ts";
import { eventually } from "./real-peers.ts";
import { makeTmpDir } from "./tmp-dirs.ts";
import { albumOfThree, closeAlbums, keyOf, untilLists } from "./video-album.ts";

afterEach(async () => {
  await closeChangedApps();
  await closeAlbums();
});
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface SavedAlbum {
  shareKey: string;
  holders?: Record<string, string>;
  notes?: Record<string, { state: string }>;
}

function changeAlbum(storageDir: string, change: (album: SavedAlbum) => void): void {
  const path = join(storageDir, "justus.json");
  const state = JSON.parse(readFileSync(path, "utf8"));
  change(state.folders[0]);
  writeFileSync(path, JSON.stringify(state));
}

function albumOf(storageDir: string): SavedAlbum {
  return JSON.parse(readFileSync(join(storageDir, "justus.json"), "utf8")).folders[0];
}

/** Opens the identity kept in a stopped phone's storage, or makes a new one there. */
async function withIdentity<T>(
  storageDir: string,
  use: (store: ReturnType<typeof createHyperDriveStore>, identity: string) => Promise<T>,
): Promise<T> {
  const store = createHyperDriveStore(join(storageDir, "corestore"));
  await store.ready();
  try {
    return await use(store, (await store.openOwn()).key);
  } finally {
    await store.close();
  }
}

it("a removed person gets nothing under the other identity they asked with, also after restarts", async () => {
  const { net, admin, joiner: ben, third: cy, folderId, joinerFolderId } = await albumOfThree();
  await addPhoto(ben, joinerFolderId, "b1.jpg", 25);
  for (const peer of [admin, ben, cy]) await untilLists(peer, ["a.jpg", "b1.jpg"]);
  const cyKey = await keyOf(admin, "Cy");
  const drives = [albumOf(admin.storageDir).shareKey, await keyOf(admin, "Ben")];
  await Promise.all([admin.stop(), ben.stop(), cy.stop()]);
  const cores = await coresIn({ storageDir: cy.storageDir, driveKeys: drives });

  // As if Cy's changed app had asked under this identity, and was let in before Ada's phone read Cy's drive.
  const identityDir = makeTmpDir("justus-other-name-");
  const other = await withIdentity(identityDir, async (_store, identity) => identity);
  const note = await withIdentity(admin.storageDir, async (store) => {
    const album = albumOf(admin.storageDir).shareKey;
    const [error, signed] = await makeNote(
      { album, identity: other, state: "in", counter: 1, at: Date.now() },
      { sign: (message) => store.signAsIdentity(message) },
    );
    if (error) throw error;
    return signed;
  });
  for (const { storageDir } of [admin, ben]) {
    changeAlbum(storageDir, (album) => {
      album.notes = { ...album.notes, [other]: note };
      album.holders = { ...album.holders, [cyKey]: other };
    });
  }

  const [ada, benAgain] = [
    await net.peer("Ada", admin.storageDir),
    await net.peer("Ben", ben.storageDir),
  ];
  await eventually(
    () => ada.store.status(),
    ({ members }) => members.length === 3,
    "the album is open",
  );
  await ok(ada.store.removeMember(folderId, cyKey));
  await eventually(
    () => benAgain.store.status(),
    ({ members }) => members.length === 2,
    "Cy gone",
  );
  await pause(4_000);

  const app = await changedApp({ net, cores, identityDir });
  const isConnected = () =>
    eventually(
      async () => app.connections(),
      (count) => count >= 2,
      "connected to both",
      60_000,
    );
  await isConnected();
  await pause(10_000);
  expect(app.identity).toBe(other);
  expect(await app.blocks()).toEqual({});

  await Promise.all([ada.stop(), benAgain.stop()]);
  await net.peer("Ada", admin.storageDir);
  await net.peer("Ben", ben.storageDir);
  await isConnected();
  await pause(10_000);
  expect(await app.blocks()).toEqual({});
  for (const { storageDir } of [admin, ben]) {
    expect(albumOf(storageDir).notes?.[other]?.state).toBe("out");
  }
}, 240_000);
