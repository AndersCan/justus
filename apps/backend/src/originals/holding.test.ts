import { createHash } from "node:crypto";
import type { ClearProgress, HolderMark, OriginalFacts } from "@justus/core";
import { VirtualClock } from "@mantaq/core";
import { expect, test, vi } from "vite-plus/test";
import { createFakeFiles } from "../../test/fakes/fake-files.ts";
import type { Drive, WholeHere } from "../ports/drive-store.ts";
import type { Files } from "../ports/files.ts";
import { HOLD_ANSWER_MS } from "./clear-photos-machine.ts";
import { createClearedList } from "./cleared-list.ts";
import type { HoldAnswer, HoldAsk } from "./hold-messages.ts";
import {
  createHolding,
  type Holding,
  type HoldingAlbum,
  LEAVE_LOOK_MS,
  MAX_ASKS_AN_HOUR,
} from "./holding.ts";
import type { OriginalRef } from "./open-original.ts";
import { createSaidYes, YES_COUNTS_MS } from "./said-yes.ts";

const ALBUM = "a".repeat(64);
const TRIP = "trip";
const FACTS: OriginalFacts = { v: 1, format: "jpeg", bytes: 1000, hdr: "no" };

interface Copy {
  id: string;
  /** Whose drive the photo is on. */
  adder: string;
  bytes: "whole" | "part" | "none";
}

/** What a phone still has after the app was closed. */
interface Disk {
  files: Files;
  copies: Map<string, Copy>;
  notes: Set<string>;
}

interface Phone {
  name: string;
  disk: Disk;
  holding: Holding;
  clock: VirtualClock;
  isOn: boolean;
  progress: ClearProgress[];
  /** Photos that are not what their record says. */
  damaged: Set<string>;
  onEarlierDrive: Set<string>;
  marks: Map<string, HolderMark>;
  /** How often the store was asked to give its space back. */
  cleanups: number;
  /** Ends the one that runs; until then it goes on. */
  endCleanup(): void;
  isReadFailing: boolean;
  /** Paths the store was asked about. */
  looked: string[];
  /** Looking at them rejects. */
  damagedPaths: Set<string>;
  /** Nothing it says goes out. */
  isMute: boolean;
  /** Reads the notes of an album that was not listed yet; undefined when they are read. */
  readNotes?: (() => Promise<void>) | undefined;
  areMarksFailing: boolean;
  lacksPhotos: boolean;
}

function discoveryKeyOf(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/** Phones of one album in memory. Everything said between them arrives a moment later. */
function createTrip() {
  const phones: Phone[] = [];
  const outside = new Set<string>();

  function driveOf(phone: Phone, adder: string): Drive {
    const { copies } = phone.disk;
    function copyAt(path: string): Copy | undefined {
      return copies.get(`${adder}${path}`);
    }
    const drive = {
      key: `${adder}s-drive`,
      wholeHere(path: string): Promise<WholeHere> {
        phone.looked.push(path);
        if (phone.damagedPaths.has(path)) return Promise.reject(new Error("timed out"));
        if (phone.isReadFailing) return Promise.resolve("unknown");
        return Promise.resolve(copyAt(path)?.bytes === "whole" ? "here" : "notHere");
      },
      bytesHere: (path: string) => Promise.resolve(copyAt(path)?.bytes === "none" ? 0 : 1000),
      sentWithin: () => Promise.resolve(false),
      clearWhenIdle(path: string) {
        const copy = copyAt(path);
        if (copy) copy.bytes = "none";
        return Promise.resolve("cleared" as const);
      },
    };
    return drive as unknown as Drive;
  }

  function connOf(phone: Phone): number {
    return phones.indexOf(phone);
  }

  function start(name: string, disk: Disk): Phone {
    const drives = new Map<string, Drive>();
    function listOf(): OriginalRef[] {
      return [...disk.copies.values()].map(({ id, adder }) => {
        const drive = drives.get(adder) ?? driveOf(phone, adder);
        drives.set(adder, drive);
        return { folderId: TRIP, id, drive, path: `/photos/${id}.jpg`, facts: FACTS };
      });
    }
    const album: HoldingAlbum = {
      folderId: TRIP,
      album: ALBUM,
      selfKey: `${name}s-drive`,
      notes: () => (phone.readNotes ? undefined : disk.notes),
      readNotes: () => phone.readNotes?.() ?? Promise.resolve(),
      writeNote(id, { isCleared }) {
        if (!isCleared()) disk.notes.add(id);
        return Promise.resolve();
      },
      withdrawNote(id) {
        disk.notes.delete(id);
        return Promise.resolve();
      },
      stopServing: () => {},
      isOnEarlierDrive: ({ id }) => phone.onEarlierDrive.has(id),
      phones: () =>
        phones.flatMap((other) =>
          other !== phone && other.isOn && !outside.has(other.name)
            ? [{ conn: connOf(other), identity: other.name }]
            : [],
        ),
      provePhones: () => Promise.resolve(),
      marks: () =>
        phone.areMarksFailing
          ? Promise.reject(new Error("the list of people is not here"))
          : Promise.resolve(phone.marks),
      lacksPhotos: () => Promise.resolve(phone.lacksPhotos),
    };
    const clock = VirtualClock();
    let asks = 0;
    const phone: Phone = {
      name,
      disk,
      clock,
      isOn: true,
      progress: [],
      damaged: new Set(),
      onEarlierDrive: new Set(),
      marks: new Map(),
      cleanups: 0,
      endCleanup() {},
      isReadFailing: false,
      looked: [],
      damagedPaths: new Set(),
      isMute: false,
      areMarksFailing: false,
      lacksPhotos: false,
      holding: createHolding({
        cleared: createClearedList({ fs: disk.files, file: "/data/cleared.json" }),
        saidYes: createSaidYes({
          fs: disk.files,
          file: "/data/said-yes.json",
          clock,
          log: () => {},
        }),
        album: (folderId) => (folderId === TRIP ? album : undefined),
        albums: () => [album],
        listedIn: () => Promise.resolve(listOf()),
        isGood: ({ id }) => Promise.resolve(!phone.damaged.has(id)),
        discoveryKeyOf,
        newAskId: () => `${name}-${++asks}`,
        send(conn, message: HoldAsk | HoldAnswer) {
          const from = { conn: connOf(phone), identity: name };
          if (phone.isMute) return false;
          setTimeout(() => void phones[conn]?.holding.received(message, from), 0);
          return true;
        },
        giveSpaceBack() {
          phone.cleanups++;
          return new Promise((resolve) => {
            phone.endCleanup = () => resolve("given");
          });
        },
        onProgress: (now) => void phone.progress.push(now),
        onChanged: () => {},
        log: () => {},
        clock,
      }),
    };
    phone.holding.listed({ folderId: TRIP, photos: listOf() });
    return phone;
  }

  return {
    /** Everybody not in the album any more. */
    outside,
    join(name: string, copies: readonly Copy[] = []): Phone {
      const files = createFakeFiles();
      files.mkdirSync("/data", { recursive: true });
      const phone = start(name, {
        files,
        copies: new Map(copies.map((copy) => [`${copy.adder}/photos/${copy.id}.jpg`, copy])),
        notes: new Set(copies.flatMap(({ id, bytes }) => (bytes === "whole" ? [id] : []))),
      });
      phones.push(phone);
      return phone;
    },
    restart(phone: Phone): Phone {
      const again = start(phone.name, phone.disk);
      phones[phones.indexOf(phone)] = again;
      return again;
    },
  };
}

function whole(id: string, adder = "ada"): Copy {
  return { id, adder, bytes: "whole" };
}

function bytesOn(phone: Phone, id: string): Copy["bytes"] | undefined {
  return [...phone.disk.copies.values()].find((copy) => copy.id === id)?.bytes;
}

function refOn(id: string, adder = "ada") {
  return { folderId: TRIP, driveKey: `${adder}s-drive`, id };
}

function moment(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

function clearOn(phone: Phone, ids?: string[]) {
  return phone.holding.clear({ folderId: TRIP, ...(ids ? { ids } : {}) });
}

/** For a clear that takes photos off: `giveSpaceBack`, its last step, goes on. */
async function clearedOn(phone: Phone, ids?: string[]): Promise<void> {
  void clearOn(phone, ids);
  await vi.waitFor(() => expect(phone.cleanups).toBe(1));
}

test("the adder's photo goes once another phone says it has it, and can be fetched again when opened", async () => {
  const trip = createTrip();
  const ada = trip.join("ada", [whole("beach"), whole("cabin")]);
  trip.join("ben", [whole("beach"), { id: "cabin", adder: "ada", bytes: "none" }]);

  await clearedOn(ada);

  expect([bytesOn(ada, "beach"), bytesOn(ada, "cabin")]).toEqual(["none", "whole"]);
  expect([...ada.disk.notes]).toEqual(["cabin"]);
  expect(ada.progress).toEqual([
    { folderId: TRIP, done: 0, total: 2 },
    { folderId: TRIP, done: 2, total: 2 },
  ]);
  expect(ada.holding.isCleared(refOn("beach"))).toBe(true);
  expect(ada.holding.isNoteRefused({ folderId: TRIP, id: "beach" })).toBe(true);
  expect(ada.holding.takeOffList(refOn("beach"))).toBe(true);
  expect(ada.holding.isCleared(refOn("beach"))).toBe(false);
});

test("everything stays when nobody else is there, or when nobody answers in time", async () => {
  const trip = createTrip();
  const ada = trip.join("ada", [whole("beach")]);
  const kept = { cleared: 0, freedBytes: 0, kept: [{ why: "nobodyConfirmed", count: 1 }] };
  expect(await clearOn(ada)).toEqual(kept);

  const ben = trip.join("ben", [whole("beach")]);
  ben.holding.received = () => Promise.resolve();
  const clearing = clearOn(ada);
  await vi.waitFor(() => expect(ada.clock.hasPending()).toBe(true));
  expect(ada.holding.clearing()).toEqual({ folderId: TRIP, done: 0, total: 1 });
  ada.clock.advance(HOLD_ANSWER_MS);

  expect(await clearing).toEqual(kept);
  expect(bytesOn(ada, "beach")).toBe("whole");
  expect([...ada.disk.notes]).toEqual(["beach"]);
  expect(ada.holding.isCleared(refOn("beach"))).toBe(false);
  expect(ada.holding.clearing()).toBeUndefined();
});

test("a phone that the ask could not be sent to is not waited for", async () => {
  const trip = createTrip();
  const ada = trip.join("ada", [whole("beach")]);
  trip.join("ben", [whole("beach")]);
  ada.isMute = true;
  const kept = [{ why: "nobodyConfirmed", count: 1 }];
  expect(await clearOn(ada)).toEqual({ cleared: 0, freedBytes: 0, kept });
  expect(ada.clock.now()).toBe(0);
});

test("two phones that clear the same photo at once do not both lose it", async () => {
  const trip = createTrip();
  const ada = trip.join("ada", [whole("beach")]);
  const ben = trip.join("ben", [whole("beach")]);

  await Promise.all([clearOn(ada), clearOn(ben)]);

  expect([bytesOn(ada, "beach"), bytesOn(ben, "beach")]).toEqual(["whole", "whole"]);
});

test("somebody who is out of the album gets no answer, and theirs does not count", async () => {
  const trip = createTrip();
  const ada = trip.join("ada", [whole("beach")]);
  const ben = trip.join("ben", [whole("beach")]);
  trip.outside.add("ben");
  const heard: unknown[] = [];
  const { received } = ben.holding;
  ben.holding.received = (message, from) => {
    heard.push(message);
    return received(message, from);
  };

  await clearOn(ada);
  expect(bytesOn(ada, "beach")).toBe("whole");
  expect(heard).toEqual([]);

  const photos = [{ drive: discoveryKeyOf("adas-drive"), id: "beach" }];
  const ask: HoldAsk = { kind: "holdAsk", album: ALBUM, ask: "1", photos };
  ada.looked = [];
  await ada.holding.received(ask, { conn: 1, identity: "ben" });
  await moment();
  expect(heard).toEqual([]);
  expect(ada.looked).toEqual([]);
});

test("only photos this phone holds are named, and one that cannot be looked at is not", async () => {
  const trip = createTrip();
  const ada = trip.join("ada");
  const part: Copy = { id: "dune", adder: "ada", bytes: "part" };
  const ben = trip.join("ben", [whole("beach"), whole("cabin"), part]);
  ben.damagedPaths.add("/photos/beach.jpg");
  const heard: unknown[] = [];
  ada.holding.received = (message) => {
    heard.push(message);
    return Promise.resolve();
  };
  const drive = discoveryKeyOf("adas-drive");
  const photos = ["beach", "cabin", "dune", "fjord"].map((id) => ({ drive, id }));
  const ask: HoldAsk = { kind: "holdAsk", album: ALBUM, ask: "1", photos };
  await ben.holding.received(ask, { conn: 0, identity: "ada" });
  await moment();
  expect(heard).toEqual([
    { kind: "holdAnswer", album: ALBUM, ask: "1", photos: [{ drive, id: "cabin" }] },
  ]);
});

test("a phone that leaves counts what it said yes to a while ago, and confirms nothing from then on", async () => {
  const trip = createTrip();
  const ada = trip.join("ada", [whole("beach"), whole("cabin"), whole("dune", "ben")]);
  const ben = trip.join("ben", [whole("beach"), whole("cabin"), whole("dune", "ben")]);
  const asked = ada.holding.clear({ folderId: TRIP, ids: ["beach", "dune"] });
  await vi.waitFor(() => expect(ada.cleanups).toBe(1));
  ada.endCleanup();
  await asked;

  // Ben's own photo goes with him.
  expect(await ben.holding.startLeaving(TRIP)).toBe(1);
  await clearOn(ada, ["cabin"]);
  expect(bytesOn(ada, "cabin")).toBe("whole");

  ben.holding.endLeaving(TRIP);
  ben.clock.advance(YES_COUNTS_MS);
  expect(await ben.holding.startLeaving(TRIP)).toBe(0);
  ben.marks.set("cabin", "onlyHere");
  expect(await ben.holding.startLeaving(TRIP)).toBe(1);
  // Whoever has it was not seen for 30 days.
  ben.marks.set("beach", "notSeenLately");
  expect(await ben.holding.startLeaving(TRIP)).toBe(2);
});

test("a phone that leaves gives no yes any more, also to an ask it is looking at", async () => {
  const trip = createTrip();
  const ada = trip.join("ada", [whole("beach")]);
  const ben = trip.join("ben", [whole("beach")]);
  const photos = [{ drive: discoveryKeyOf("adas-drive"), id: "beach" }];
  const ask: HoldAsk = { kind: "holdAsk", album: ALBUM, ask: "1", photos };
  const answer = ben.holding.received(ask, { conn: 0, identity: "ada" });
  const lastCopies = await ben.holding.startLeaving(TRIP);
  await answer;
  // The ask got a no, so the photo does not count.
  expect(lastCopies).toBe(0);
  await clearOn(ada);
  expect(bytesOn(ada, "beach")).toBe("whole");
});

test("a yes counts after the app was killed right after it, for 10 minutes", async () => {
  const trip = createTrip();
  const ada = trip.join("ada", [whole("beach")]);
  const ben = trip.join("ben", [whole("beach")]);
  await clearedOn(ada);
  expect(bytesOn(ada, "beach")).toBe("none");

  // Ben's phone still thinks that Ada has it.
  ben.marks.set("beach", "elsewhere");
  const again = trip.restart(ben);
  again.marks.set("beach", "elsewhere");
  expect(await again.holding.startLeaving(TRIP)).toBe(1);
  again.clock.advance(YES_COUNTS_MS);
  expect(await again.holding.startLeaving(TRIP)).toBe(0);
});

test("a phone that cannot save its yes says no", async () => {
  const trip = createTrip();
  const ada = trip.join("ada", [whole("beach")]);
  const ben = trip.join("ben", [whole("beach")]);
  const savedWhenSent: boolean[] = [];
  const { received } = ada.holding;
  ada.holding.received = (message, from) => {
    savedWhenSent.push(ben.disk.files.existsSync("/data/said-yes.json"));
    return received(message, from);
  };
  const { renameSync } = ben.disk.files;
  ben.disk.files.renameSync = () => {
    throw new Error("no space left");
  };
  await clearOn(ada);
  expect(bytesOn(ada, "beach")).toBe("whole");

  ben.disk.files.renameSync = renameSync;
  await clearedOn(ada);
  expect(bytesOn(ada, "beach")).toBe("none");
  expect(savedWhenSent).toEqual([false, true]);
});

test("a person who asks without end gets a no after 600 asks, for an hour, and others still get a yes", async () => {
  const trip = createTrip();
  const ada = trip.join("ada", [whole("beach")]);
  const ben = trip.join("ben", [whole("beach")]);
  const eva = trip.join("eva", [whole("beach")]);
  const photos = [{ drive: discoveryKeyOf("adas-drive"), id: "beach" }];
  const answers: string[][] = [];
  ada.holding.received = (message) => {
    answers.push(message.photos.map(({ id }) => id));
    return Promise.resolve();
  };
  for (let n = 0; n <= MAX_ASKS_AN_HOUR; n++) {
    const ask: HoldAsk = { kind: "holdAsk", album: ALBUM, ask: String(n), photos };
    await ben.holding.received(ask, { conn: 0, identity: "ada" });
  }
  await vi.waitFor(() => expect(answers).toHaveLength(MAX_ASKS_AN_HOUR + 1));
  expect(answers.slice(-2)).toEqual([["beach"], []]);

  await clearedOn(eva);
  expect(bytesOn(eva, "beach")).toBe("none");
  ben.clock.advance(3_600_000);
  const ask: HoldAsk = { kind: "holdAsk", album: ALBUM, ask: "later", photos };
  await ben.holding.received(ask, { conn: 0, identity: "ada" });
  await vi.waitFor(() => expect(answers.at(-1)).toEqual(["beach"]));
});

test("a phone that leaves reads its notes first, also when the album was never listed", async () => {
  const trip = createTrip();
  const ben = trip.join("ben", [whole("beach")]);
  ben.marks.set("beach", "onlyHere");
  ben.readNotes = () => {
    ben.readNotes = undefined;
    return Promise.resolve();
  };
  expect(await ben.holding.startLeaving(TRIP)).toBe(1);
});

test.each<[string, Partial<Phone>]>([
  ["its notes cannot be read", { readNotes: () => Promise.resolve() }],
  ["reading its notes fails", { readNotes: () => Promise.reject(new Error("closed")) }],
  ["it cannot tell who has what", { areMarksFailing: true }],
  ["a drive with photos cannot be read", { lacksPhotos: true }],
])("a phone that leaves does not say there are no last copies when %s", async (_why, broken) => {
  const trip = createTrip();
  const ben = Object.assign(trip.join("ben", [whole("beach")]), broken);
  expect(await ben.holding.startLeaving(TRIP)).toBe("unknown");
});

test("a phone that leaves waits 10 seconds at most for its notes", async () => {
  const trip = createTrip();
  const ben = trip.join("ben", [whole("beach")]);
  ben.readNotes = () => new Promise(() => {});
  const lastCopies = ben.holding.startLeaving(TRIP);
  ben.clock.advance(LEAVE_LOOK_MS);
  expect(await lastCopies).toBe("unknown");
});

test("a copy on a drive that was replaced, or one of two photos with one id, is not confirmed and not cleared", async () => {
  const trip = createTrip();
  const ada = trip.join("ada", [whole("beach"), whole("cabin")]);
  const ben = trip.join("ben", [whole("beach"), whole("cabin"), whole("cabin", "cy")]);
  ben.onEarlierDrive.add("beach");
  await clearOn(ada);
  expect([bytesOn(ada, "beach"), bytesOn(ada, "cabin")]).toEqual(["whole", "whole"]);

  ben.onEarlierDrive.clear();
  ada.onEarlierDrive.add("beach");
  await clearOn(ada);
  expect(bytesOn(ada, "beach")).toBe("whole");
});

test("a phone that never hears of the new drive of somebody who came back confirms none of its photos", async () => {
  const trip = createTrip();
  const ada = trip.join("ada", [whole("beach", "ada-again")]);
  const cleo = trip.join("cleo", [whole("beach", "ada-again")]);
  cleo.isOn = false;
  let ben = trip.join("ben", [whole("beach")]);
  await clearOn(ada);
  ben = trip.restart(ben);
  await clearOn(ada);
  ada.isOn = false;
  cleo.isOn = true;
  await clearOn(cleo);
  expect([bytesOn(ada, "beach"), bytesOn(cleo, "beach")]).toEqual(["whole", "whole"]);
  // It said yes to nothing, so nothing counts as only here.
  expect(await ben.holding.startLeaving(TRIP)).toBe(0);
});

test("a photo whose id another member copied is not cleared, and is not lost", async () => {
  const trip = createTrip();
  const ada = trip.join("ada", [whole("beach"), { id: "beach", adder: "mallory", bytes: "none" }]);
  trip.join("ben", [whole("beach")]);
  expect(await clearOn(ada)).toEqual({
    cleared: 0,
    freedBytes: 0,
    kept: [{ why: "nobodyConfirmed", count: 2 }],
  });
  expect(bytesOn(ada, "beach")).toBe("whole");
});

test("without named photos, those only this phone has are left alone; a named one is asked for", async () => {
  const trip = createTrip();
  const ada = trip.join("ada", [whole("beach")]);
  trip.join("ben", [whole("beach")]);
  ada.marks.set("beach", "onlyHere");

  expect(await clearOn(ada)).toEqual({ cleared: 0, freedBytes: 0, kept: [] });
  await clearedOn(ada, ["beach"]);
  expect(bytesOn(ada, "beach")).toBe("none");
});

test("the notes follow the bytes at the start, and a photo that is not what it says gets none", async () => {
  const trip = createTrip();
  const before = trip.join("ada", [whole("beach"), whole("cabin", "ben"), whole("dune", "ben")]);
  before.disk.notes.clear();
  before.disk.notes.add("fjord");
  before.disk.copies.set("ada/photos/fjord.jpg", { id: "fjord", adder: "ada", bytes: "part" });
  const ada = trip.restart(before);
  ada.damaged.add("dune");
  ada.isReadFailing = true;
  await ada.holding.checkNotes(TRIP);
  expect([...ada.disk.notes]).toEqual(["fjord"]);

  ada.isReadFailing = false;
  await ada.holding.checkNotes(TRIP);
  expect([...ada.disk.notes]).toEqual(["beach", "cabin"]);
});

test("a phone that cannot tell whether a photo is here says no, takes no note back, and looks again later", async () => {
  const trip = createTrip();
  const ada = trip.join("ada", [whole("beach")]);
  const ben = trip.join("ben", [whole("beach")]);
  ben.isReadFailing = true;
  await clearOn(ada);
  expect(bytesOn(ada, "beach")).toBe("whole");

  createClearedList({ fs: ben.disk.files, file: "/data/cleared.json" }).add([refOn("beach")]);
  const again = trip.restart(ben);
  again.isReadFailing = true;
  await again.holding.checkNotes(TRIP);
  expect([...again.disk.notes]).toEqual(["beach"]);
  expect(again.holding.isCleared(refOn("beach"))).toBe(true);
  again.isReadFailing = false;
  await again.holding.checkNotes(TRIP);
  expect([...again.disk.notes]).toEqual(["beach"]);
  expect(again.holding.isCleared(refOn("beach"))).toBe(false);
});

test("after a restart a photo that is whole is kept, the rest of another goes, and nothing waits for the space", async () => {
  const trip = createTrip();
  const before = trip.join("ada", [whole("beach"), whole("cabin")]);
  createClearedList({ fs: before.disk.files, file: "/data/cleared.json" }).add([
    refOn("beach"),
    refOn("cabin"),
  ]);
  before.disk.notes.clear();
  before.disk.copies.set("ada/photos/cabin.jpg", { id: "cabin", adder: "ada", bytes: "part" });

  const ada = trip.restart(before);
  ada.holding.start();
  await ada.holding.checkNotes(TRIP);

  expect([bytesOn(ada, "beach"), bytesOn(ada, "cabin")]).toEqual(["whole", "none"]);
  expect([...ada.disk.notes]).toEqual(["beach"]);
  expect(ada.holding.isCleared(refOn("beach"))).toBe(false);
  expect(ada.holding.isCleared(refOn("cabin"))).toBe(true);
  expect(ada.cleanups).toBe(1);

  const again = trip.restart(ada);
  again.holding.start();
  await again.holding.checkNotes(TRIP);
  expect(again.cleanups).toBe(1);

  // Asked for at the start and again for this album, so it runs twice, and then no space is owed.
  again.endCleanup();
  await vi.waitFor(() => expect(again.cleanups).toBe(2));
  again.endCleanup();
  await vi.waitFor(() => {
    const saved = String(again.disk.files.readFileSync("/data/cleared.json", "utf8"));
    expect(JSON.parse(saved)).toMatchObject({ isCleanupOwed: false });
  });
});

test("the space of files that no photo needs is said to be back only once the store gave it back", async () => {
  const ada = createTrip().join("ada");
  let told: unknown;
  const emptying = ada.holding
    .emptyAndGiveBack({ empty: () => Promise.resolve(300) })
    .then((result) => {
      told = result;
    });
  await vi.waitFor(() => expect(ada.cleanups).toBe(1));
  expect(told).toBeUndefined();
  ada.endCleanup();
  await emptying;
  expect(told).toEqual({ freedBytes: 300 });

  const nothing = await ada.holding.emptyAndGiveBack({ empty: () => Promise.resolve(0) });
  expect([nothing, ada.cleanups]).toEqual([{ freedBytes: 0 }, 1]);
});
