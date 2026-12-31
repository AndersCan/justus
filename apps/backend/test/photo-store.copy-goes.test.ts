/** The copy of an album goes from a phone whole, or the next start goes on with it. */
import { expect, it } from "vite-plus/test";
import type { P2pEvent } from "../src/p2p-log.ts";
import type { StoredDrive } from "../src/ports/drive-store.ts";
import { joinAsMember } from "./fakes/fake-store-deps.ts";
import { albumKeyFor } from "./fakes/fake-world.ts";
import { gate } from "./fakes/late-files.ts";
import {
  acceptAsk,
  askThroughNewLink,
  doraWithAPhoto,
  phone,
  type Phone,
  photosOn,
  savedAlbum,
  turnOff,
  turnOn,
} from "./fakes/limited-phone.ts";

const WAIT = { timeout: 15_000 };

/** Cleo is in the album too, and Dora's phone has a photo of hers. */
async function withCleo() {
  const album = await doraWithAPhoto();
  const { hub, ada, dora, id, shareKey } = album;
  const cleo = phone(hub, "Cleo");
  await cleo.store.ready();
  const cleoKey = await joinAsMember(ada.store, id, cleo.store, shareKey);
  await cleo.store.addBytes("cleo.jpg", new Uint8Array([5, 6]));
  await expect.poll(() => photosOn(dora), WAIT).toEqual(["cleo.jpg", "dora.jpg"]);
  const albumKey = albumKeyFor(dora.deps, { driveKey: shareKey });
  if (!albumKey) throw new Error("Dora's phone has no key of the album");
  return { ...album, cleo, cleoKey, albumKey };
}

interface AlbumKeyOptions {
  albumKey: Uint8Array;
}

async function othersOnDisk(who: Phone, options: AlbumKeyOptions): Promise<string[]> {
  const drives: StoredDrive[] = await who.deps.drives.drivesUnder(options.albumKey);
  return drives.flatMap(({ key, isOwn }) => (isOwn ? [] : key));
}

async function albumsOn(who: Phone): Promise<string[]> {
  return (await who.store.folders()).folders.map(({ name }) => name);
}

type Way = "the Admin deletes the album" | "Dora leaves";

it.each<{ way: Way }>([{ way: "the Admin deletes the album" }, { way: "Dora leaves" }])(
  "the next start deletes the copy when the disk could not be read as $way",
  async ({ way }) => {
    const { ada, dora: first, cleo, id, shareKey, cleoKey, albumKey } = await withCleo();
    await turnOff(first);
    const errors: unknown[] = [];
    first.deps.log = (told: P2pEvent) => {
      if (told.event === "error") errors.push(told.fields.where);
    };
    const dora = await turnOn(first, { devices: true });
    const drivesUnder = dora.deps.drives.drivesUnder.bind(dora.deps.drives);
    dora.deps.drives.drivesUnder = () => Promise.reject(new Error("the disk does not answer"));
    const shown = { isUnchecked: true, lastCopies: 9 } as const;
    const [album] = (await dora.store.folders()).folders;
    const [failed] = await (way === "Dora leaves"
      ? dora.store.leaveAlbum(album?.id ?? "", shown)
      : ada.store.deleteAlbum(id));
    expect(failed).toBeNull();
    await expect.poll(() => albumsOn(dora), WAIT).toEqual([]);
    expect(errors).toContain("drivesOnDisk");
    dora.deps.drives.drivesUnder = drivesUnder;
    expect(await othersOnDisk(dora, { albumKey })).toContain(cleoKey);
    expect(savedAlbum(dora.deps).shareKey).toBe(shareKey);

    await Promise.all([ada, dora, cleo].map(turnOff));
    const again = await turnOn(dora, { devices: true });
    expect(await albumsOn(again)).toEqual([]);
    // The Admin's drive stays for the note on it, or until she saw that Dora left.
    expect(await othersOnDisk(again, { albumKey })).toEqual([shareKey]);
    await turnOff(again);
  },
  60_000,
);

it("a drive that comes open after the album was deleted does not stay", async () => {
  const { ada, dora, cleo, id, shareKey, cleoKey, albumKey } = await withCleo();
  await turnOff(dora);
  const { open, opened } = gate();
  const asked: string[] = [];
  async function beforeOpen(key: string): Promise<void> {
    if (key !== cleoKey) return;
    asked.push(key);
    await opened;
  }
  const again = await turnOn(dora, { devices: true, beforeOpen });
  await expect.poll(() => asked, WAIT).toContain(cleoKey);
  expect((await ada.store.deleteAlbum(id))[0]).toBeNull();
  await expect.poll(() => albumsOn(again), WAIT).toEqual([]);
  const { drives } = again.deps;
  const purge = drives.purge.bind(drives);
  const purged: string[] = [];
  drives.purge = async (...args: Parameters<typeof purge>) => {
    await purge(...args);
    purged.push(args[0]);
  };
  open();
  await expect.poll(() => purged, WAIT).toEqual(asked);
  expect(await othersOnDisk(again, { albumKey })).toEqual([shareKey]);
  await Promise.all([ada, cleo, again].map(turnOff));
}, 60_000);

it("a drive that comes open late stays for an album that Dora is let into again", async () => {
  const { ada, dora, cleo, id, shareKey, cleoKey } = await withCleo();
  await turnOff(dora);
  const { open, opened } = gate();
  let hasLeft = false;
  let late = 0;
  async function beforeOpen(key: string): Promise<void> {
    if (key !== cleoKey || hasLeft) return;
    late += 1;
    await opened;
  }
  const ended: string[] = [];
  async function beforeRelease(key: string): Promise<void> {
    if (key === cleoKey) ended.push("closed");
  }
  const again = await turnOn(dora, { devices: true, beforeOpen, beforeRelease });
  await expect.poll(() => late, WAIT).toBeGreaterThan(0);
  const [album] = (await again.store.folders()).folders;
  const shown = { isUnchecked: true, lastCopies: 9 } as const;
  expect((await again.store.leaveAlbum(album?.id ?? "", shown))[0]).toBeNull();
  await expect.poll(() => albumsOn(again), WAIT).toEqual([]);
  hasLeft = true;
  await askThroughNewLink(again, { admin: ada, albumId: id });
  await acceptAsk(ada, { albumId: id });
  await expect.poll(() => photosOn(again), WAIT).toEqual(["cleo.jpg"]);
  expect(savedAlbum(again.deps).shareKey).toBe(shareKey);

  const { drives } = again.deps;
  const purge = drives.purge.bind(drives);
  drives.purge = async (...args: Parameters<typeof purge>) => {
    if (args[0] === cleoKey) ended.push("purged");
    await purge(...args);
  };
  ended.length = 0;
  open();
  await expect.poll(() => ended, WAIT).toHaveLength(late);
  // Only the new album's drive still hears of what Cleo adds.
  await cleo.store.addBytes("later.jpg", new Uint8Array([7, 8]));
  await expect.poll(() => photosOn(again), WAIT).toEqual(["cleo.jpg", "later.jpg"]);
  expect(ended).not.toContain("purged");
  await Promise.all([ada, cleo, again].map(turnOff));
}, 60_000);
