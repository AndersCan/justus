/**
 * Joining from a phone whose request was made by an old version: that version wrote the phone's own
 * drive for the album before there was an album key, so the drive cannot be read with it.
 */
import * as nodeFs from "node:fs";
import { join } from "node:path";
import createTestnet from "hyperdht/testnet";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { createHyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { createHyperPeerNetwork } from "../src/adapters/hyper-peer-network.ts";
import { createPhotoStore, type PhotoStore } from "../src/photo-store.ts";
import type { Drive, DriveStore } from "../src/ports/drive-store.ts";
import { fakeStoreDeps } from "./fakes/fake-store-deps.ts";
import { albumIn, eventually } from "./p2p-scenarios.ts";
import { makeTmpDir } from "./tmp-dirs.ts";

/** Longer than the Admin's app goes on opening the drives of a phone it just met. */
const MEETING_MS = 2_000;

const PHOTO = new Uint8Array([7, 7, 7]);

const cleanups: Array<() => Promise<unknown> | void> = [];
afterEach(async () => {
  // Phones close before the network they are on.
  for (const cleanup of cleanups.splice(0).toReversed()) await cleanup();
});

interface PhoneOptions {
  name: string;
  bootstrap: string[];
  storageDir?: string;
  /** Changes the phone's storage before the app starts on it. */
  onDrives?: (drives: DriveStore) => void;
}

async function startPhone(options: PhoneOptions) {
  const storageDir = options.storageDir ?? makeTmpDir("justus-plain-ask-");
  const drives = createHyperDriveStore(join(storageDir, "corestore"));
  options.onDrives?.(drives);
  const store = createPhotoStore(
    fakeStoreDeps({
      storageDir,
      cacheDir: join(storageDir, "cache"),
      fs: nodeFs,
      deviceName: options.name,
      drives,
      network: createHyperPeerNetwork({
        bootstrap: options.bootstrap,
        replicate: (conn) => drives.replicate(conn),
      }),
      driveOpenTimeoutMs: 10_000,
    }),
  );
  let closing: Promise<void> | undefined;
  function close(): Promise<void> {
    closing ??= store.close();
    return closing;
  }
  cleanups.push(close);
  await store.ready();
  return { store, close, storageDir };
}

interface LeavePlainDriveOptions {
  code: string;
}

/** What the old version left on the phone's disk after a request with `code`: it wrote the name at each start. */
async function leavePlainDrive(
  storageDir: string,
  options: LeavePlainDriveOptions,
): Promise<string> {
  const drives = createHyperDriveStore(join(storageDir, "corestore"));
  const drive = await drives.openOwn(`ask/${options.code}`);
  const name = Buffer.from(JSON.stringify({ name: "Eve" }));
  await drive.put("/device.json", name);
  await drive.put("/device.json", name);
  await drive.put("/device.json", name);
  await drives.close();
  return drive.key;
}

/** The versions that could not repair such a drive: it is there for other phones to read, and never opens. */
function neverOpens(drives: DriveStore): void {
  const openOwn = drives.openOwn.bind(drives);
  drives.openOwn = async (namespace, options) => {
    if (namespace?.startsWith("ask/")) {
      throw Object.assign(new Error("Decoding error"), { code: "DECODING_ERROR" });
    }
    return openOwn(namespace, options);
  };
}

/** Every drive of another phone that this one opens, by key. */
function openedBy(drives: DriveStore): Map<string, Drive> {
  const opened = new Map<string, Drive>();
  const open = drives.open.bind(drives);
  drives.open = async (key, options) => {
    const result = await open(key, options);
    if (result[1]) opened.set(key, result[1]);
    return result;
  };
  return opened;
}

async function isUnreadable(drive: Drive | undefined): Promise<boolean> {
  return (
    (await drive?.readSmall("/device.json", 1_000).then(() => false, isDecodingError)) === true
  );
}

function isDecodingError(error: { code?: string }): boolean {
  return error.code === "DECODING_ERROR";
}

interface DebugState {
  identityDrive: string;
  connections: Array<{ identityKey: string | null }>;
}

function debugOf(store: PhotoStore): DebugState {
  return store.debugState() as unknown as DebugState;
}

async function albumOnAdmin() {
  const net = await createTestnet(5);
  cleanups.push(() => net.destroy());
  let opened = new Map<string, Drive>();
  const admin = await startPhone({
    name: "Ada",
    bootstrap: net.bootstrap,
    onDrives: (drives) => {
      opened = openedBy(drives);
    },
  });
  const [error, created] = await admin.store.createFolder("Trip");
  if (error) throw error;
  await admin.store.setActive(created.folder.id);
  await admin.store.addBytes("ada.jpg", PHOTO);
  const { identityDrive } = debugOf(admin.store);
  const { id: folderId, shareKey, invite } = created.folder;
  return {
    admin: admin.store,
    adminPhone: admin,
    openedByAdmin: opened,
    bootstrap: net.bootstrap,
    folderId,
    shareKey,
    ask: { code: invite?.code ?? "", owner: identityDrive, albumName: "Trip" },
  };
}

type Album = Awaited<ReturnType<typeof albumOnAdmin>>;

async function acceptAsMember(album: Album): Promise<void> {
  const { requests } = await eventually(
    () => album.admin.requests(),
    (waiting) => waiting.requests.length === 1,
    "the request on the Admin's phone",
    30_000,
  );
  const key = requests[0]?.requesterKey ?? "";
  const [error] = await album.admin.respond(album.folderId, key, true, "member");
  if (error) throw error;
}

/** Both ways: the joiner has the Admin's photo, and the Admin gets the one the joiner adds. */
async function expectPhotosBothWays(album: Album, joiner: PhotoStore): Promise<void> {
  const joined = await eventually(
    () => albumIn(joiner, album.shareKey),
    (found) => found?.role === "member" && !found.pending,
    "the joiner in the album",
    30_000,
  );
  await joiner.setActive(joined?.id ?? "");
  const [error] = await joiner.addBytes("eve.jpg", PHOTO);
  if (error) throw error;
  await Promise.all(
    [album.admin, joiner].map((store) =>
      eventually(
        async () => (await store.list({ all: true })).map((photo) => photo.name).toSorted(),
        (names) => names.join() === "ada.jpg,eve.jpg",
        "both photos",
        30_000,
      ),
    ),
  );
}

describe("joining with a request an old version made", () => {
  it("joins with the same drive, and photos go both ways", async () => {
    const album = await albumOnAdmin();
    const storageDir = makeTmpDir("justus-plain-ask-");
    const plainKey = await leavePlainDrive(storageDir, album.ask);
    const joiner = await startPhone({ name: "Eve", bootstrap: album.bootstrap, storageDir });
    await joiner.store.ask(album.ask);
    await acceptAsMember(album);
    await expectPhotosBothWays(album, joiner.store);
    const { members } = await album.admin.status();
    expect(members.map((member: { key: string }) => member.key)).toContain(plainKey);
  }, 120_000);

  it.each([
    { app: "stays open", isRestarted: false },
    { app: "starts again on the drive as it was", isRestarted: true },
  ])(
    "an accepted request that could not open its album joins after an update, when the Admin's app $app",
    async ({ isRestarted }) => {
      const album = await albumOnAdmin();
      const storageDir = makeTmpDir("justus-plain-ask-");
      const plainKey = await leavePlainDrive(storageDir, album.ask);
      const eve = { name: "Eve", bootstrap: album.bootstrap, storageDir };
      const before = await startPhone({ ...eve, onDrives: neverOpens });
      await before.store.ask(album.ask);
      await acceptAsMember(album);
      await eventually(
        async () => (await before.store.folders()).asks[0]?.accepted,
        (accepted) => accepted === "cannotOpen",
        "the album that cannot be opened",
        30_000,
      );
      await eventually(
        () => isUnreadable(album.openedByAdmin.get(plainKey)),
        (isUnread) => isUnread,
        "the drive as it was, on the Admin's phone",
        30_000,
      );
      if (isRestarted) {
        await album.adminPhone.close();
        const { storageDir: adminDir } = album.adminPhone;
        const again = { name: "Ada", bootstrap: album.bootstrap, storageDir: adminDir };
        album.admin = (await startPhone(again)).store;
        // The two phones meet before the update: nothing the Admin's app does at its start helps after that.
        await eventually(
          async () => debugOf(album.admin).connections.map(({ identityKey }) => identityKey),
          (connected) => connected.includes(debugOf(before.store).identityDrive),
          "Eve's phone connected to the Admin's",
          30_000,
        );
        await new Promise((resolve) => setTimeout(resolve, MEETING_MS));
      }
      await before.close();

      const updated = await startPhone(eve);
      await expectPhotosBothWays(album, updated.store);
    },
    150_000,
  );
});
