/** The DriveStore contract for taking files off this device while they may be read, sent or fetched. */
import type { Drive } from "../../src/ports/drive-store.ts";
import { eventually, type Check } from "../p2p-scenarios.ts";
import type { DriveCase, DriveWorld } from "./drive-store.contract.ts";

const WAIT = { timeoutMs: 5_000 };
const PHOTO = Buffer.alloc(300_000, 7);

/** Bytes no other path has: files with the same bytes can count as one. */
const photoAt = (path: string) => Buffer.alloc(300_000, path);

/** `a` owns a drive with these files; `b` is connected and has fetched each. */
async function shared(world: DriveWorld, options: { paths: string[]; t: Check }) {
  const { paths, t } = options;
  const a = await world.node();
  const b = await world.node();
  await a.connect();
  await b.connect();
  const own = await a.store.openOwn("folder/x");
  for (const path of paths) await own.put(path, photoAt(path));
  const [err, remote] = await b.store.open(own.key, { timeoutMs: 10_000 });
  t.noErr([err], "b opens the drive");
  if (!remote) throw new Error("open returned no drive");
  for (const path of paths) await fetched(remote, path);
  return { a, b, own, remote };
}

function fetched(drive: Drive, path: string) {
  return eventually(
    () => drive.download(path, WAIT),
    (result) => result === "here",
    `${path} is fetched`,
  );
}

async function openedAt(options: { from: DriveWorldStore; drive: Drive; version: number }) {
  const { from, drive, version } = options;
  const [err, copy] = await from.openAt(drive.key, version, WAIT);
  if (err) throw err;
  return copy;
}
type DriveWorldStore = Awaited<ReturnType<DriveWorld["node"]>>["store"];

export const clearingCases: DriveCase[] = [
  {
    name: "C1 the writer clears a file while connected: it stays gone until it is fetched, and comes back whole",
    async run(world, t) {
      const { own, remote } = await shared(world, { paths: ["/photos/1.heic"], t });
      t.eq(await own.clearWhenIdle("/photos/1.heic", WAIT), "cleared", "cleared");
      t.eq(await own.has("/photos/1.heic"), false, "gone here");
      await own.put("/photos/2.heic", PHOTO);
      await fetched(remote, "/photos/2.heic");
      t.eq(await own.has("/photos/1.heic"), false, "still gone after another photo");
      t.eq(await remote.has("/photos/1.heic"), true, "the other phone keeps it");
      await fetched(own, "/photos/1.heic");
      const back = await own.readBytes("/photos/1.heic");
      t.eq(back && Buffer.from(back).equals(photoAt("/photos/1.heic")), true, "the same bytes");
    },
  },
  {
    name: "C2 clearWhenIdle is busy and clears nothing while a stream of the file is open, then clears",
    async run(world, t) {
      const { store } = await world.node();
      const own = await store.openOwn("folder/x");
      await own.put("/a", PHOTO);
      await own.put("/b", PHOTO);
      for (const patient of [undefined, true] as const) {
        const read = await own.readRange("/a", { start: 0, end: Infinity, ...WAIT, patient });
        if (read.kind !== "open") throw new Error(read.kind);
        t.eq(await own.clearWhenIdle("/a", { timeoutMs: 100 }), "busy", "busy while read");
        t.eq(await own.has("/a"), true, "nothing cleared");
        t.eq(await own.clearWhenIdle("/b", { timeoutMs: 100 }), "cleared", "not held up by /a");
        read.stream.destroy();
      }
      t.eq(await own.clearWhenIdle("/a", WAIT), "cleared", "cleared once the streams closed");
      t.eq(await own.has("/a"), false, "gone");
    },
  },
  {
    name: "C3 clearWhenIdle of a file that is not here is cleared, and clears again what was fetched since",
    async run(world, t) {
      const { remote } = await shared(world, { paths: ["/photos/1.jpg"], t });
      t.eq(await remote.clearWhenIdle("/photos/none.jpg", WAIT), "cleared", "no such file");
      for (let round = 0; round < 2; round++) {
        t.eq(await remote.clearWhenIdle("/photos/1.jpg", WAIT), "cleared", "cleared");
        t.eq(await remote.clearWhenIdle("/photos/1.jpg", WAIT), "cleared", "cleared before");
        t.eq(await remote.has("/photos/1.jpg"), false, "gone");
        await fetched(remote, "/photos/1.jpg");
      }
    },
  },
  {
    name: "C4 clearWhenIdle works on a copy at a version, and waits for a read of the live drive",
    async run(world, t) {
      const { b, remote } = await shared(world, { paths: ["/photos/1.jpg"], t });
      const copy = await openedAt({ from: b.store, drive: remote, version: remote.version() });
      const read = await remote.readRange("/photos/1.jpg", { start: 0, end: Infinity, ...WAIT });
      if (read.kind !== "open") throw new Error(read.kind);
      t.eq(await copy.clearWhenIdle("/photos/1.jpg", { timeoutMs: 100 }), "busy", "live read");
      read.stream.destroy();
      t.eq(await copy.clearWhenIdle("/photos/1.jpg", WAIT), "cleared", "cleared");
      t.eq(await copy.has("/photos/1.jpg"), false, "gone from the copy");
      t.eq(await remote.has("/photos/1.jpg"), false, "gone from the live drive");
    },
  },
  {
    name: "C5 sentWithin is true only on the phone that sent the file, and only for that long",
    async run(world, t) {
      const { own, remote } = await shared(world, { paths: ["/sent"], t });
      await own.put("/kept", PHOTO);
      t.eq(await own.sentWithin("/sent", 10_000), true, "sent");
      t.eq(await own.sentWithin("/kept", 10_000), false, "nobody fetched it");
      t.eq(await own.sentWithin("/none", 10_000), false, "no such file");
      t.eq(await remote.sentWithin("/sent", 10_000), false, "received, not sent");
      await new Promise((resolve) => setTimeout(resolve, 60));
      t.eq(await own.sentWithin("/sent", 30), false, "longer ago");
    },
  },
  {
    name: "C6 heldByPeer says whether a connected phone has the whole file now",
    async run(world, t) {
      const { b, own, remote } = await shared(world, { paths: ["/a", "/b"], t });
      const held = async (path: string) => own.heldByPeer?.(path, { timeoutMs: 1_000 });
      t.eq(await held("/b"), "yes", "b has it");
      t.eq(await held("/none"), "unknown", "no entry");
      await remote.clearWhenIdle("/b", WAIT);
      await eventually(
        () => held("/b"),
        (answer) => answer === "no",
        "b cleared it",
      );
      t.eq(await held("/a"), "yes", "b still has the other");
      await b.disconnect();
      await eventually(
        () => held("/a"),
        (answer) => answer === "no",
        "nobody is connected",
      );
    },
  },
  {
    name: "C7 clearEveryVersion also clears the JPEGs made of the photo, and no other photo's",
    async run(world, t) {
      const paths = ["/photos/p1.heic", "/made/p1/1.jpg", "/made/p10/1.jpg"];
      const { b, remote } = await shared(world, { paths, t });
      const [err] = (await remote.clearEveryVersion?.(["p1"], WAIT)) ?? [new Error("not offered")];
      t.noErr([err], "clearEveryVersion");
      const copy = await openedAt({ from: b.store, drive: remote, version: remote.version() });
      const here = await Promise.all(paths.map((path) => copy.has(path)));
      t.eq(here, [false, false, true], "p1 is gone, p10 stays");
    },
  },
  {
    name: "C8 giveSpaceBack keeps what is here, and the store goes on taking files",
    async run(world, t) {
      const { store } = await world.node();
      const own = await store.openOwn("folder/x");
      await own.put("/a", PHOTO);
      await own.put("/b", PHOTO);
      await own.clearWhenIdle("/a", WAIT);
      t.eq(await store.giveSpaceBack(), "given", "given");
      await own.put("/c", PHOTO);
      const here = await Promise.all(["/a", "/b", "/c"].map((path) => own.has(path)));
      t.eq(here, [false, true, true], "only the cleared file is gone");
    },
  },
  {
    name: "C9 wholeHere tells a photo that is here from one that is not, on the adder's phone and another",
    async run(world, t) {
      const { b, own, remote } = await shared(world, { paths: ["/a", "/b"], t });
      await remote.fetchIndex(WAIT);
      const look = (drive: Drive, path: string) =>
        drive.wholeHere(path, { bytes: photoAt(path).byteLength });
      for (const drive of [own, remote]) {
        await drive.clearWhenIdle("/a", WAIT);
        t.eq(await look(drive, "/a"), "notHere", "cleared");
        t.eq(await look(drive, "/b"), "here", "whole");
        t.eq(await look(drive, "/none"), "notHere", "no such file");
        t.eq(await drive.wholeHere("/b", { bytes: 1 }), "unknown", "not the size it should have");
      }
      const copy = await openedAt({ from: b.store, drive: remote, version: remote.version() });
      t.eq(await look(copy, "/b"), "here", "in a copy at a version");
      t.eq(await look(copy, "/a"), "notHere", "cleared in a copy at a version");
    },
  },
];
