/** Real phones: one that cannot show a HEIC photo gets it as a JPEG that another phone makes. */
import { readFileSync, writeFileSync } from "node:fs";
import * as nodeFs from "node:fs";
import { join as joinPath } from "node:path";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { box } from "../../../packages/core/src/photos/inspect/testing-heic.ts";
import type { ConvertAnswer, ConvertJob, HostConvert } from "../src/originals/convert-port.ts";
import { DULL_JPEG, HEIC_AS_JPEG, HEIC_PHOTO, PLAIN_HEIC, PLAIN_PNG } from "./heic-photo.ts";
import {
  addTo,
  type AlbumOptions,
  type JoinOptions,
  load,
  type OriginalsAlbum,
  originalsAlbum,
  type Phone,
  untilPhoto,
} from "./originals-album.ts";
import { eventually } from "./real-peers.ts";
import { keyOf } from "./video-album.ts";

const NAME = "beach.heic";

const albums: OriginalsAlbum[] = [];

afterEach(async () => {
  await Promise.all(albums.splice(0).map(({ net }) => net.destroy()));
});

/** A phone whose own code makes `file` of every photo. */
function converterTo(file: Uint8Array) {
  return vi.fn<HostConvert>(({ out }: ConvertJob): Promise<ConvertAnswer> => {
    writeFileSync(out, file);
    return Promise.resolve("made");
  });
}

/** An album whose Admin's phone shows HEIC and converts it. Whoever joins has a phone that does neither. */
async function newAlbum(convert: HostConvert, options: Omit<AlbumOptions, "convert"> = {}) {
  const album = await originalsAlbum({ ...options, convert });
  albums.push(album);
  await showFormats(album.ada, "all");
  return {
    ada: album.ada,
    async join(name: string, options?: JoinOptions) {
      const phone = await album.join(name, options);
      await showFormats(phone, "no heic");
      return phone;
    },
  };
}

async function showFormats(phone: Phone, which: "all" | "no heic"): Promise<void> {
  const [failed] = await phone.peer.store.setShownFormats(
    which === "all" ? ["jpeg", "png", "webp", "heic"] : ["jpeg", "png", "webp"],
  );
  if (failed) throw failed;
}

async function open(phone: Phone): Promise<{ type?: string; body: Buffer }> {
  const { url } = await untilPhoto(phone, { name: NAME });
  const { headers, body } = await load(phone, url);
  return { type: headers["Content-Type"], body };
}

const AS_JPEG = { type: "image/jpeg", body: Buffer.from(HEIC_AS_JPEG) };
const AS_HEIC = { type: "image/heic", body: Buffer.from(HEIC_PHOTO) };

function driveKeyOf(phone: Phone): string {
  const saved = readFileSync(joinPath(phone.peer.storageDir, "justus.json"), "utf8");
  const { folders } = JSON.parse(saved) as { folders: { id: string; driveKey: string }[] };
  return folders.find(({ id }) => id === phone.folderId)?.driveKey ?? "";
}

interface FilesOfOptions {
  /** Whose drive of the album. */
  owner: Phone;
  folder: "/photos" | "/made";
}

/** What the phone sees in a drive, and which of it has its bytes on the phone. */
async function filesOf(phone: Phone, options: FilesOfOptions) {
  const driveKey = driveKeyOf(options.owner);
  const albumKey = phone.peer.albumKeyOf(driveKey);
  const [failed, drive] = await phone.peer.drives.open(driveKey, { timeoutMs: 5_000, albumKey });
  if (failed) throw failed;
  const listed: string[] = [];
  const here: string[] = [];
  for await (const { path } of drive.list(options.folder)) {
    listed.push(path);
    if (await drive.has(path)) here.push(path);
  }
  return { listed, here };
}

async function emptyCache({ peer }: Phone): Promise<number> {
  const [failed, emptied] = await peer.store.emptyCache();
  if (failed) throw failed;
  return emptied.freedBytes;
}

it("shows a Member and a Viewer one JPEG with its HDR layer, and leaves the original where it is", async () => {
  const convert = converterTo(HEIC_AS_JPEG);
  const { ada, join } = await newAlbum(convert);
  const ben = await join("Ben");
  const vera = await join("Vera", { role: "reader" });
  await addTo(ada, { name: NAME, bytes: HEIC_PHOTO });

  expect(await open(ben)).toEqual(AS_JPEG);
  expect(await open(vera)).toEqual(AS_JPEG);
  expect(await open(ada)).toEqual(AS_HEIC);
  expect(convert).toHaveBeenCalledOnce();
  expect(convert.mock.calls[0]?.[0]).toMatchObject({ hdr: true });
  for (const phone of [ben, vera]) {
    const originals = await filesOf(phone, { owner: ada, folder: "/photos" });
    expect(originals.listed).toHaveLength(1);
    expect(originals.here).toEqual([]);
  }
  const told = ben.peer.changes.filter(({ cause }) => cause === "original");
  expect(told.map(({ original }) => original?.state)).toEqual(["waitingForFormat", undefined]);
}, 60_000);

it("says that nobody can open the photo rather than show a JPEG that lost its HDR", async () => {
  const { ada, join } = await newAlbum(converterTo(DULL_JPEG));
  const ben = await join("Ben");
  await addTo(ada, { name: NAME, bytes: HEIC_PHOTO });

  const opened = vi.fn<(photo: unknown) => void>();
  void open(ben).then(opened, () => {});
  await untilPhoto(ben, {
    name: NAME,
    isReady: ({ originalState }) => originalState === "nobodyCanOpen",
  });
  expect(opened).not.toHaveBeenCalled();
  expect(await filesOf(ada, { owner: ada, folder: "/made" })).toEqual({ listed: [], here: [] });

  await showFormats(ben, "all");
  expect(await open(ben)).toEqual(AS_HEIC);
}, 60_000);

it("gives no JPEG to a person removed while it was made", async () => {
  let finish = () => {};
  const isFinished = new Promise<void>((resolve) => (finish = resolve));
  const convert = vi.fn<HostConvert>(async ({ out }: ConvertJob): Promise<ConvertAnswer> => {
    await isFinished;
    writeFileSync(out, HEIC_AS_JPEG);
    return "made";
  });
  const { ada, join } = await newAlbum(convert);
  const ben = await join("Ben");
  const vera = await join("Vera", { role: "reader" });
  await addTo(ada, { name: NAME, bytes: HEIC_PHOTO });

  const opened = vi.fn<(photo: { body: Buffer }) => void>();
  void open(ben).then(opened, () => {});
  await vi.waitFor(() => expect(convert).toHaveBeenCalledOnce(), { timeout: 20_000 });
  const [failed] = await ada.peer.store.removeMember(ada.folderId, await keyOf(ada.peer, "Ben"));
  expect(failed).toBeNull();
  const seenByVera = open(vera);
  finish();

  expect(await seenByVera).toEqual(AS_JPEG);
  await eventually(
    () => ben.peer.store.folders(),
    ({ folders }) => folders[0]?.notice?.kind === "removed",
    "Ben's phone hears it",
  );
  expect(await ben.peer.store.list({ all: true })).toEqual([]);
  const bodies = opened.mock.calls.map(([{ body }]) => body.length);
  expect(bodies.filter((length) => length > 0)).toEqual([]);
  expect(await emptyCache(ben)).toBe(0);
}, 90_000);

it("deletes the JPEG on every phone when the photo's owner deletes the photo", async () => {
  const { ada, join } = await newAlbum(converterTo(HEIC_AS_JPEG));
  const ben = await join("Ben");
  const vera = await join("Vera", { role: "reader" });
  const { photo } = await addTo(ben, { name: NAME, bytes: HEIC_PHOTO });
  expect(await open(ada)).toEqual(AS_HEIC);
  expect(await open(vera)).toEqual(AS_JPEG);
  const made = { owner: ada, folder: "/made" } as const;
  expect((await filesOf(vera, made)).here).toHaveLength(1);

  const [failed] = await ben.peer.store.remove(photo.id, ben.folderId);
  expect(failed).toBeNull();
  for (const phone of [ada, ben, vera]) {
    await eventually(
      () => filesOf(phone, made),
      ({ listed }) => listed.length === 0,
      `the JPEG gone for ${phone.peer.name}`,
    );
    await vi.waitFor(async () => expect(await emptyCache(phone)).toBe(0), { timeout: 10_000 });
  }
}, 90_000);

it("frees the JPEGs when the cache is emptied, and gets them again when they are opened", async () => {
  const convert = converterTo(HEIC_AS_JPEG);
  const { ada, join } = await newAlbum(convert);
  const ben = await join("Ben");
  await addTo(ada, { name: NAME, bytes: HEIC_PHOTO });
  await open(ben);

  expect(await emptyCache(ben)).toBe(HEIC_AS_JPEG.length);
  expect((await filesOf(ben, { owner: ada, folder: "/made" })).here).toEqual([]);
  expect(await open(ben)).toEqual(AS_JPEG);
  expect(convert).toHaveBeenCalledOnce();

  // The maker keeps what it sent in the last seconds: a phone may still be loading it.
  await vi.waitFor(async () => expect(await emptyCache(ada)).toBe(HEIC_AS_JPEG.length), {
    timeout: 30_000,
    interval: 1_000,
  });
  await emptyCache(ben);
  expect(await open(ben)).toEqual(AS_JPEG);
  expect(convert).toHaveBeenCalledTimes(2);
  expect(await open(ada)).toEqual(AS_HEIC);
}, 90_000);

it("downloads the JPEG and not the original with Download all", async () => {
  const { ada, join } = await newAlbum(converterTo(HEIC_AS_JPEG));
  const ben = await join("Ben");
  await addTo(ada, { name: NAME, bytes: HEIC_PHOTO });
  await ben.peer.store.setNetwork({ mobileData: false });
  const change = { folderId: ben.folderId, isOn: true, mobileData: false };
  expect((await ben.peer.store.setKeepAll(change))[0]).toBeNull();

  await eventually(
    async () => {
      await ben.peer.store.list({ all: true });
      return filesOf(ben, { owner: ada, folder: "/made" });
    },
    ({ here }) => here.length === 1,
    "the JPEG on Ben's phone",
  );
  expect((await filesOf(ben, { owner: ada, folder: "/photos" })).here).toEqual([]);
}, 60_000);

it("downloads and keeps more JPEGs with Download all than may be made for other phones", async () => {
  const limit = Math.floor(HEIC_AS_JPEG.length * 1.5);
  const convert = converterTo(HEIC_AS_JPEG);
  const { ada, join } = await newAlbum(convert, { convertedCacheBytes: limit });
  const ben = await join("Ben");
  for (const seed of [1, 2, 3, 4]) {
    const bytes = Buffer.concat([HEIC_PHOTO, box("free", Uint8Array.of(seed))]);
    await addTo(ada, { name: `${seed}.heic`, bytes });
  }
  await ben.peer.store.setNetwork({ mobileData: false });
  const change = { folderId: ben.folderId, isOn: true, mobileData: false };
  expect((await ben.peer.store.setKeepAll(change))[0]).toBeNull();
  const jpegs = () => filesOf(ben, { owner: ada, folder: "/made" });
  async function listAndLook() {
    await ben.peer.store.list({ all: true });
    return jpegs();
  }
  await eventually(listAndLook, ({ here }) => here.length === 4, "all JPEGs on Ben's phone");
  expect(await emptyCache(ben)).toBe(0);
  await listAndLook();
  expect((await jpegs()).here).toHaveLength(4);
  expect(convert).toHaveBeenCalledTimes(4);

  const [failed, storage] = await ben.peer.store.storage();
  if (failed) throw failed;
  const [album] = storage.albums;
  expect(storage.cacheBytes).toBe(0);
  expect(album?.bytes).toBeGreaterThanOrEqual(4 * HEIC_AS_JPEG.length);
  expect(album?.marks?.elsewhere.count).toBe(0);
  const photos = await ben.peer.store.list({ all: true });
  expect(photos.map(({ holders }) => holders?.here)).toEqual([false, false, false, false]);

  await ben.peer.store.setKeepAll({ ...change, isOn: false });
  const [, off] = await ben.peer.store.storage();
  expect(off?.cacheBytes).toBe(4 * HEIC_AS_JPEG.length);
  expect(off?.albums[0]?.bytes).toBe((album?.bytes ?? 0) - 4 * HEIC_AS_JPEG.length);
  expect(await emptyCache(ben)).toBe(off?.cacheBytes);
}, 90_000);

it("pauses Download all of JPEGs while the phone is short of space", async () => {
  const disk = { free: 1e12 };
  const fs = { ...nodeFs, statfsSync: () => ({ bavail: disk.free, bsize: 1 }) };
  const { ada, join } = await newAlbum(converterTo(HEIC_AS_JPEG), {
    fs: fs as unknown as AlbumOptions["fs"],
  });
  const ben = await join("Ben");
  await addTo(ada, { name: NAME, bytes: HEIC_PHOTO });
  disk.free = 1_000;
  await ben.peer.store.setNetwork({ mobileData: false });
  await ben.peer.store.setKeepAll({ folderId: ben.folderId, isOn: true, mobileData: false });
  async function listAndSeePause() {
    await ben.peer.store.list({ all: true });
    const { folders } = await ben.peer.store.folders();
    return folders[0]?.keepAll?.paused;
  }
  await eventually(listAndSeePause, (paused) => paused === "noSpace", "the pause");
  expect((await filesOf(ben, { owner: ada, folder: "/made" })).here).toEqual([]);
  disk.free = 1e12;
  await eventually(listAndSeePause, (paused) => paused === undefined, "the pause gone");
  expect((await filesOf(ben, { owner: ada, folder: "/made" })).here).toHaveLength(1);
}, 60_000);

it.each([
  ["a HEIC without HDR", "plain.heic", PLAIN_HEIC],
  ["a PNG", "screen.png", PLAIN_PNG],
])(
  "converts and opens %s",
  async (_kind, name, bytes) => {
    const convert = converterTo(DULL_JPEG);
    const { ada, join } = await newAlbum(convert);
    const ben = await join("Ben");
    expect((await ben.peer.store.setShownFormats(["jpeg"]))[0]).toBeNull();
    const { photo } = await addTo(ada, { name, bytes });
    expect(photo.original?.hdr).toBe("no");

    const { url } = await untilPhoto(ben, { name });
    expect((await load(ben, url)).body).toEqual(Buffer.from(DULL_JPEG));
    expect(convert.mock.calls[0]?.[0]).toMatchObject({ hdr: false });
  },
  60_000,
);

it.each([
  { blocks: "nobody", isMade: true },
  { blocks: "the one who asks", isMade: false },
  { blocks: "the one who is asked", isMade: false },
])(
  "makes a JPEG between two phones, where one blocks $blocks: $isMade",
  async (row) => {
    const convert = converterTo(HEIC_AS_JPEG);
    const blockedOn = { Ben: new Set<string>(), Cem: new Set<string>() };
    const album = await originalsAlbum({
      phones: {
        Ben: { isBlocked: (identity) => blockedOn.Ben.has(identity) },
        Cem: { isBlocked: (identity) => blockedOn.Cem.has(identity), convert },
      },
    });
    albums.push(album);
    const { ada, join } = album;
    const cem = await join("Cem");
    const ben = await join("Ben");
    for (const phone of [ada, cem]) await showFormats(phone, "all");
    await showFormats(ben, "no heic");
    await addTo(ada, { name: NAME, bytes: HEIC_PHOTO });
    expect(await open(cem)).toEqual(AS_HEIC);
    await untilPhoto(ben, {
      name: NAME,
      isReady: ({ holders }) =>
        holders?.kind === "inAlbum" && holders.others.some(({ name }) => name === "Cem"),
    });

    const identityOf = ({ peer }: Phone) => peer.store.identity() ?? "";
    if (row.blocks === "the one who asks") blockedOn.Cem.add(identityOf(ben));
    if (row.blocks === "the one who is asked") blockedOn.Ben.add(identityOf(cem));
    for (const { peer } of [ben, cem]) peer.store.blocksChanged();

    const shown = open(ben).catch(() => undefined);
    if (row.isMade) expect(await shown).toEqual(AS_JPEG);
    else {
      await untilPhoto(ben, {
        name: NAME,
        isReady: ({ originalState }) => originalState === "nobodyCanOpen",
      });
    }
    expect(convert).toHaveBeenCalledTimes(row.isMade ? 1 : 0);
  },
  60_000,
);
