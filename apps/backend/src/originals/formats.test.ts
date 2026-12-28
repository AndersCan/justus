import { VirtualClock } from "@mantaq/core";
import type { OriginalFacts, OriginalState } from "@justus/core";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vite-plus/test";
import { jpeg } from "../../../../packages/core/src/photos/inspect/testing-photo.ts";
import { createFakeFiles, type FakeFiles } from "../../test/fakes/fake-files.ts";
import type { StreamedMedia } from "../lazy-media.ts";
import type { Drive } from "../ports/drive-store.ts";
import type { ConvertJob, HostConvert } from "./convert-port.ts";
import type { FormatAlbum } from "./format-album.ts";
import {
  CONVERTED,
  createPhones,
  listMade,
  putPhoto,
  settle,
  testDrive,
} from "./format-testing.ts";
import { createFormats, type Formats } from "./formats.ts";
import type { OriginalRef } from "./open-original.ts";

type Name = "ada" | "ben" | "dan";
type Standing = ReturnType<FormatAlbum["standingOf"]>;

interface Phone {
  formats: Formats;
  fs: FakeFiles;
  jobs: ConvertJob[];
  states: (OriginalState | undefined)[];
  own: Drive;
  photo: OriginalRef;
  open(options?: { isWanted(): boolean }): Promise<StreamedMedia | undefined>;
}

interface AlbumOptions {
  convert?: (job: ConvertJob, fs: FakeFiles) => ReturnType<HostConvert>;
  /** Files already on every phone when the app starts. */
  files?: Record<string, string>;
}

const NAMES: readonly Name[] = ["ada", "ben", "dan"];
const wanted = { isWanted: () => true };

function convertWell(job: ConvertJob, fs: FakeFiles): ReturnType<HostConvert> {
  fs.writeFileSync(job.out, CONVERTED);
  return Promise.resolve("made");
}

/** Ada added a photo and Ben has it too. Dan is a Viewer whose phone converts nothing. */
async function album(options: AlbumOptions = {}) {
  const { convert = convertWell, files = {} } = options;
  const clock = VirtualClock();
  /** `bytes`: the most that fits on Dan's phone. */
  const room = { isLeft: true, bytes: Infinity };
  const phones = createPhones();
  const stores = new Map(NAMES.map((name) => [name, phones.add()]));
  const keys = new Map<Name, string>();
  for (const [name, store] of stores) keys.set(name, (await store.openOwn("summer")).key);
  const adders: Name[] = ["ada", "ben"];
  const standings = new Map<string, Standing>(NAMES.map((name) => [name, "in"]));
  const takenOut = new Set<string>();
  const online = new Set<Name>(NAMES);
  const holders = new Set<Name>(["ada", "ben"]);
  const all = new Map<Name, Phone>();
  const adaStore = stores.get("ada");
  if (adaStore === undefined) throw new Error("no store");
  const added = await putPhoto(await adaStore.openOwn("summer"), { id: "beach" });
  // Its bytes are a JPEG, as nothing here can make a HEIC.
  const facts: OriginalFacts = { ...added.facts, format: "heic" };
  await added.drive.put(added.path, (await added.drive.readBytes(added.path)) ?? new Uint8Array(), {
    metadata: { original: facts },
  });

  async function start(name: Name): Promise<Phone> {
    const store = stores.get(name);
    if (store === undefined) throw new Error("no store");
    const drives = new Map<Name, Drive>();
    for (const [other, key] of keys) {
      const own = other === name ? await store.openOwn("summer") : undefined;
      const [, opened] = own ? [null, own] : await store.open(key, { timeoutMs: 100 });
      if (opened !== null) drives.set(other, testDrive(opened));
    }
    const ownDrive = drives.get(name);
    const adaDrive = drives.get("ada");
    if (ownDrive === undefined || adaDrive === undefined) throw new Error("no drive");
    if (holders.has(name)) await adaDrive.download(added.path, { timeoutMs: 100 });
    const fs = createFakeFiles();
    fs.mkdirSync("/data", { recursive: true });
    for (const [path, text] of Object.entries(files)) fs.writeFileSync(path, text);
    const jobs: ConvertJob[] = [];
    const states: Phone["states"] = [];
    const summer: FormatAlbum = {
      folderId: "summer",
      discoveryKey: "a".repeat(64),
      drives: [...drives.values()],
      ownDrive,
      mayAdd: adders.includes(name),
      standingOf: (identity) => standings.get(identity) ?? "out",
      adders: () =>
        adders
          .filter((other) => other !== name)
          .flatMap((identity) => {
            const drive = drives.get(identity);
            return drive ? [{ identity, drive, holds: () => holders.has(identity) }] : [];
          }),
      takenOut: () => Promise.resolve(takenOut),
    };
    const formats = createFormats({
      fs,
      clock,
      storageDir: "/data",
      cacheDir: "/cache",
      appVersion: "1.0.0",
      convert(job) {
        jobs.push(job);
        return name === "dan" ? Promise.resolve("cannot") : convert(job, fs);
      },
      hash: (text) => createHash("sha256").update(text).digest("hex"),
      newId: () => `${name}-${Math.random()}`,
      connections: () =>
        [...online]
          .filter((other) => other !== name && online.has(name))
          .map((identity) => ({ conn: NAMES.indexOf(identity), identity })),
      provenIdentity: (conn) => Promise.resolve(NAMES[conn]),
      albums: () => [summer],
      isSaved: () => true,
      isDownloadAll: () => false,
      hasRoom: (bytes) => room.isLeft && (name !== "dan" || bytes <= room.bytes),
      ownDriveOf: () => ownDrive,
      driveIn: ({ driveKey }) => [...drives.values()].find(({ key }) => key === driveKey),
      send(conn, message) {
        const to = all.get(NAMES[conn] ?? name);
        to?.formats.received({ conn: NAMES.indexOf(name), identity: name }, message);
        return to !== undefined;
      },
      onState: (_photo, state) => states.push(state),
    });
    formats.setShown(["jpeg", "png", "webp"]);
    formats.phonesChanged();
    const photo = { ...added, facts, drive: adaDrive };
    function openOriginal(): Promise<StreamedMedia> {
      throw new Error("the page cannot draw it");
    }
    const open: Phone["open"] = (asked = wanted) =>
      formats.open(photo, { ...asked, openOriginal }).catch(() => undefined);
    return { formats, fs, jobs, states, own: ownDrive, photo, open };
  }

  for (const name of NAMES) all.set(name, await start(name));
  await settle();
  function phone(name: Name): Phone {
    const found = all.get(name);
    if (found === undefined) throw new Error("no phone");
    return found;
  }
  function phonesChanged(): void {
    for (const { formats } of all.values()) formats.phonesChanged();
  }
  return { clock, room, phone, standings, takenOut, online, holders, phonesChanged };
}

/** Which paths of converted photos this phone has bytes of. */
async function madeHere(drive: Drive): Promise<string[]> {
  const entries = await listMade(drive);
  const isHere = await Promise.all(entries.map(({ path }) => drive.has(path)));
  return entries.filter((_, at) => isHere[at]).map(({ path }) => path);
}

async function bytesOf(media: StreamedMedia | undefined): Promise<Buffer> {
  const pieces: Uint8Array[] = [];
  if (media !== undefined) for await (const piece of await media.stream()) pieces.push(piece);
  return Buffer.concat(pieces);
}

describe("a phone that cannot show a photo", () => {
  it("gets a JPEG from a phone that has it, a Viewer's phone too", async () => {
    const { phone } = await album();
    const dan = phone("dan");
    const media = await dan.open();
    expect({
      mime: media?.mime,
      isJpeg: (await bytesOf(media)).equals(CONVERTED),
      states: dan.states,
    }).toEqual({
      mime: "image/jpeg",
      isJpeg: true,
      states: ["waitingForFormat", undefined],
    });
  });

  it("asks the phone of whoever added the photo first", async () => {
    const { phone } = await album();
    const asked: string[] = [];
    for (const name of ["ada", "ben"] as const) {
      phone(name).formats.received = () => void asked.push(name);
    }
    const dan = phone("dan");
    function openOriginal(): Promise<StreamedMedia> {
      return Promise.reject(new Error("the page cannot draw it"));
    }
    for (let index = 0; index < 8; index++) {
      const photo = { ...dan.photo, id: `photo-${index}` };
      void dan.formats.open(photo, { ...wanted, openOriginal }).catch(() => undefined);
      await settle();
    }
    expect(asked).toEqual(Array.from({ length: 8 }, () => "ada"));
  });

  it("converts its own copy itself first", async () => {
    const { phone } = await album();
    const ben = phone("ben");
    const media = await ben.open();
    expect([(await bytesOf(media)).equals(CONVERTED), phone("ada").jobs]).toEqual([true, []]);
    // The page never says that another phone is asked.
    expect(ben.states).toEqual([]);
  });

  it("is told that nobody can open it, and gets it from the next phone that connects", async () => {
    const { phone, online, clock, phonesChanged } = await album();
    online.delete("ada");
    online.delete("ben");
    phonesChanged();
    const dan = phone("dan");
    const opening = dan.open();
    await settle();
    expect(dan.formats.stateOf(dan.photo)).toBeUndefined();
    clock.advance(3_000);
    expect(dan.formats.stateOf(dan.photo)).toBe("nobodyCanOpen");
    online.add("ben");
    phonesChanged();
    expect((await bytesOf(await opening)).equals(CONVERTED)).toBe(true);
    expect(dan.states).toEqual(["nobodyCanOpen", "waitingForFormat", undefined]);
  });

  it.each(["cannot", "later"] as const)(
    "is told that nobody can open it when its own phone answers %s and no other is connected",
    async (answer) => {
      const { phone, online, clock, phonesChanged } = await album({
        convert: () => Promise.resolve(answer),
      });
      online.clear();
      phonesChanged();
      const ben = phone("ben");
      let isWanted = true;
      const opening = ben.open({ isWanted: () => isWanted });
      await settle();
      clock.advance(3_000);
      expect(ben.jobs).toHaveLength(1);
      expect(ben.formats.stateOf(ben.photo)).toBe("nobodyCanOpen");
      isWanted = false;
      clock.advance(1_000);
      expect(await opening).toBeUndefined();
    },
  );

  it("stops asking once nobody waits for the photo", async () => {
    const { phone, online, clock, phonesChanged } = await album();
    online.clear();
    phonesChanged();
    const dan = phone("dan");
    let isWanted = true;
    const opening = dan.open({ isWanted: () => isWanted });
    await settle();
    isWanted = false;
    clock.advance(1_000);
    expect([await opening, dan.formats.stateOf(dan.photo)]).toEqual([undefined, undefined]);
  });
});

describe("HDR", () => {
  it("is never lost on the way: a dull JPEG is not shown, and the next phone is not asked for one either", async () => {
    const dull = jpeg({ width: 64, height: 48 });
    const { phone, clock } = await album({
      convert(job, fs) {
        fs.writeFileSync(job.out, dull);
        return Promise.resolve("made");
      },
    });
    const dan = phone("dan");
    void dan.open();
    await settle();
    clock.advance(3_000);
    expect([dan.formats.stateOf(dan.photo), await madeHere(dan.photo.drive)]).toEqual([
      "nobodyCanOpen",
      [],
    ]);
  });
});

describe("who gets a JPEG", () => {
  it.each(["out", "in"] as const)("somebody who is %s of the album", async (standing) => {
    const { phone, standings } = await album();
    standings.set("dan", standing);
    void phone("dan").open();
    await settle();
    const jobs = [...phone("ada").jobs, ...phone("ben").jobs];
    expect(jobs).toHaveLength(standing === "in" ? 1 : 0);
  });

  it("waits for the album's lists after a start instead of saying no", async () => {
    const { phone, standings, clock } = await album();
    standings.set("dan", "unsaid");
    const opening = phone("dan").open();
    await settle();
    const before = [...phone("ada").jobs, ...phone("ben").jobs].length;
    standings.set("dan", "in");
    clock.advance(500);
    await opening;
    const after = [...phone("ada").jobs, ...phone("ben").jobs].length;
    expect([before, after]).toEqual([0, 1]);
  });

  it("nobody, from the phone of a Viewer", async () => {
    const { phone } = await album();
    const dan = phone("dan");
    const { photo } = dan;
    const ask = { kind: "formatAsk", ask: "1", album: "a".repeat(64), photo: photo.id } as const;
    const message = { ...ask, drive: photo.drive.discoveryKey, want: "jpeg-1" } as const;
    dan.formats.received({ conn: 1, identity: "ben" }, message);
    await settle();
    expect(dan.jobs).toEqual([]);
  });

  it("somebody just let in, whose no came from a phone that had not heard of it", async () => {
    const { clock, phone, standings } = await album();
    standings.set("dan", "out");
    const opening = phone("dan").open();
    await settle();
    standings.set("dan", "in");
    clock.advance(10 * 60_000);
    await settle();
    expect((await opening)?.size).toBe(CONVERTED.length);
  });

  it("gets nothing of a photo the Admin took out", async () => {
    const { phone, takenOut } = await album();
    const dan = phone("dan");
    takenOut.add(`${dan.photo.drive.key}:beach`);
    void dan.open();
    await settle();
    expect([...phone("ada").jobs, ...phone("ben").jobs]).toEqual([]);
  });
});

describe("deleting a photo", () => {
  it("deletes its JPEG on the phone that made it and the one that got it", async () => {
    const { phone, takenOut } = await album();
    const dan = phone("dan");
    await dan.open();
    await settle();
    const makers = [phone("ada"), phone("ben")];
    const made = await Promise.all(makers.map((maker) => madeHere(maker.own)));
    expect(made.flat()).toEqual(["/made/beach/1.jpg"]);
    takenOut.add(`${dan.photo.drive.key}:beach`);
    const everybody = [...makers, dan];
    await Promise.all(everybody.map(({ formats }) => formats.dropDeleted("summer")));
    expect({
      entries: (await Promise.all(makers.map(({ own }) => listMade(own)))).flat(),
      bytes: everybody.map(({ formats }) => formats.cacheBytes()),
    }).toEqual({ entries: [], bytes: [0, 0, 0] });
  });

  it("leaves the JPEGs of photos that are still there", async () => {
    const { phone } = await album();
    const ben = phone("ben");
    await ben.open();
    await ben.formats.dropDeleted("summer");
    expect(await madeHere(ben.own)).toEqual(["/made/beach/1.jpg"]);
  });
});

it("empties the cache, and makes the JPEG again when it is opened", async () => {
  const { phone, clock } = await album();
  const ben = phone("ben");
  await ben.open();
  const freed = await ben.formats.emptyCache();
  const left = ben.formats.cacheBytes();
  clock.advance(1_000);
  await ben.open();
  expect({ freed, left, jobs: ben.jobs.length }).toEqual({
    freed: CONVERTED.length,
    left: 0,
    jobs: 2,
  });
});

describe("Download all", () => {
  it("takes the JPEG, and leaves out a photo nobody can open now", async () => {
    const { phone, clock, room, online, phonesChanged } = await album();
    const dan = phone("dan");
    online.clear();
    phonesChanged();
    const none = dan.formats.keepJpegs("summer", { photos: [dan.photo], ...wanted });
    await settle();
    clock.advance(1_000);
    await none;
    const before = dan.formats.cacheBytes();
    for (const name of NAMES) online.add(name);
    phonesChanged();
    await settle();
    room.isLeft = false;
    const ends: unknown[] = [];
    const pass = { photos: [dan.photo], ...wanted, onEnd: (why?: string) => ends.push(why) };
    await dan.formats.keepJpegs("summer", pass);
    const withoutRoom = dan.formats.cacheBytes();
    room.isLeft = true;
    await dan.formats.keepJpegs("summer", pass);
    expect(ends).toEqual(["noSpace", undefined]);
    expect([before, withoutRoom, dan.formats.cacheBytes()]).toEqual([0, 0, CONVERTED.length]);
  });
});

it("Download all stops before a JPEG that is larger than its photo and does not fit; opening it still works", async () => {
  const { clock, phone, room } = await album();
  const dan = phone("dan");
  room.bytes = CONVERTED.length - 1;
  const small = { ...dan.photo, facts: { ...dan.photo.facts, bytes: 10 } };
  const ends: unknown[] = [];
  void dan.formats.keepJpegs("summer", {
    photos: [small],
    ...wanted,
    onEnd: (why) => ends.push(why),
  });
  for (let second = 0; second < 5; second++) {
    await settle();
    clock.advance(1_000);
  }
  await settle();
  const kept = dan.formats.cacheBytes();
  const opened = await dan.open();
  expect([ends, kept, opened?.size]).toEqual([["noSpace"], 0, CONVERTED.length]);
});

it("Download all waits once for phones that do not answer, not for every photo", async () => {
  const { clock, phone } = await album();
  phone("ada").formats.received = () => {};
  phone("ben").formats.received = () => {};
  const dan = phone("dan");
  const photos = Array.from({ length: 20 }, (_, index) => ({
    ...dan.photo,
    id: `photo-${index}`,
  }));
  const ends: unknown[] = [];
  const pass = { photos, ...wanted, onEnd: (why?: string) => ends.push(why) };
  void dan.formats.keepJpegs("summer", pass);
  while (ends.length === 0 && clock.now() < 6_000_000) {
    await settle();
    clock.advance(1_000);
  }
  // 150 seconds for each of the two, and a few for each photo.
  expect(clock.now()).toBeLessThan(400_000);
});

it("an update forgets which photos the app ended on", async () => {
  const note = { ends: [["summer/key/beach", 2]] };
  const file = "/data/convert-crash-0.9.0.json";
  const { phone } = await album({ files: { [file]: JSON.stringify(note) } });
  expect(phone("dan").fs.existsSync(file)).toBe(false);
});

it("Download all gets the JPEG later from a phone that is busy now", async () => {
  let isBusy = true;
  const { clock, phone } = await album({
    convert: (job, fs) => (isBusy ? Promise.resolve("later") : convertWell(job, fs)),
  });
  const dan = phone("dan");
  const pass = dan.formats.keepJpegs("summer", { photos: [dan.photo], ...wanted });
  for (let second = 0; second < 5; second++) {
    await settle();
    clock.advance(1_000);
  }
  await pass;
  const before = await madeHere(dan.own);
  isBusy = false;
  clock.advance(30_000);
  await settle();
  expect([before, dan.formats.cacheBytes()]).toEqual([[], CONVERTED.length]);
});

it("fetches the original when the page draws it, and waits for the page to tell only about HEIC", async () => {
  const { phone, clock } = await album();
  const { formats, photo } = phone("dan");
  const original: StreamedMedia = { size: 1, stream: () => Promise.reject(new Error("unread")) };
  const openOriginal = () => Promise.resolve(original);
  const jpegs = { ...photo, facts: { ...photo.facts, format: "jpeg" as const } };
  expect(await formats.open(jpegs, { ...wanted, openOriginal })).toBe(original);
  expect([formats.needsJpeg(jpegs.facts), formats.needsJpeg(photo.facts)]).toEqual([false, true]);
  formats.setShown(["jpeg", "heic"]);
  expect(await formats.open(photo, { ...wanted, openOriginal })).toBe(original);
  expect(clock.now()).toBe(0);
});
