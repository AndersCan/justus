import { VirtualClock } from "@mantaq/core";
import { describe, expect, it } from "vite-plus/test";
import { createFakeFiles } from "../../test/fakes/fake-files.ts";
import { createFormatAsker, type FormatAskerDeps, type MadeFile } from "./format-asker.ts";
import { createFormatNoes } from "./format-noes.ts";
import { createFormatRefusals } from "./format-refusals.ts";
import { createTakeMade } from "./format-take.ts";
import {
  BAD_FILES,
  CONVERTED,
  createPhones,
  putPhoto,
  settle,
  type TestDrive,
  testDrive,
} from "./format-testing.ts";
import { createMadeFiles } from "./made-files.ts";

interface WorldOptions {
  /** What this phone's own converter answers. */
  own?: "cannot" | "later" | "made" | "hangs";
  makers?: string[];
  /** Which of the makers may only look at the album. */
  viewers?: string[];
  /** Whose photo it is, when that phone is a maker too. */
  adder?: string;
  /** Whose connection takes no message. */
  unreachable?: string[];
}

interface Answer {
  why: "no" | "cannot" | "later";
  /** Who sends it, when that is not the phone that was asked. */
  from?: string;
}

/** Dan's phone, which cannot show Ada's photo. Ben and Eva have it. */
async function world(options: WorldOptions = {}) {
  const {
    own = "cannot",
    makers = ["ben", "eva"],
    viewers = [],
    unreachable = [],
    adder,
  } = options;
  const fs = createFakeFiles();
  const clock = VirtualClock();
  const phones = createPhones();
  const store = phones.add();
  const photo = await putPhoto(await store.openOwn("ada"), { id: "beach" });
  const drives = new Map<string, TestDrive>();
  for (const name of ["dan", "ben", "eva"]) {
    drives.set(name, testDrive(await store.openOwn(name)));
  }
  const conns = new Map(makers.map((name, index) => [name, index + 1]));
  const listeners = new Set<() => void>();
  const asked: string[] = [];
  const askIds = new Map<string, string>();
  const states: string[] = [];
  let version = "1.0";

  function driveOf(name: string): TestDrive {
    const drive = drives.get(name);
    if (drive === undefined) throw new Error(`no drive of ${name}`);
    return drive;
  }

  async function putMade(name: string, file: { path?: string; bytes?: Uint8Array } = {}) {
    const { path = "/made/beach/1.jpg", bytes = CONVERTED } = file;
    await driveOf(name).put(path, bytes);
    return { drive: driveOf(name), path, bytes: bytes.length };
  }

  const madeFiles = createMadeFiles({
    fs,
    dir: "/data",
    name: "made.json",
    isDownloadAll: () => false,
    now: () => clock.now(),
    driveOf: ({ driveKey }) =>
      Promise.resolve([...drives.values()].find(({ key }) => key === driveKey)),
  });

  const noes = createFormatNoes({ now: () => clock.now() });
  const silent = createFormatNoes({ now: () => clock.now() });

  function openAsker() {
    const deps: FormatAskerDeps = {
      clock,
      async convertHere() {
        asked.push("dan");
        if (own === "hangs") return new Promise(() => {});
        return own === "made" ? putMade("dan") : own;
      },
      makers: () =>
        [...conns].map(([identity, conn]) => ({
          conn,
          identity,
          mayAdd: !viewers.includes(identity),
          isAdder: identity === adder,
        })),
      onPhonesChanged(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      send(conn, { ask }) {
        const name = [...conns].find(([, known]) => known === conn)?.[0];
        if (name === undefined) throw new Error("not connected");
        if (unreachable.includes(name)) return false;
        asked.push(name);
        askIds.set(name, ask);
        return true;
      },
      discoveryKeysOf: () => ({ album: "a".repeat(64), drive: "b".repeat(64) }),
      newAskId: () => String(asked.length),
      hash: (text) => text,
      takeMade: createTakeMade({
        clock,
        driveOf: (_photo, { identity }) => Promise.resolve(drives.get(identity)),
      }),
      madeFiles,
      refusals: createFormatRefusals({ fs, dir: "/data", name: "refusals.json", version }),
      noes,
      silent,
      onState: (_photo, state) => states.push(state),
    };
    return createFormatAsker(deps);
  }

  let asker = openAsker();
  const viewer = { isWanted: true };
  const results: (MadeFile | undefined)[] = [];

  async function open(watching = viewer): Promise<void> {
    void asker
      .want(photo, { format: "jpeg-1", isWanted: () => watching.isWanted })
      .then((file) => results.push(file));
    await settle();
  }

  async function phonesChange(change: () => void): Promise<void> {
    change();
    for (const listener of listeners) listener();
    await settle();
  }

  return {
    asked,
    states,
    results,
    viewer,
    driveOf,
    open,
    paths: () => results.map((file) => file?.path),
    async says(name: string, answer: Answer) {
      const { why, from = name } = answer;
      asker.received(from, { kind: "formatNo", ask: askIds.get(name) ?? "", why });
      await settle();
    },
    async made(name: string, file: { path?: string; bytes?: Uint8Array; announced?: number } = {}) {
      const { path, bytes } = await putMade(name, file);
      const ask = askIds.get(name) ?? "";
      asker.received(name, { kind: "formatMade", ask, path, bytes: file.announced ?? bytes });
      await settle();
    },
    leaves: (name: string) => phonesChange(() => conns.delete(name)),
    joins: (name: string) => phonesChange(() => conns.set(name, 100 + conns.size + asked.length)),
    async wait(ms: number) {
      for (let left = ms; left > 0; left -= 1_000) {
        clock.advance(Math.min(left, 1_000));
        await settle();
      }
    },
    restart(app: { version: string }) {
      version = app.version;
      asker = openAsker();
    },
  };
}

describe("who is asked", () => {
  it("is this phone first, and nobody else when it can", async () => {
    const dan = await world({ own: "made" });
    await dan.open();
    expect([dan.asked, dan.paths()]).toEqual([["dan"], ["/made/beach/1.jpg"]]);
  });

  it("is one phone at a time, in the shared order", async () => {
    const dan = await world({ makers: ["eva", "ben"] });
    await dan.open();
    const first = [...dan.asked];
    await dan.says("ben", { why: "no" });
    await dan.made("eva");
    expect({ first, asked: dan.asked, drives: dan.results.map((file) => file?.drive.key) }).toEqual(
      {
        first: ["dan", "ben"],
        asked: ["dan", "ben", "eva"],
        drives: [dan.driveOf("eva").key],
      },
    );
  });

  it("is the phone of whoever added the photo before all others", async () => {
    const dan = await world({ adder: "eva" });
    await dan.open();
    await dan.says("eva", { why: "later" });
    expect(dan.asked).toEqual(["dan", "eva", "ben"]);
  });

  it("is never a Viewer's phone, also not one that connects later", async () => {
    const dan = await world({ makers: ["ben"], viewers: ["ben", "eva"] });
    await dan.open();
    await dan.joins("eva");
    expect([dan.asked, dan.states]).toEqual([["dan"], ["nobody"]]);
  });

  it("is nobody while the file of another ask is still here", async () => {
    const dan = await world();
    await dan.open();
    await dan.made("ben");
    await dan.open();
    expect([dan.asked, dan.paths()]).toEqual([
      ["dan", "ben"],
      ["/made/beach/1.jpg", "/made/beach/1.jpg"],
    ]);
  });
});

it("a phone that the ask could not be sent to is not waited for", async () => {
  const dan = await world({ unreachable: ["ben"] });
  await dan.open();
  expect(dan.asked).toEqual(["dan", "eva"]);
});

describe("150 seconds for each phone", () => {
  it("end the turn of this phone's own converter", async () => {
    const dan = await world({ own: "hangs" });
    await dan.open();
    await dan.wait(149_000);
    const before = [...dan.asked];
    await dan.wait(1_000);
    expect([before, dan.asked]).toEqual([["dan"], ["dan", "ben"]]);
  });

  it("end the turn of a phone that never answers, and its late file is ignored", async () => {
    const dan = await world();
    await dan.open();
    await dan.wait(150_000);
    await dan.made("ben");
    expect([dan.asked, dan.paths()]).toEqual([["dan", "ben", "eva"], []]);
  });

  it("count the making and the sending together", async () => {
    const dan = await world();
    dan.driveOf("ben").readRange = () => Promise.resolve({ kind: "timedOut" });
    await dan.open();
    await dan.wait(100_000);
    await dan.made("ben");
    await dan.wait(49_000);
    const before = [...dan.asked];
    await dan.wait(1_000);
    expect([before, dan.asked]).toEqual([
      ["dan", "ben"],
      ["dan", "ben", "eva"],
    ]);
  });
});

describe("a phone that vanishes", () => {
  it("while it makes the file: the next one is asked", async () => {
    const dan = await world();
    await dan.open();
    await dan.leaves("ben");
    expect(dan.asked).toEqual(["dan", "ben", "eva"]);
  });

  it("while its file is on the way: the next one is asked", async () => {
    const dan = await world();
    dan.driveOf("ben").readRange = () => Promise.resolve({ kind: "timedOut" });
    await dan.open();
    await dan.made("ben");
    await dan.leaves("ben");
    expect(dan.asked).toEqual(["dan", "ben", "eva"]);
  });

  it("before its turn: it is not asked", async () => {
    const dan = await world();
    await dan.open();
    await dan.leaves("eva");
    await dan.says("ben", { why: "cannot" });
    expect([dan.asked, dan.states]).toEqual([
      ["dan", "ben"],
      ["waiting", "nobody"],
    ]);
  });

  it("and comes back on another connection is asked again", async () => {
    const dan = await world({ makers: ["ben"] });
    await dan.open();
    await dan.joins("ben");
    expect(dan.asked).toEqual(["dan", "ben", "ben"]);
  });
});

describe("when every phone said no", () => {
  it("waits, and asks a phone that connects", async () => {
    const dan = await world({ makers: ["ben"] });
    await dan.open();
    await dan.says("ben", { why: "no" });
    await dan.joins("eva");
    await dan.made("eva");
    expect({ asked: dan.asked, states: dan.states, paths: dan.paths() }).toEqual({
      asked: ["dan", "ben", "eva"],
      states: ["waiting", "later", "waiting"],
      paths: ["/made/beach/1.jpg"],
    });
  });

  it("asks one that said later when it connects again", async () => {
    const dan = await world({ makers: ["ben"] });
    await dan.open();
    await dan.says("ben", { why: "later" });
    await dan.joins("ben");
    expect(dan.asked).toEqual(["dan", "ben", "ben"]);
  });
});

describe("a phone that said later", () => {
  it("is asked again after half a minute, then after twice as long", async () => {
    const dan = await world({ makers: ["ben"] });
    await dan.open();
    const counts: number[] = [];
    for (const ms of [29_000, 1_000, 59_000, 1_000]) {
      await dan.says("ben", { why: "later" });
      await dan.wait(ms);
      counts.push(dan.asked.filter((name) => name === "ben").length);
    }
    await dan.made("ben");
    expect([counts, dan.paths()]).toEqual([[1, 2, 2, 3], ["/made/beach/1.jpg"]]);
  });

  it("is not asked again once nobody wants the photo", async () => {
    const dan = await world({ makers: ["ben"] });
    await dan.open();
    await dan.says("ben", { why: "later" });
    dan.viewer.isWanted = false;
    await dan.wait(60_000);
    expect(dan.asked).toEqual(["dan", "ben"]);
  });

  it("is asked again too when it is this phone", async () => {
    const dan = await world({ own: "later", makers: [] });
    await dan.open();
    await dan.wait(30_000);
    expect(dan.asked).toEqual(["dan", "dan"]);
  });
});

it("a phone that took too long is asked again later", async () => {
  const dan = await world({ makers: ["ben"] });
  await dan.open();
  await dan.wait(150_000);
  await dan.wait(30_000);
  expect(dan.asked).toEqual(["dan", "ben", "ben"]);
});

describe("a phone that did not answer in time", () => {
  /** Opens the photo as if it were the next one, after the phone was silent for the one before. */
  async function afterSilence(options: WorldOptions = {}) {
    const dan = await world(options);
    await dan.open();
    await dan.wait(150_000);
    dan.viewer.isWanted = false;
    await dan.wait(1_000);
    dan.asked.length = 0;
    const next = { isWanted: true };
    await dan.open(next);
    return { dan, next };
  }

  it("is not waited for again with the photos after that", async () => {
    const { dan, next } = await afterSilence();
    const second = [...dan.asked];
    next.isWanted = false;
    await dan.wait(1_000);
    await dan.open({ isWanted: true });
    expect([second, dan.asked]).toEqual([["eva"], ["eva", "eva"]]);
  });

  it("is asked at once when it answers after all, also one ask too late", async () => {
    const { dan } = await afterSilence({ makers: ["ben"] });
    const before = [...dan.asked];
    await dan.says("ben", { why: "later" });
    expect([before, dan.asked]).toEqual([[], ["ben"]]);
  });

  it("is asked when it connects again", async () => {
    const { dan } = await afterSilence({ makers: ["ben"] });
    await dan.joins("ben");
    expect(dan.asked).toEqual(["ben"]);
  });

  it("is asked again after ten minutes", async () => {
    const { dan } = await afterSilence({ makers: ["ben"] });
    await dan.wait(598_000);
    const before = [...dan.asked];
    await dan.wait(1_000);
    expect([before, dan.asked]).toEqual([[], ["ben"]]);
  });
});

describe("a no", () => {
  it("holds for ten minutes, also when the photo is opened again", async () => {
    const dan = await world({ makers: ["ben"] });
    await dan.open();
    await dan.says("ben", { why: "no" });
    dan.viewer.isWanted = false;
    await dan.wait(1_000);
    await dan.open({ isWanted: true });
    await dan.wait(598_000);
    const before = [...dan.asked];
    await dan.wait(1_000);
    expect([before, dan.asked]).toEqual([
      ["dan", "ben"],
      ["dan", "ben", "ben"],
    ]);
  });

  it("ends when that phone connects again", async () => {
    const dan = await world({ makers: ["ben"] });
    await dan.open();
    await dan.says("ben", { why: "no" });
    await dan.joins("ben");
    expect(dan.asked).toEqual(["dan", "ben", "ben"]);
  });
});

describe("a phone that cannot", () => {
  it("is not asked again until the app is updated", async () => {
    const dan = await world({ makers: ["ben"] });
    await dan.open();
    await dan.says("ben", { why: "cannot" });
    dan.restart({ version: "1.0" });
    await dan.open();
    await dan.joins("ben");
    const before = [...dan.asked];
    dan.restart({ version: "1.1" });
    await dan.open();
    expect([before, dan.asked]).toEqual([
      ["dan", "ben"],
      ["dan", "ben", "dan", "ben"],
    ]);
  });
});

describe("a phone that says made", () => {
  it("and sends a bad file is not asked after a restart either", async () => {
    const dan = await world({ makers: ["ben"] });
    await dan.open();
    await dan.made("ben", { bytes: Buffer.from("nothing") });
    dan.restart({ version: "1.0" });
    await dan.open();
    expect(dan.asked).toEqual(["dan", "ben"]);
  });

  it.each(BAD_FILES)("and sends %s: it is not shown or asked again", async (_name, bytes) => {
    const dan = await world();
    await dan.open();
    await dan.made("ben", { bytes });
    await dan.says("eva", { why: "later" });
    await dan.joins("ben");
    expect({
      asked: dan.asked,
      paths: dan.paths(),
      isHere: await dan.driveOf("ben").has("/made/beach/1.jpg"),
    }).toEqual({ asked: ["dan", "ben", "eva"], paths: [], isHere: false });
  });

  it("and sends more bytes than it said: the file is not fetched", async () => {
    const dan = await world();
    await dan.open();
    await dan.made("ben", { announced: CONVERTED.length - 1 });
    expect([dan.asked, dan.paths()]).toEqual([["dan", "ben", "eva"], []]);
  });

  it("and names a file of another photo: it is not shown", async () => {
    const dan = await world();
    await dan.open();
    await dan.made("ben", { path: "/made/cake/1.jpg" });
    expect([dan.asked, dan.paths()]).toEqual([["dan", "ben", "eva"], []]);
  });

  it("before its drive has the file: the file is waited for", async () => {
    const dan = await world();
    const ben = dan.driveOf("ben");
    const { readRange } = ben;
    ben.readRange = () => Promise.resolve({ kind: "missing" });
    await dan.open();
    await dan.made("ben");
    ben.readRange = readRange;
    await dan.wait(1_000);
    expect([dan.asked, dan.paths()]).toEqual([["dan", "ben"], ["/made/beach/1.jpg"]]);
  });

  it("without being asked is ignored", async () => {
    const dan = await world();
    await dan.open();
    await dan.says("ben", { why: "no", from: "eva" });
    expect(dan.asked).toEqual(["dan", "ben"]);
  });
});

describe("closing the photo", () => {
  it("ends the ask, and a phone that connects is not asked", async () => {
    const dan = await world({ makers: ["ben"] });
    await dan.open();
    dan.viewer.isWanted = false;
    await dan.wait(1_000);
    await dan.joins("eva");
    expect([dan.asked, dan.paths()]).toEqual([["dan", "ben"], [undefined]]);
  });

  it("in one place leaves the ask of another place, which it shared", async () => {
    const dan = await world();
    const other = { isWanted: true };
    await dan.open();
    await dan.open(other);
    dan.viewer.isWanted = false;
    await dan.wait(1_000);
    await dan.made("ben");
    expect([dan.asked, dan.paths()]).toEqual([
      ["dan", "ben"],
      [undefined, "/made/beach/1.jpg"],
    ]);
  });
});
