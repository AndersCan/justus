import type { ClearProgress, ClearResult } from "@justus/core";
import { VirtualClock } from "@mantaq/core";
import { describe, expect, test, vi } from "vite-plus/test";
import { createFakeFiles } from "../../test/fakes/fake-files.ts";
import type { WholeHere } from "../ports/drive-store.ts";
import type { Files } from "../ports/files.ts";
import { heldPath, markHeld } from "../photos/holders.ts";
import {
  clearPhotos,
  type CopiesPort,
  emptyAndGiveBack,
  finishClears,
  HOLD_ANSWER_MS,
} from "./clear-photos.ts";
import { type ClearedRef, type ClearingList, createClearedList } from "./cleared-list.ts";
import { type HoldAnswer, type HoldAsk, parseHoldMessage } from "./hold-messages.ts";

const ALBUM = "a".repeat(64);
const DRIVE = "d".repeat(64);
const FILE = "/data/cleared.json";
const SIZE = 1000;

function refOf(id: string): ClearedRef {
  return { folderId: "trip", driveKey: "adas-drive", id };
}

/** What stays when the app is killed. */
interface Disk {
  files: Files;
  /** Every content `cleared.json` had, oldest first. */
  saved: string[];
  bytes: Map<string, "whole" | "part">;
  notes: Set<string>;
}

/** One run of the app on a phone. */
interface Life {
  isDead: boolean;
  clock: VirtualClock;
  list: ClearingList;
  listeners: Set<(answer: HoldAnswer, conn: number) => void>;
}

interface Phone {
  name: string;
  disk: Disk;
  life: Life;
}

interface Task {
  life: Life;
  /** Does the work on the disk. */
  run(): void;
}

interface Message {
  to: Phone;
  conn: number;
  text: string;
}

/** Where the world lets something go wrong. The default lets nothing. */
interface Trouble {
  /** The app is killed during this write of the cleared list, before or after the file is replaced. */
  killsWrite(): "before" | "after" | undefined;
  failsWrite(): boolean;
  failsDrive(): boolean;
  isBusy(): boolean;
  wasSent(): boolean;
  givesSpaceBack(): Promise<"given" | "owed">;
  /** The newest part of the drive's index is on its way: what is asked about a photo now cannot be told. */
  isIndexLate(): boolean;
}

const NO_TROUBLE: Trouble = {
  killsWrite: () => undefined,
  failsWrite: () => false,
  failsDrive: () => false,
  isBusy: () => false,
  wasSent: () => false,
  givesSpaceBack: () => Promise.resolve("given"),
  isIndexLate: () => false,
};

/** Phones of one album in memory. Nothing on a drive or between phones happens until `tasks` and `messages` are worked off. */
function createWorld(names: readonly string[], trouble: Trouble = NO_TROUBLE) {
  const tasks: Task[] = [];
  const messages: Message[] = [];
  const log: string[] = [];
  /** Connection numbers by the two names. */
  const links = new Map<string, number>();
  let made = 0;

  function nextNumber(): number {
    made++;
    return made;
  }

  function linkOf(left: Phone, right: Phone): string {
    return [left.name, right.name].sort((a, b) => a.localeCompare(b)).join("-");
  }

  function peersOf(phone: Phone): { peer: Phone; conn: number }[] {
    return phones.flatMap((peer) => {
      const conn = links.get(linkOf(phone, peer));
      const isOn = peer !== phone && conn !== undefined && !peer.life.isDead;
      return isOn ? [{ peer, conn }] : [];
    });
  }

  function later<Result>(life: Life, run: () => Result): Promise<Result> {
    return new Promise((resolve, reject) => {
      if (life.isDead) return;
      tasks.push({
        life,
        run() {
          try {
            if (trouble.failsDrive()) throw new Error("drive failed");
            resolve(run());
          } catch (thrown: unknown) {
            reject(thrown);
          }
        },
      });
    });
  }

  function filesOf(disk: Disk, isDead: () => boolean, kill: () => void): Files {
    function refuse(): never {
      throw new Error("write failed");
    }
    return {
      ...disk.files,
      renameSync(from, to) {
        if (isDead() || trouble.failsWrite()) refuse();
        const killed = trouble.killsWrite();
        if (killed !== "before") {
          disk.files.renameSync(from, to);
          disk.saved.push(String(disk.files.readFileSync(to, "utf8")));
        }
        if (killed !== undefined) {
          kill();
          refuse();
        }
      },
    };
  }

  function start(disk: Disk): Life {
    const state = { isDead: false };
    const life: Life = Object.assign(state, {
      clock: VirtualClock(),
      listeners: new Set<(answer: HoldAnswer, conn: number) => void>(),
      list: createClearedList({
        fs: filesOf(
          disk,
          () => state.isDead,
          () => {
            state.isDead = true;
          },
        ),
        file: FILE,
      }),
    });
    return life;
  }

  function driveOf(phone: Phone, life: Life) {
    const { bytes, notes } = phone.disk;
    const idIn = (path: string) => path.slice(path.lastIndexOf("/") + 1);
    function refuseLate(): void {
      if (trouble.isIndexLate()) throw new Error("the entry is not here");
    }
    return {
      wholeHere: (path: string) =>
        later(life, (): WholeHere => {
          if (trouble.isIndexLate()) return "unknown";
          return bytes.get(idIn(path)) === "whole" ? "here" : "notHere";
        }).catch((): WholeHere => "unknown"),
      bytesHere: (path: string) =>
        later(life, () => (bytes.has(idIn(path)) && !trouble.isIndexLate() ? SIZE : 0)),
      sentWithin: () =>
        later(life, () => {
          refuseLate();
          return trouble.wasSent();
        }),
      async clearWhenIdle(path: string) {
        const end = await later(life, () => {
          refuseLate();
          if (trouble.isBusy()) return "busy" as const;
          if (bytes.has(idIn(path))) bytes.set(idIn(path), "part");
          return "cleared" as const;
        });
        if (end === "cleared") await later(life, () => bytes.delete(idIn(path)));
        return end;
      },
      async put(path: string) {
        await later(life, () => notes.add(idIn(path)));
      },
      async del(path: string) {
        await later(life, () => notes.delete(idIn(path)));
      },
    };
  }

  function portOf(phone: Phone): CopiesPort {
    const { life } = phone;
    const drive = driveOf(phone, life);
    return {
      cleared: life.list,
      fileOf: (ref) => ({ drive, path: `/photos/${ref.id}`, bytes: SIZE }),
      async withdrawNote(ref) {
        await drive.del(String(heldPath(ref.id)));
        log.push(`${phone.name} withdrew ${ref.id}`);
      },
      putNoteBack: (ref) => drive.put(String(heldPath(ref.id))),
      stopUsing: () => {},
      giveSpaceBack: () => {
        log.push(`${phone.name} gave space back`);
        return trouble.givesSpaceBack();
      },
    };
  }

  /** As the app does when a photo is whole. */
  async function noteHeld(phone: Phone, id: string): Promise<void> {
    const { life } = phone;
    await markHeld(driveOf(phone, life), id, { isCleared: () => life.list.has(refOf(id)) });
  }

  function send(from: Phone, conn: number, message: HoldAsk | HoldAnswer): void {
    const to = peersOf(from).find((peer) => peer.conn === conn)?.peer;
    if (to === undefined || from.life.isDead) return;
    const ids = message.photos.map(({ id }) => id);
    const named = ids.join("+");
    log.push(`${from.name} sent ${message.kind} ${named}`);
    messages.push({ to, conn, text: JSON.stringify(message) });
  }

  /** Hands a message over, if the connection it was sent on still stands. */
  async function deliver({ to, conn, text }: Message): Promise<void> {
    if (!peersOf(to).some((peer) => peer.conn === conn) || to.life.isDead) return;
    const message = parseHoldMessage(JSON.parse(text));
    if (message?.kind === "holdAnswer") {
      for (const listener of to.life.listeners) listener(message, conn);
    }
    if (message?.kind !== "holdAsk") return;
    const { life, disk } = to;
    const drive = driveOf(to, life);
    const held: HoldAsk["photos"] = [];
    for (const photo of message.photos) {
      const { id } = photo;
      const whole = await drive.wholeHere(`/photos/${id}`);
      const isHeld = whole === "here" && disk.notes.has(id) && !life.list.has(refOf(id));
      if (isHeld) held.push(photo);
    }
    send(to, conn, { ...message, kind: "holdAnswer", photos: held });
  }

  interface ClearOptions {
    progress?: ClearProgress[];
    fileOf?: CopiesPort["fileOf"];
    failsAsk?: boolean;
  }

  function clear(phone: Phone, ids: readonly string[], options: ClearOptions = {}) {
    const { life } = phone;
    return clearPhotos(ids.map(refOf), {
      ...portOf(phone),
      ...(options.fileOf ? { fileOf: options.fileOf } : {}),
      clock: life.clock,
      album: ALBUM,
      discoveryKeyOf: () => DRIVE,
      newAskId: () => String(nextNumber()),
      phones: () => peersOf(phone).map(({ peer, conn }) => ({ conn, identity: peer.name })),
      send(conn, ask) {
        if (options.failsAsk) throw new Error("the connection broke");
        send(phone, conn, ask);
        return true;
      },
      onAnswer(listener) {
        life.listeners.add(listener);
        return () => life.listeners.delete(listener);
      },
      onProgress: (step) => options.progress?.push(step),
    });
  }

  /** Starts the app again, as it does: owed clears first, then the notes are checked against the bytes. */
  async function restart(phone: Phone): Promise<void> {
    phone.life.isDead = true;
    phone.life = start(phone.disk);
    const port = portOf(phone);
    await finishClears(port.cleared.owed(), port);
    const { bytes } = phone.disk;
    const whole = [...bytes].flatMap(([id, state]) => (state === "whole" ? [id] : []));
    for (const id of whole) await noteHeld(phone, id).catch(() => {});
  }

  function connect(left: Phone, right: Phone): void {
    links.set(linkOf(left, right), nextNumber());
  }

  function disconnect(left: Phone, right: Phone): void {
    links.delete(linkOf(left, right));
  }

  const phones: Phone[] = names.map((name) => {
    const disk: Disk = {
      files: createFakeFiles(),
      saved: [],
      bytes: new Map(),
      notes: new Set(),
    };
    return { name, disk, life: start(disk) };
  });
  for (const left of phones) {
    for (const right of phones) if (left.name < right.name) connect(left, right);
  }

  /** Works everything off in order, and then lets the clocks run until nobody waits any more. */
  async function settle(options: { deliver?: boolean } = {}): Promise<void> {
    await tick();
    while (tasks.length > 0 || messages.length > 0) {
      tasks.shift()?.run();
      const message = options.deliver === false ? undefined : messages.shift();
      if (message !== undefined) void deliver(message);
      await tick();
      if (options.deliver === false && tasks.length === 0) return;
    }
  }

  return {
    phones,
    tasks,
    messages,
    log,
    clear,
    connect,
    deliver,
    disconnect,
    noteHeld,
    peersOf,
    portOf,
    restart,
    settle,
    start,
  };
}

type World = ReturnType<typeof createWorld>;

function tick(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

function give(phone: Phone, ...ids: string[]): void {
  for (const id of ids) {
    phone.disk.bytes.set(id, "whole");
    phone.disk.notes.add(id);
  }
}

function album<const Name extends string>(...names: Name[]) {
  const world = createWorld(names);
  const [ada, ben, eva] = world.phones;
  return { ...world, ada, ben, eva };
}

const KEPT_ONE: ClearResult = {
  cleared: 0,
  freedBytes: 0,
  kept: [{ why: "nobodyConfirmed", count: 1 }],
};

describe("clearing originals", () => {
  test("a photo another phone keeps goes, and the space is given back once", async () => {
    const { ada, ben, clear, settle, log } = album("ada", "ben");
    give(ada, "beach", "cabin");
    give(ben, "beach", "cabin");
    const progress: ClearProgress[] = [];
    const result = clear(ada, ["beach", "cabin"], { progress });
    await settle();
    expect(await result).toEqual({ cleared: 2, freedBytes: 2 * SIZE, kept: [] });
    expect(progress).toEqual([{ folderId: "trip", done: 2, total: 2 }]);
    expect({ bytes: ada.disk.bytes.size, notes: ada.disk.notes.size }).toEqual({
      bytes: 0,
      notes: 0,
    });
    expect(ada.life.list.has(refOf("beach"))).toBe(true);
    expect(ada.life.list.isCleanupOwed()).toBe(false);
    expect(log.filter((line) => line === "ada gave space back")).toHaveLength(1);
  });

  test("space that does not come back yet is not told as free again, and stays owed", async () => {
    const ends = [() => Promise.resolve("owed" as const), () => Promise.reject(new Error("full"))];
    for (const givesSpaceBack of ends) {
      const world = createWorld(["ada", "ben"], { ...NO_TROUBLE, givesSpaceBack });
      const [ada, ben] = world.phones;
      give(ada, "beach");
      give(ben, "beach");
      const result = world.clear(ada, ["beach"]);
      await world.settle();
      expect(await result).toEqual({ cleared: 1, freedBytes: 0, kept: [] });
      expect(ada.life.list.isCleanupOwed()).toBe(true);
    }
  });

  test("the space of emptied files that does not come back yet is owed, not free again", async () => {
    const cleared = createClearedList({ fs: createFakeFiles(), file: "/cleared.json" });
    function empty(): Promise<number> {
      return Promise.resolve(300);
    }
    for (const giveSpaceBack of [
      () => Promise.resolve("owed" as const),
      () => Promise.reject(new Error("full")),
    ]) {
      const result = await emptyAndGiveBack({ cleared, giveSpaceBack }, { empty });
      expect(result).toEqual({ freedBytes: 0, isSpaceOwed: true });
      expect(cleared.isCleanupOwed()).toBe(true);
    }
    function giveSpaceBack(): Promise<"given"> {
      return Promise.resolve("given");
    }
    expect(await emptyAndGiveBack({ cleared, giveSpaceBack }, { empty })).toEqual({
      freedBytes: 300,
    });
    expect(cleared.isCleanupOwed()).toBe(false);
  });

  test("the notes are withdrawn, and the list is on disk, before anybody is asked", async () => {
    const { ada, ben, clear, settle, log } = album("ada", "ben");
    give(ada, "beach", "cabin");
    give(ben, "beach", "cabin");
    void clear(ada, ["beach", "cabin"]);
    await settle({ deliver: false });
    expect(log).toEqual([
      "ada withdrew beach",
      "ada withdrew cabin",
      "ada sent holdAsk beach+cabin",
    ]);
    const saved = createClearedList({ fs: ada.disk.files, file: FILE });
    expect(saved.owed().map(({ id }) => id)).toEqual(["beach", "cabin"]);
  });

  test("a photo no other phone has stays, with its note, and off the list", async () => {
    const { ada, clear, settle, log } = album("ada", "ben");
    give(ada, "beach");
    const result = clear(ada, ["beach"]);
    await settle();
    expect(await result).toEqual(KEPT_ONE);
    expect(ada.disk.bytes.get("beach")).toBe("whole");
    expect(ada.disk.notes.has("beach")).toBe(true);
    expect(ada.life.list.has(refOf("beach"))).toBe(false);
    expect(log).not.toContain("ada gave space back");
  });

  test("with nobody connected it ends at once and keeps everything", async () => {
    const { ada, clear, settle } = album("ada");
    give(ada, "beach");
    const result = clear(ada, ["beach"]);
    await settle();
    expect(await result).toEqual(KEPT_ONE);
  });

  test("a phone that does not answer is waited for for 10 seconds, and a late yes clears nothing", async () => {
    const { ada, ben, clear, settle, messages, deliver } = album("ada", "ben");
    give(ada, "beach");
    give(ben, "beach");
    const first = clear(ada, ["beach"]);
    await settle({ deliver: false });
    void deliver(messages.splice(0)[0]);
    await settle({ deliver: false });
    const [lateYes] = messages.splice(0);
    ada.life.clock.advance(HOLD_ANSWER_MS);
    await settle({ deliver: false });
    expect(await first).toEqual(KEPT_ONE);
    const second = clear(ada, ["beach"]);
    await settle({ deliver: false });
    messages.length = 0;
    await deliver(lateYes);
    ada.life.clock.advance(HOLD_ANSWER_MS);
    await settle();
    expect(await second).toEqual(KEPT_ONE);
    expect(ada.disk.bytes.get("beach")).toBe("whole");
  });

  test("when Ben has one of two photos, it goes without a wait, and the other stays with its note", async () => {
    const { ada, ben, clear, settle } = album("ada", "ben");
    give(ada, "beach", "cabin");
    give(ben, "beach");
    const result = clear(ada, ["beach", "cabin"]);
    await settle();
    expect(await result).toEqual({
      cleared: 1,
      freedBytes: SIZE,
      kept: [{ why: "nobodyConfirmed", count: 1 }],
    });
    expect([...ada.disk.bytes.keys()]).toEqual(["cabin"]);
    expect([...ada.disk.notes]).toEqual(["cabin"]);
    expect(ada.life.list.has(refOf("beach"))).toBe(true);
    expect(ada.life.list.has(refOf("cabin"))).toBe(false);
  });

  test("while Eva does not answer, the photo Ben has goes only after 10 seconds", async () => {
    const { ada, ben, eva, clear, settle, messages } = album("ada", "ben", "eva");
    give(ada, "beach", "cabin");
    give(ben, "beach");
    const result = clear(ada, ["beach", "cabin"]);
    await settle({ deliver: false });
    messages.splice(0, messages.length, ...messages.filter(({ to }) => to !== eva));
    await settle();
    ada.life.clock.advance(HOLD_ANSWER_MS - 1);
    await settle();
    expect(ada.disk.bytes.get("beach")).toBe("whole");
    ada.life.clock.advance(1);
    await settle();
    expect(await result).toMatchObject({ cleared: 1 });
    expect([...ada.disk.bytes.keys()]).toEqual(["cabin"]);
  });

  test("once each photo has a yes, a phone that does not answer is not waited for", async () => {
    const { ada, ben, eva, clear, settle, messages } = album("ada", "ben", "eva");
    give(ada, "beach");
    give(ben, "beach");
    const result = clear(ada, ["beach"]);
    await settle({ deliver: false });
    messages.splice(0, messages.length, ...messages.filter(({ to }) => to !== eva));
    await settle();
    expect(await result).toMatchObject({ cleared: 1, kept: [] });
  });

  test("when a note cannot be taken back nobody is asked, and every photo stays with its note", async () => {
    let failures = 1;
    function failsDrive(): boolean {
      return failures-- > 0;
    }
    const { phones, clear, settle, log } = createWorld(["ada", "ben"], {
      ...NO_TROUBLE,
      failsDrive,
    });
    const [ada, ben] = phones;
    give(ada, "beach", "cabin");
    give(ben, "beach", "cabin");
    const result = clear(ada, ["beach", "cabin"]);
    await settle();
    expect(await result).toMatchObject({
      cleared: 0,
      kept: [{ why: "nobodyConfirmed", count: 2 }],
    });
    expect(log.filter((line) => line.includes("holdAsk"))).toEqual([]);
    expect([...ada.disk.bytes.values()]).toEqual(["whole", "whole"]);
    expect(ada.disk.notes.size).toBe(2);
    expect(ada.life.list.has(refOf("beach"))).toBe(false);
  });

  test("a photo whose delete fails stays on the list, and is not listed as held again", async () => {
    const { ada, ben, clear, settle, portOf } = album("ada", "ben");
    give(ada, "beach");
    give(ben, "beach");
    const drive = portOf(ada).fileOf(refOf("beach"))?.drive;
    if (drive === undefined) throw new Error("no drive");
    const failing = { ...drive, clearWhenIdle: () => Promise.reject(new Error("disk failed")) };
    const result = clear(ada, ["beach"], {
      fileOf: () => ({ drive: failing, path: "/photos/beach", bytes: SIZE }),
    });
    await settle();
    expect(await result).toMatchObject({ cleared: 0, kept: [{ why: "inUse", count: 1 }] });
    expect(ada.disk.notes.has("beach")).toBe(false);
    expect(ada.life.list.has(refOf("beach"))).toBe(true);
  });

  test("a yes that comes after the wait, while another photo is deleted, clears nothing", async () => {
    const { ada, ben, eva, clear, settle, messages, deliver } = album("ada", "ben", "eva");
    give(ada, "beach", "cabin");
    give(ben, "beach");
    give(eva, "cabin");
    const result = clear(ada, ["beach", "cabin"]);
    await settle({ deliver: false });
    for (const ask of messages.splice(0)) void deliver(ask);
    await settle({ deliver: false });
    const answers = messages.splice(0);
    const bensYes = answers.filter(({ text }) => text.includes("beach"));
    const evasYes = answers.filter(({ text }) => text.includes("cabin"));
    expect([bensYes.length, evasYes.length]).toEqual([1, 1]);
    await deliver(bensYes[0]);
    ada.life.clock.advance(HOLD_ANSWER_MS);
    await tick();
    expect(ada.disk.bytes.get("beach")).toBe("whole");
    await deliver(evasYes[0]);
    await settle();
    expect(await result).toMatchObject({
      cleared: 1,
      kept: [{ why: "nobodyConfirmed", count: 1 }],
    });
    expect([...ada.disk.bytes]).toEqual([["cabin", "whole"]]);
    expect([...ada.disk.notes]).toEqual(["cabin"]);
  });

  test("when the other phones cannot be asked, every photo stays with its note, and off the list", async () => {
    const { ada, ben, clear, settle } = album("ada", "ben");
    give(ada, "beach", "cabin");
    give(ben, "beach", "cabin");
    const ends: unknown[] = [];
    clear(ada, ["beach", "cabin"], { failsAsk: true }).then(
      (result) => ends.push(result),
      () => ends.push("rejected"),
    );
    await settle();
    ada.life.clock.advance(HOLD_ANSWER_MS);
    await settle();
    expect(ends).toEqual([
      { cleared: 0, freedBytes: 0, kept: [{ why: "nobodyConfirmed", count: 2 }] },
    ]);
    expect([...ada.disk.bytes.values()]).toEqual(["whole", "whole"]);
    expect([...ada.disk.notes]).toEqual(["beach", "cabin"]);
    expect(ada.life.list.has(refOf("beach"))).toBe(false);
    expect(ada.life.list.has(refOf("cabin"))).toBe(false);
  });

  /** Ada asks, and `forge` changes Ben's yes or the world before it arrives. */
  async function clearWith(
    forge: (world: World, yes: { answer: HoldAnswer; conn: number }) => void,
  ): Promise<ClearResult> {
    const world = album("ada", "ben");
    const { ada, ben, clear, settle, messages, deliver } = world;
    give(ada, "beach");
    give(ben, "beach");
    const result = clear(ada, ["beach"]);
    await settle({ deliver: false });
    void deliver(messages.splice(0)[0]);
    await settle({ deliver: false });
    const { conn, text } = messages.splice(0)[0];
    const yes = { answer: JSON.parse(text) as HoldAnswer, conn };
    forge(world, yes);
    for (const listener of ada.life.listeners) listener(yes.answer, yes.conn);
    await settle();
    ada.life.clock.advance(HOLD_ANSWER_MS);
    await settle();
    return result;
  }

  test("Ben's own yes, passed on unchanged, clears the photo", async () => {
    expect(await clearWith(() => {})).toMatchObject({ cleared: 1, kept: [] });
  });

  test("a yes to another ask does not count", async () => {
    const result = await clearWith((_world, yes) => {
      yes.answer.ask = "another";
    });
    expect(result).toEqual(KEPT_ONE);
  });

  test("a yes for another album does not count", async () => {
    const result = await clearWith((_world, yes) => {
      yes.answer.album = "b".repeat(64);
    });
    expect(result).toEqual(KEPT_ONE);
  });

  test("a yes for a photo that was not asked for does not count, also with the id of one that was", async () => {
    const result = await clearWith((_world, yes) => {
      yes.answer.photos = [
        { drive: "e".repeat(64), id: "beach" },
        { drive: DRIVE, id: "cabin" },
      ];
    });
    expect(result).toEqual(KEPT_ONE);
  });

  test("a yes from a stranger does not count", async () => {
    const result = await clearWith((_world, yes) => {
      yes.conn = 999;
    });
    expect(result).toEqual(KEPT_ONE);
  });

  test("a yes from a person removed since they were asked does not count", async () => {
    const result = await clearWith(({ phones, disconnect }) => {
      disconnect(phones[0], phones[1]);
    });
    expect(result).toEqual(KEPT_ONE);
  });

  test("a yes stops counting when its person is removed before the photo is deleted", async () => {
    const { ada, ben, eva, clear, settle, messages, deliver, disconnect } = album(
      "ada",
      "ben",
      "eva",
    );
    give(ada, "beach");
    give(ben, "beach");
    const result = clear(ada, ["beach", "cabin"]);
    await settle({ deliver: false });
    void deliver(messages.filter((message) => message.to === ben)[0]);
    messages.length = 0;
    await settle();
    expect(eva.life.isDead).toBe(false);
    disconnect(ada, ben);
    ada.life.clock.advance(HOLD_ANSWER_MS);
    await settle();
    expect(await result).toMatchObject({ cleared: 0 });
    expect(ada.disk.bytes.get("beach")).toBe("whole");
  });

  test("a phone that is clearing a photo itself answers no", async () => {
    const { ada, ben, clear, settle, log } = album("ada", "ben");
    give(ada, "beach");
    give(ben, "beach");
    const first = clear(ada, ["beach"]);
    await settle({ deliver: false });
    const second = clear(ben, ["beach"]);
    await settle();
    expect(log.filter((line) => line.includes("holdAnswer"))).toEqual([
      "ben sent holdAnswer ",
      "ada sent holdAnswer ",
    ]);
    expect([await first, await second]).toEqual([KEPT_ONE, KEPT_ONE]);
  });

  test("a second clear on the same phone waits until the first is over", async () => {
    const { ada, ben, clear, settle } = album("ada", "ben");
    const ids = Array.from({ length: 201 }, (_, at) => `p${at}`);
    give(ada, ...ids);
    give(ben, ...ids);
    const results = [clear(ada, ids), clear(ada, ["p200"])];
    await settle();
    expect(await Promise.all(results)).toMatchObject([
      { cleared: 201, kept: [] },
      { cleared: 0, kept: [] },
    ]);
  });

  test("three phones that clear at once never delete all copies", async () => {
    const { phones, clear, settle } = album("ada", "ben", "eva");
    for (const phone of phones) give(phone, "beach");
    const results = phones.map((phone) => clear(phone, ["beach"]));
    await settle();
    await Promise.all(results);
    expect(phones.some((phone) => phone.disk.bytes.get("beach") === "whole")).toBe(true);
  });

  test("a photo that is being sent or read stays, and is listed as held again", async () => {
    for (const trouble of [{ wasSent: () => true }, { isBusy: () => true }]) {
      const world = createWorld(["ada", "ben"], { ...NO_TROUBLE, ...trouble });
      const [ada, ben] = world.phones;
      give(ada, "beach");
      give(ben, "beach");
      const result = world.clear(ada, ["beach"]);
      await world.settle();
      expect(await result).toMatchObject({ cleared: 0, kept: [{ why: "inUse", count: 1 }] });
      expect(ada.disk.notes.has("beach")).toBe(true);
      expect(ada.life.list.has(refOf("beach"))).toBe(false);
    }
  });

  test("a photo that cannot be told to be here is not cleared, and is listed as held again", async () => {
    const world = createWorld(["ada", "ben"], NO_TROUBLE);
    const [ada, ben] = world.phones;
    give(ada, "beach");
    give(ben, "beach");
    const { life } = ada;
    const port = world.portOf(ada);
    const drive = port.fileOf(refOf("beach"))?.drive;
    if (drive === undefined) throw new Error("no drive");
    const lateDrive = { ...drive, wholeHere: () => Promise.resolve("unknown" as const) };
    const result = world.clear(ada, ["beach"], {
      fileOf: () => ({ drive: lateDrive, path: "/photos/beach", bytes: SIZE }),
    });
    await world.settle();
    expect(await result).toMatchObject({ cleared: 0, kept: [{ why: "inUse", count: 1 }] });
    expect(ada.disk.bytes.get("beach")).toBe("whole");
    expect(ada.disk.notes.has("beach")).toBe(true);
    expect(life.list.has(refOf("beach"))).toBe(false);
  });

  test("a photo sent while the ones before it were deleted stays", async () => {
    let sentLooks = 0;
    const world = createWorld(["ada", "ben"], {
      ...NO_TROUBLE,
      // Ben's phone begins to fetch the cabin once the beach is gone.
      wasSent: () => ++sentLooks === 2 && !world.phones[0].disk.bytes.has("beach"),
    });
    const [ada, ben] = world.phones;
    give(ada, "beach", "cabin");
    give(ben, "beach", "cabin");
    const result = world.clear(ada, ["beach", "cabin"]);
    await world.settle();
    expect(await result).toMatchObject({ cleared: 1, kept: [{ why: "inUse", count: 1 }] });
    expect(ada.disk.bytes.get("cabin")).toBe("whole");
  });

  test("a list that cannot be written clears nothing", async () => {
    const world = createWorld(["ada", "ben"], { ...NO_TROUBLE, failsWrite: () => true });
    const [ada, ben] = world.phones;
    give(ada, "beach");
    give(ben, "beach");
    const result = world.clear(ada, ["beach"]);
    await world.settle();
    expect(await result).toEqual(KEPT_ONE);
    expect(world.log).toEqual([]);
    expect(ada.disk.notes.has("beach")).toBe(true);
  });

  test("opening a photo while it is cleared does not take it off the list", async () => {
    const { ada, ben, clear, settle } = album("ada", "ben");
    give(ada, "beach");
    give(ben, "beach");
    const result = clear(ada, ["beach"]);
    await settle({ deliver: false });
    ada.life.list.remove(refOf("beach"));
    expect(ada.life.list.has(refOf("beach"))).toBe(true);
    await settle();
    await result;
    ada.life.list.remove(refOf("beach"));
    expect(ada.life.list.has(refOf("beach"))).toBe(false);
  });

  test("450 photos are asked for in three rounds", async () => {
    const { ada, ben, clear, settle, log } = album("ada", "ben");
    const ids = Array.from({ length: 450 }, (_, at) => `p${at}`);
    give(ada, ...ids);
    give(ben, ...ids);
    const progress: ClearProgress[] = [];
    const result = clear(ada, ids, { progress });
    await settle();
    expect(await result).toMatchObject({ cleared: 450, kept: [] });
    expect(log.filter((line) => line.startsWith("ada sent holdAsk"))).toHaveLength(3);
    expect(progress.map(({ done }) => done)).toEqual([200, 400, 450]);
  });

  test("of two photos with one id neither is cleared, since a yes could mean either", async () => {
    const { ada, ben, settle } = album("ada", "ben");
    give(ada, "beach");
    give(ben, "beach");
    const other = { ...refOf("beach"), driveKey: "bens-drive" };
    const result = clearPhotos([refOf("beach"), other], {
      cleared: ada.life.list,
      clock: ada.life.clock,
      album: ALBUM,
      discoveryKeyOf: () => DRIVE,
      newAskId: () => "1",
      phones: () => [],
      fileOf: () => ({ drive: neverUsed(), path: "/photos/beach", bytes: SIZE }),
      send: () => true,
      onAnswer: () => () => {},
      withdrawNote: () => Promise.resolve(),
      putNoteBack: () => Promise.resolve(),
      stopUsing: () => {},
      giveSpaceBack: () => Promise.resolve("given"),
      onProgress: () => {},
    });
    await settle();
    expect(await result).toEqual({ ...KEPT_ONE, kept: [{ why: "nobodyConfirmed", count: 2 }] });
  });
});

function neverUsed() {
  const refuse = () => Promise.reject(new Error("must not be used"));
  return { wholeHere: refuse, bytesHere: refuse, clearWhenIdle: refuse, sentWithin: refuse };
}

describe("after the app was killed", () => {
  test("a photo still being asked for stays: note back, off the list", async () => {
    const { ada, ben, clear, settle, messages, restart } = album("ada", "ben");
    give(ada, "beach");
    give(ben, "beach");
    void clear(ada, ["beach"]);
    await settle({ deliver: false });
    messages.length = 0;
    expect(ada.disk.notes.has("beach")).toBe(false);
    void restart(ada);
    await settle();
    expect(ada.disk.bytes.get("beach")).toBe("whole");
    expect(ada.disk.notes.has("beach")).toBe(true);
    expect(ada.life.list.has(refOf("beach"))).toBe(false);
  });

  test("what is left of a photo is deleted, and it stays on the list", async () => {
    const { ada, restart, settle, log } = album("ada", "ben");
    ada.disk.bytes.set("beach", "part");
    createClearedList({ fs: ada.disk.files, file: FILE }).add([refOf("beach")]);
    void restart(ada);
    await settle();
    expect(ada.disk.bytes.has("beach")).toBe(false);
    expect(ada.disk.notes.has("beach")).toBe(false);
    expect(ada.life.list.has(refOf("beach"))).toBe(true);
    expect(log).toContain("ada gave space back");
  });

  test("a list that a power cut brought back does not delete the last copy", async () => {
    const { ada, ben, clear, settle, restart } = album("ada", "ben");
    give(ada, "beach");
    const alone = clear(ada, ["beach"]);
    await settle();
    expect(await alone).toEqual(KEPT_ONE);
    give(ben, "beach");
    const bens = clear(ben, ["beach"]);
    await settle();
    expect(await bens).toMatchObject({ cleared: 1 });
    ada.disk.files.writeFileSync(FILE, ada.disk.saved[0]);
    void restart(ada);
    await settle();
    expect(ada.disk.bytes.get("beach")).toBe("whole");
    expect(ada.disk.notes.has("beach")).toBe(true);
    expect(ada.life.list.has(refOf("beach"))).toBe(false);
  });

  test("a photo it was deleting is finished, and not listed as held again", async () => {
    const { ada, ben, clear, settle, tasks, messages, deliver, restart } = album("ada", "ben");
    give(ada, "beach");
    give(ben, "beach");
    void clear(ada, ["beach"]);
    while (ada.disk.bytes.get("beach") === "whole") {
      tasks.shift()?.run();
      const message = messages.shift();
      if (message !== undefined) void deliver(message);
      await tick();
    }
    void restart(ada);
    await settle();
    expect(ada.disk.bytes.has("beach")).toBe(false);
    expect(ada.life.list.has(refOf("beach"))).toBe(true);
  });

  /** Ada's phone was closed with these on the list, and starts again. */
  async function startWith(bytes: "whole" | "part", trouble: Partial<Trouble>) {
    const world = createWorld(["ada", "ben"], { ...NO_TROUBLE, ...trouble });
    const [ada] = world.phones;
    for (const id of ["beach", "cabin"]) ada.disk.bytes.set(id, bytes);
    createClearedList({ fs: ada.disk.files, file: FILE }).add([refOf("beach"), refOf("cabin")]);
    ada.life = world.start(ada.disk);
    const port = world.portOf(ada);
    async function finish(): Promise<string[]> {
      const undecided = finishClears(port.cleared.owed(), port);
      await world.settle();
      return (await undecided).map(({ id }) => id);
    }
    return { ...world, ada, finish };
  }

  test("a photo that cannot be told to be here is left as it is, and settled the next time", async () => {
    let isLate = true;
    const { ada, finish } = await startWith("whole", { isIndexLate: () => isLate });
    expect(await finish()).toEqual(["beach", "cabin"]);
    expect([...ada.disk.bytes.values()]).toEqual(["whole", "whole"]);
    expect(ada.life.list.has(refOf("beach"))).toBe(true);

    isLate = false;
    expect(await finish()).toEqual([]);
    expect([...ada.disk.notes]).toEqual(["beach", "cabin"]);
    expect(ada.life.list.has(refOf("beach"))).toBe(false);
  });

  test("a list that cannot be written locks no photo: each can be opened, and is settled later", async () => {
    let isFull = true;
    const { ada, finish } = await startWith("whole", { failsWrite: () => isFull });
    expect(await finish()).toEqual(["beach", "cabin"]);

    isFull = false;
    ada.life.list.remove(refOf("beach"));
    expect(ada.life.list.has(refOf("beach"))).toBe(false);
    expect(await finish()).toEqual([]);
    expect(ada.life.list.has(refOf("cabin"))).toBe(false);
  });

  test("a photo can be opened while the others are looked at", async () => {
    const { ada, finish } = await startWith("part", {});
    const finished = finish();
    await tick();
    ada.life.list.remove(refOf("cabin"));
    expect(ada.life.list.has(refOf("cabin"))).toBe(false);
    ada.disk.bytes.set("cabin", "whole");
    await finished;
    expect([...ada.disk.bytes]).toEqual([["cabin", "whole"]]);
  });

  test("a clean-up that was owed runs again, and nothing is cleared for it", async () => {
    const { ada, restart, settle, log } = album("ada");
    give(ada, "beach");
    createClearedList({ fs: ada.disk.files, file: FILE }).setCleanupOwed(true);
    void restart(ada);
    await settle();
    expect(log).toEqual(["ada gave space back"]);
    expect(ada.life.list.isCleanupOwed()).toBe(false);
    expect(ada.disk.bytes.get("beach")).toBe("whole");
  });
});

/** Mulberry32: the same numbers for the same seed. */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const PHOTOS = ["beach", "cabin"];
/** Steps of one schedule. */
const STEPS = 150;

interface RunCount {
  cleared: number;
  killed: number;
  powerCuts: number;
}

/** Plays one random schedule. Gives what happened when a photo was on no phone any more. */
async function playSeed(seed: number, count: RunCount): Promise<string | undefined> {
  const random = randomFrom(seed);
  const chance = (part: number) => random() < part;
  const pick = <Item>(items: readonly Item[]) => items[Math.floor(random() * items.length)];
  const world = createWorld(["ada", "ben", "eva", "kim"].slice(0, 2 + Math.floor(random() * 3)), {
    ...NO_TROUBLE,
    killsWrite: () => (chance(0.01) ? pick(["before", "after"] as const) : undefined),
    failsWrite: () => chance(0.005),
    failsDrive: () => chance(0.003),
    isBusy: () => chance(0.05),
    wasSent: () => chance(0.05),
    isIndexLate: () => chance(0.15),
  });
  const { phones, tasks, messages } = world;
  // Each schedule has its own pace, so in some an answer is on its way for very long.
  const pace = { messages: 0.03 + random() * 0.3, clears: 0.05 + random() * 0.2 };
  const story: string[] = [];
  for (const phone of phones) give(phone, ...PHOTOS.filter(() => chance(0.8)));
  for (const id of PHOTOS) give(pick(phones), id);

  function kill(phone: Phone): void {
    phone.life.isDead = true;
    count.killed++;
  }

  /** Brings back any earlier content of the cleared list, at times only half of it. False when there is none. */
  function cutPower(phone: Phone): boolean {
    const { files, saved } = phone.disk;
    if (saved.length === 0) return false;
    const text = pick(saved);
    files.writeFileSync(FILE, chance(0.1) ? text.slice(0, text.length / 2) : text);
    count.powerCuts++;
    return true;
  }

  function clearSome(phone: Phone): void {
    const ids = PHOTOS.filter((id) => phone.disk.bytes.get(id) === "whole" && chance(0.8));
    if (ids.length === 0) return;
    void world.clear(phone, ids).then(
      (result) => {
        count.cleared += result.cleared;
      },
      () => {},
    );
  }

  /** Opens a photo: off the list, and fetched from a phone that has it. */
  async function open(phone: Phone, id: string): Promise<void> {
    const { life } = phone;
    if (phone.disk.bytes.get(id) === "whole" && !life.list.has(refOf(id))) return;
    life.list.remove(refOf(id));
    if (life.list.has(refOf(id))) return;
    await new Promise<void>((resolve) => {
      tasks.push({ life, run: resolve });
    });
    const isServed = world.peersOf(phone).some(({ peer }) => {
      return peer.disk.bytes.get(id) === "whole" && !peer.life.list.has(refOf(id));
    });
    if (isServed && !life.list.has(refOf(id))) phone.disk.bytes.set(id, "whole");
    if (phone.disk.bytes.get(id) === "whole") await world.noteHeld(phone, id);
  }

  function act(): string {
    const phone = pick(phones);
    if (phone.life.isDead) {
      if (chance(0.5)) return "waited";
      const isPowerCut = chance(0.5) && cutPower(phone);
      world.restart(phone).catch(() => {});
      return `${phone.name} started${isPowerCut ? " after a power cut" : ""}`;
    }
    if (tasks.length > 0 && chance(0.6)) {
      const [task] = tasks.splice(Math.floor(random() * tasks.length), 1);
      // The app was killed, and its last work on the disk may or may not have been done.
      if (!task.life.isDead || chance(0.5)) task.run();
      return "worked";
    }
    if (messages.length > 0 && chance(pace.messages)) {
      const [message] = messages.splice(Math.floor(random() * messages.length), 1);
      if (chance(0.1)) return "lost a message";
      if (chance(0.05)) messages.push(message);
      void world.deliver(message);
      return `gave ${message.to.name} ${message.text.slice(0, 20)}`;
    }
    if (chance(pace.clears)) {
      clearSome(phone);
      return `${phone.name} clears`;
    }
    const roll = random();
    if (roll < 0.3) {
      phone.life.clock.advance(pick([1000, 5000, HOLD_ANSWER_MS]));
      return `time passed for ${phone.name}`;
    }
    if (roll < 0.6) {
      const id = pick(PHOTOS);
      open(phone, id).catch(() => {});
      return `${phone.name} opens ${id}`;
    }
    if (roll < 0.61) {
      kill(phone);
      return `${phone.name} was killed`;
    }
    const peer = pick(phones);
    if (peer === phone || roll < 0.9) return "waited";
    if (chance(0.5)) world.disconnect(phone, peer);
    else world.connect(phone, peer);
    return `${phone.name} and ${peer.name} lost or found each other`;
  }

  for (let step = 0; step < STEPS; step++) {
    story.push(act());
    await tick();
    const gone = PHOTOS.find((id) => phones.every(({ disk }) => disk.bytes.get(id) !== "whole"));
    if (gone !== undefined) return `seed ${seed}: ${gone} is on no phone after ${story.join(", ")}`;
  }
  return undefined;
}

const RUNS = 2000;

test(`in ${RUNS} random schedules a photo is always whole on some phone`, async () => {
  // The failing writes of the schedules are logged each time.
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const count: RunCount = { cleared: 0, killed: 0, powerCuts: 0 };
  const lost: string[] = [];
  for (let seed = 1; seed <= RUNS; seed++) {
    const story = await playSeed(seed, count);
    if (story !== undefined) lost.push(story);
  }
  logged.mockRestore();
  expect(lost).toEqual([]);
  // Without clears and kills the schedules would prove nothing.
  expect(count.cleared).toBeGreaterThan(RUNS / 10);
  expect(count.killed).toBeGreaterThan(RUNS / 10);
  expect(count.powerCuts).toBeGreaterThan(RUNS / 10);
}, 30_000);
