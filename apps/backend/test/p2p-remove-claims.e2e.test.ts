/** A removed person whose drive's header names the core of somebody else's photos, against real stores and connections. */
import Corestore from "corestore";
import Hypercore from "hypercore";
import crypto from "hypercore-crypto";
import Hyperdrive from "hyperdrive";
import { randomBytes } from "node:crypto";
import { afterEach, expect, it } from "vite-plus/test";
import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { createServing, type ServingAlbum } from "../src/albums/serving.ts";
import type { Drive } from "../src/ports/drive-store.ts";
import { addPhoto, ok } from "./p2p-old-drives.helpers.ts";
import { eventually, type Peer, sharedAlbum } from "./p2p-scenarios.ts";
import { realNet } from "./real-peers.ts";
import { makeTmpDir } from "./tmp-dirs.ts";
import { joinAlbum, keyOf, namesOn, untilLists } from "./video-album.ts";

const PHOTO = Buffer.from("a photo of Ben");
const ALBUM_KEY = randomBytes(32);
const ADA = "aa".repeat(32);
const DEE = "dd".repeat(32);
/** How long the removed person must get nothing. Somebody who is let in has the photo within a second. */
const QUIET_MS = 3_000;

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function hexOf(key: Uint8Array): string {
  return Buffer.from(key).toString("hex");
}

async function phone(dir: string): Promise<HyperDriveStore> {
  const drives = createHyperDriveStore(dir);
  cleanups.push(() => drives.close());
  await drives.ready();
  return drives;
}

/** The store of an app that follows no rule. */
async function changedStore(): Promise<any> {
  const store: any = new Corestore(makeTmpDir("justus-claims-"));
  cleanups.push(() => store.close());
  await store.ready();
  return store;
}

/** The two ends of one real Noise connection, open. */
async function connection(): Promise<[any, any]> {
  const [a, b] = [true, false].map((first) => Hypercore.createProtocolStream(first) as any);
  a.pipe(b).pipe(a);
  const ends = [a.noiseStream, b.noiseStream] as [any, any];
  for (const end of ends) {
    end.on("error", () => {});
    cleanups.push(() => end.destroy());
  }
  await Promise.all(ends.map((end) => end.opened));
  return ends;
}

async function openOn(drives: HyperDriveStore, options: OpenForeignOptions) {
  const { key, albumKey } = options;
  const [error, drive] = await drives.open(key, { timeoutMs: 5_000, albumKey });
  if (error) throw error;
  return drive;
}

function untilRead(drive: Drive): Promise<unknown> {
  return eventually(
    () => drive.download("/photo", { timeoutMs: 1_000 }),
    (outcome) => outcome === "here",
    "the photo arrives",
  );
}

/** Ada's phone just after a restart, with Ben's photo on its disk and his drive not opened yet. */
async function adaAfterRestart() {
  const [ben, dir] = [await phone(makeTmpDir("justus-claims-")), makeTmpDir("justus-claims-")];
  const bens = await ben.openOwn("album", { albumKey: ALBUM_KEY });
  await bens.put("/photo", PHOTO);
  const before = createHyperDriveStore(dir);
  await before.ready();
  const [ours, theirs] = await connection();
  before.replicate(ours);
  ben.replicate(theirs);
  await untilRead(await openOn(before, { key: bens.key, albumKey: ALBUM_KEY }));
  ours.destroy();
  await before.close();

  const plain = await changedStore();
  const copy: any = new Hyperdrive(plain.session(), Buffer.from(bens.key, "hex"), {
    encryptionKey: ALBUM_KEY,
  });
  const [toCopy, fromBen] = await connection();
  plain.replicate(toCopy);
  ben.replicate(fromBen);
  const files: Uint8Array = (await copy.getBlobs()).core.key;
  toCopy.destroy();
  return { ada: await phone(dir), bensKey: bens.key, files };
}

interface AlbumOptions {
  drives: string[];
  /** The identity of the Admin; Ada when absent. */
  admin?: string;
  holders?: string[];
  removed?: string[];
}

function album(id: string, options: AlbumOptions): ServingAlbum {
  const { drives, admin = ADA, holders = [], removed = [] } = options;
  const standings = Object.fromEntries([
    ...holders.map((identity) => [identity, { name: "inAlbum", counter: 1, wasListed: true }]),
    ...removed.map((identity) => [identity, { name: "removed", counter: 2, wasListed: true }]),
  ]);
  return {
    id,
    shareKey: id,
    isPutAway: false,
    drives: new Set(drives),
    provenDrives: new Set(),
    ownDrives: new Set(),
    unknownHolders: new Set(),
    serving: {
      areListsRead: true,
      admin,
      standings,
      whose: (person: string) => ({ person, isShutOut: false }),
    },
  };
}

/** What a removed person still knows of the album. */
interface Named {
  bensKey: string;
  files: Uint8Array;
}

interface ConnectOptions {
  store: any;
  identity: string;
  albums: ServingAlbum[];
}

interface HeaderOptions extends ConnectOptions {
  key: string;
}

interface OpenForeignOptions {
  key: string;
  albumKey?: Buffer;
}

/** Connects a peer who proved to be `identity`, under the app's own rule for `albums`. */
async function connect(ada: HyperDriveStore, options: ConnectOptions): Promise<void> {
  const { store, identity, albums } = options;
  const serving = createServing({
    personOf: (person) => person,
    phoneNow: (identity) => identity,
    isHolder: () => false,
    isRefusedDrive: () => false,
    ownDriveKey: () => ADA,
    askDriveKeys: () => [],
    albums: () => albums,
    discoveryKeyOf: ada.discoveryKeyOf,
    driveOfCore: ada.driveOfCore,
    servingChanged: () => {},
    log: () => {},
  });
  const [ours, theirs] = await connection();
  ada.replicate(ours, (discoveryKey: string) => serving.mayServe({ identity, discoveryKey }));
  store.replicate(theirs);
}

/** Makes the drive's header name `files` as the core of its photos. */
async function nameFiles(raw: any, files: Uint8Array): Promise<void> {
  await raw.ready();
  raw.db.metadata.contentFeed = files;
  await raw.put("/photo", PHOTO);
}

/** A drive in the format without a manifest: nothing but its header says which core its photos are in. */
async function driveWithoutManifest(store: any): Promise<any> {
  const keyPair = crypto.keyPair();
  const index = store.get({ key: keyPair.publicKey, keyPair });
  await index.ready();
  cleanups.push(() => index.close());
  return new Hyperdrive(store.session(), keyPair.publicKey);
}

/** Ada's phone reads the header of a drive that `store` holds. */
async function untilHeaderRead(ada: HyperDriveStore, options: HeaderOptions) {
  const drive = await openOn(ada, { key: options.key });
  await connect(ada, options);
  await eventually(
    () => drive.fetchIndex({ timeoutMs: 1_000 }),
    (outcome) => outcome === "fetched",
    "the drive's index arrives",
  );
}

async function askFor(store: any, files: Uint8Array): Promise<any> {
  const core = store.get({ key: files });
  await core.ready();
  core.download({ start: 0, end: -1 });
  return core;
}

it("a member of another album gets no photo of the album they were removed from by naming its core", async () => {
  const { ada, bensKey, files } = await adaAfterRestart();
  const store = await changedStore();
  const liar = await driveWithoutManifest(store);
  await nameFiles(liar, files);
  const [key, identity] = [hexOf(liar.key), "cc".repeat(32)];
  const albums = [
    album("shared", { drives: [bensKey], removed: [identity] }),
    album("other", { drives: [key], holders: [identity] }),
  ];
  await untilHeaderRead(ada, { store, identity, albums, key });
  const core = await askFor(store, files);
  await connect(ada, { store, identity, albums });
  await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
  expect(core.length).toBe(0);
}, 60_000);

it.each([
  { name: "the core of its photos", lists: ({ files }: Named) => hexOf(files) },
  { name: "its drive", lists: ({ bensKey }: Named) => bensKey },
])(
  "a removed person who is the Admin of another album gets no photo by listing $name there",
  async ({ lists }) => {
    const { ada, bensKey, files } = await adaAfterRestart();
    const store = await changedStore();
    const identity = "cc".repeat(32);
    const listed = lists({ bensKey, files });
    const albums = [
      album("shared", { drives: [bensKey], removed: [identity] }),
      album("false", { drives: [listed], admin: identity }),
    ];
    // The other album opens first, and Ada's phone takes what it lists for a drive.
    void ada.open(listed, { timeoutMs: 1_000 });
    const core = await askFor(store, files);
    await connect(ada, { store, identity, albums });
    await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
    expect(core.length).toBe(0);
  },
  60_000,
);

it("a removed person gets no photo by naming its core on their own identity drive", async () => {
  const { ada, bensKey, files } = await adaAfterRestart();
  const store = await changedStore();
  // The only kind of drive whose key a phone can prove to be its identity.
  const liar: any = new Hyperdrive(store.session());
  await nameFiles(liar, files);
  const identity = hexOf(liar.key);
  expect(identity).toBe(hexOf(Hypercore.key(liar.core.keyPair.publicKey)));
  const albums = [album("shared", { drives: [bensKey], removed: [identity] })];
  await untilHeaderRead(ada, { store, identity, albums, key: identity });
  const core = await askFor(store, files);
  await connect(ada, { store, identity, albums });
  await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
  expect(core.length).toBe(0);
}, 60_000);

it("a member still gets a photo whose core somebody else's drive names too", async () => {
  const { ada, bensKey, files } = await adaAfterRestart();
  const store = await changedStore();
  const liar = await driveWithoutManifest(store);
  await nameFiles(liar, files);
  const [key, identity] = [hexOf(liar.key), "cc".repeat(32)];
  const albums = [
    album("shared", { drives: [bensKey], holders: [DEE], removed: [identity] }),
    album("other", { drives: [key], holders: [identity] }),
  ];
  await untilHeaderRead(ada, { store, identity, albums, key });
  await openOn(ada, { key: bensKey, albumKey: ALBUM_KEY });
  const dees = await phone(makeTmpDir("justus-claims-"));
  const drive = await openOn(dees, { key: bensKey, albumKey: ALBUM_KEY });
  await connect(ada, { store: dees, identity: DEE, albums });
  await untilRead(drive);
  expect(await drive.readSmall("/photo", 100)).toBe(PHOTO.toString());
}, 60_000);

it("phones on peer protocol 6 and 7 exchange no photo, and two on 6 still do after a Remove", async () => {
  const net = await realNet();
  cleanups.push(() => net.destroy());
  const {
    admin: ada,
    joiner: ben,
    folderId,
    joinerFolderId,
  } = await sharedAlbum(net, "Ada", "Ben");
  const { peer: cy } = await joinAlbum({ net, admin: ada, name: "Cy" });
  await addPhoto(ben, joinerFolderId, "b1.jpg", 20);
  for (const peer of [ada, ben, cy]) await untilLists(peer, ["a.jpg", "b1.jpg"]);
  const cysKey = await keyOf(ada, "Cy");
  await ben.stop();
  await cy.stop();
  await ok(ada.store.removeMember(folderId, cysKey));
  await addPhoto(ada, folderId, "a2.jpg", 40);

  const from = ada.events.length;
  const older = (peer: Peer) => net.peer(peer.name, peer.storageDir, { isProtocol6: true });
  const [benOn6, cyOn6] = [await older(ben), await older(cy)];
  await addPhoto(benOn6, joinerFolderId, "b2.jpg", 60);
  await eventually(
    () => namesOn(cyOn6),
    (names) => names.includes("b2.jpg"),
    "Cy gets what Ben adds on 6",
    30_000,
  );
  await eventually(
    () => Promise.resolve(ada.events.slice(from)),
    (events) =>
      events.some(({ event, fields }) => {
        return event === "identity.proven" && fields.identity === undefined;
      }),
    "Ada meets a phone on 6",
    30_000,
  );
  await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
  expect(await namesOn(ada)).toContain("a2.jpg");
  expect(await namesOn(ada)).not.toContain("b2.jpg");
  expect(await namesOn(benOn6)).not.toContain("a2.jpg");
  expect(await namesOn(cyOn6)).not.toContain("a2.jpg");
}, 120_000);
