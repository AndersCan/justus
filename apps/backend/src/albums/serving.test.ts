import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { Whose } from "../devices/known-devices";
import type { AlbumServing } from "./serve-rule";
import {
  createServing,
  SERVING_SETTLE_MAX_MS,
  SERVING_SETTLE_MS,
  type ServingAlbum,
} from "./serving";
import type { Standing, StandingName } from "./person-in-album-machine";

const OWN = "00".repeat(32);
const ADMIN = "aa".repeat(32);
const BEN = "bb".repeat(32);
const SHARE = "01".repeat(32);
const BENS_DRIVE = "02".repeat(32);
const ASK = "04".repeat(32);
const OTHER = "03".repeat(32);
const BROKEN = "not a key";

interface AlbumOptions {
  id?: string;
  drives?: string[];
  unknownHolders?: string[];
  ownDrives?: string[];
  provenDrives?: string[];
  /** Set only for a second record of an album. */
  shareKey?: string;
  isPutAway?: boolean;
  isJoining?: true;
}

function album(serving: Partial<AlbumServing> = {}, options: AlbumOptions = {}): ServingAlbum {
  const { id = "album", drives = [SHARE, BENS_DRIVE] } = options;
  const { unknownHolders = [], ownDrives = [], provenDrives = drives } = options;
  return {
    id,
    shareKey: options.shareKey ?? id,
    isPutAway: options.isPutAway ?? false,
    isJoining: options.isJoining,
    provenDrives: new Set(provenDrives),
    drives: new Set(drives),
    unknownHolders: new Set(unknownHolders),
    ownDrives: new Set(ownDrives),
    serving: {
      areListsRead: true,
      admin: ADMIN,
      standings: {},
      whose: (person) => ({ person, isShutOut: false }),
      ...serving,
    },
  };
}

interface StandingOfOptions {
  counter?: number;
}

function standingOf(name: StandingName, options: StandingOfOptions = {}): Standing {
  return { name, counter: options.counter ?? 0, wasListed: true };
}

interface AskOptions {
  drive: string;
}

function setUp(albums: ServingAlbum[]) {
  const known = {
    albums,
    placed: new Map<string, string>(),
    people: new Map<string, string>(),
    /** Whose computer it was. */
    former: new Map<string, string>(),
    refused: new Set<string>(),
    /** Old phone to the one that took its place. */
    phones: new Map<string, string>(),
    holders: new Map<string, string>(),
  };
  const closed: string[] = [];
  const logged: string[] = [];
  /** What other code does when a connection closes. */
  const onClosed = { run: () => {} };
  const serving = createServing({
    ownDriveKey: () => OWN,
    askDriveKeys: () => [ASK],
    albums: () => known.albums,
    discoveryKeyOf(key) {
      if (key === BROKEN) throw new Error("Must pass a 32 byte buffer");
      return `disc:${key}`;
    },
    driveOfCore: (core) => known.placed.get(core),
    isRefusedDrive: (drive) => known.refused.has(drive),
    phoneNow: (identity) => known.phones.get(identity) ?? identity,
    isHolder: (identity, { drive }) => known.holders.get(drive) === identity,
    personOf: (identity) => known.people.get(identity) ?? identity,
    formerlyOf(identity) {
      const person = known.former.get(identity);
      return person === undefined ? [] : [person];
    },
    servingChanged(identity) {
      closed.push(identity);
      onClosed.run();
    },
    log: (event) => logged.push(event),
  });
  function isServed(identity: string | undefined, options: AskOptions): boolean {
    return serving.mayServe({ identity, discoveryKey: `disc:${options.drive}` });
  }
  return { known, serving, closed, logged, onClosed, isServed };
}

const holder: Partial<AlbumServing> = { standings: { [BEN]: standingOf("inAlbum") } };

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("which drive a core belongs to", () => {
  it("gives this phone's identity drive to everybody", () => {
    const { isServed } = setUp([album({}, { drives: [OWN] })]);
    expect(isServed(undefined, { drive: OWN })).toBe(true);
  });

  it("gives nobody the drive of a new phone that was refused, also who may have the album", () => {
    const { known, isServed } = setUp([album(holder)]);
    expect(isServed(BEN, { drive: BENS_DRIVE })).toBe(true);
    known.refused.add(BENS_DRIVE);
    expect(isServed(BEN, { drive: BENS_DRIVE })).toBe(false);
    expect(isServed(BEN, { drive: SHARE })).toBe(true);
  });

  it("goes on with only the own drive of a phone that was replaced, while the new phone may have the album", () => {
    const { known, isServed } = setUp([
      album({ ...holder, whose: (person) => ({ person, isShutOut: person === OTHER }) }),
    ]);
    known.holders.set(BENS_DRIVE, OTHER);
    expect(isServed(OTHER, { drive: BENS_DRIVE })).toBe(false);
    known.phones.set(OTHER, BEN);
    expect(isServed(OTHER, { drive: BENS_DRIVE })).toBe(true);
    expect(isServed(OTHER, { drive: SHARE })).toBe(false);
    known.albums = [album({ standings: { [BEN]: standingOf("removed") } })];
    expect(isServed(OTHER, { drive: BENS_DRIVE })).toBe(false);
    known.albums = [album(holder)];
    known.refused.add(BENS_DRIVE);
    expect(isServed(OTHER, { drive: BENS_DRIVE })).toBe(false);
  });

  it("gives a waiting ask's drive to anybody who proved who they are, and under the album's rule once it is part of one", () => {
    const { known, isServed } = setUp([]);
    expect(isServed(OTHER, { drive: ASK })).toBe(true);
    expect(isServed(undefined, { drive: ASK })).toBe(false);
    known.albums = [album(holder, { drives: [ASK] })];
    expect(isServed(OTHER, { drive: ASK })).toBe(false);
    expect(isServed(BEN, { drive: ASK })).toBe(true);
  });

  it("exchanges a removed person's own identity drive with them, and with nobody else", () => {
    const { isServed } = setUp([
      album({ standings: { [BEN]: standingOf("removed") } }, { drives: [BEN] }),
    ]);
    expect(isServed(BEN, { drive: BEN })).toBe(true);
    expect(isServed(OTHER, { drive: BEN })).toBe(false);
    expect(isServed(undefined, { drive: BEN })).toBe(false);
  });

  it("gives an open drive of no album to nobody but the person whose identity drive it is", () => {
    const { known, isServed } = setUp([album(holder)]);
    known.placed.set(`disc:${OTHER}`, OTHER);
    expect(isServed(undefined, { drive: OTHER })).toBe(false);
    expect(isServed(BEN, { drive: OTHER })).toBe(false);
    expect(isServed(ADMIN, { drive: OTHER })).toBe(false);
    expect(isServed(OTHER, { drive: OTHER })).toBe(true);
  });

  it("gives the drives of an album this phone no longer has to nobody", () => {
    const { known, isServed } = setUp([album(holder)]);
    expect(isServed(BEN, { drive: BENS_DRIVE })).toBe(true);
    known.placed.set(`disc:${BENS_DRIVE}`, BENS_DRIVE);
    known.albums = [];
    expect(isServed(BEN, { drive: BENS_DRIVE })).toBe(false);
  });

  it("refuses a core it cannot place, and logs it once", () => {
    const { isServed, logged } = setUp([album(holder)]);
    expect(isServed(BEN, { drive: OTHER })).toBe(false);
    expect(isServed(BEN, { drive: OTHER })).toBe(false);
    expect(logged).toEqual(["serving.unplaced"]);
  });

  it("places a listed drive's files by the drive they belong to", () => {
    const { known, serving } = setUp([album(holder)]);
    known.placed.set("files", SHARE);
    expect(serving.mayServe({ identity: BEN, discoveryKey: "files" })).toBe(true);
    expect(serving.mayServe({ identity: OTHER, discoveryKey: "files" })).toBe(false);
  });

  it("believes what a drive proves before an album that lists its files as a drive", () => {
    const FILES = "05".repeat(32);
    const falseAlbum = album({ admin: BEN }, { id: "false", drives: [FILES] });
    const { known, isServed } = setUp([album(), falseAlbum]);
    known.placed.set(`disc:${FILES}`, SHARE);
    expect(isServed(BEN, { drive: FILES })).toBe(false);
  });

  it.each([BEN, ADMIN])(
    "gives a drive that two albums list only when both say yes, Admin %s",
    (admin) => {
      const falseAlbum = album({ admin, ...holder }, { id: "false", drives: [SHARE] });
      const { known, isServed } = setUp([album(), falseAlbum]);
      expect(isServed(BEN, { drive: SHARE })).toBe(false);
      known.albums = [album(holder), falseAlbum];
      expect(isServed(BEN, { drive: SHARE })).toBe(true);
    },
  );

  it("goes by the album this phone has now, not by who was in it when it was put away before", () => {
    const before = album(holder, { id: "before", shareKey: "album", isPutAway: true });
    const { known, isServed } = setUp([before, album()]);
    expect(isServed(BEN, { drive: SHARE })).toBe(false);
    const people = { standings: { [OTHER]: standingOf("inAlbum") } };
    known.albums = [before, album(people)];
    expect(isServed(OTHER, { drive: SHARE })).toBe(true);
  });

  it("gives an album's drives to its members while the ask that brought it is not done yet", () => {
    const names = { id: "ask/code", shareKey: "album", isJoining: true } as const;
    const { known, isServed } = setUp([album({}, { ...names, drives: [SHARE] })]);
    expect(isServed(ADMIN, { drive: SHARE })).toBe(true);
    expect(isServed(BEN, { drive: SHARE })).toBe(false);
    known.albums = [album(holder), album({}, { ...names, drives: [] })];
    expect(isServed(BEN, { drive: SHARE })).toBe(true);
    expect(isServed(OTHER, { drive: SHARE })).toBe(false);
    known.albums = [album({ standings: { [BEN]: standingOf("removed") } }), known.albums[1]];
    expect(isServed(BEN, { drive: SHARE })).toBe(false);
  });

  it("gives a drive of an album put away twice when one of the records knows them", () => {
    const deleted = album({ admin: undefined, ...holder }, { isPutAway: true });
    const newsOwed = album({ standings: {} }, { isPutAway: true });
    const { known, isServed } = setUp([deleted, newsOwed]);
    const first = isServed(BEN, { drive: SHARE });
    known.albums = [newsOwed, deleted];
    expect([first, isServed(BEN, { drive: SHARE })]).toEqual([true, true]);
  });

  it("waits for every album's lists before it gives a drive of somebody unknown that one album names", () => {
    const names = album(holder, { drives: [SHARE, BENS_DRIVE], provenDrives: [SHARE] });
    const unread = album({ areListsRead: false }, { id: "unread", drives: [OTHER] });
    const { known, isServed } = setUp([names, unread]);
    expect(isServed(BEN, { drive: BENS_DRIVE })).toBe(false);
    expect(isServed(BEN, { drive: SHARE })).toBe(true);
    known.albums = [names, album({}, { id: "unread", drives: [OTHER] })];
    expect(isServed(BEN, { drive: BENS_DRIVE })).toBe(true);
  });

  it("keeps this phone's own drive under its own album, whatever another album lists", () => {
    const own = album(holder, { ownDrives: [SHARE] });
    const falseAlbum = album({ admin: OTHER }, { id: "false", drives: [SHARE] });
    const { isServed } = setUp([own, falseAlbum]);
    expect(isServed(BEN, { drive: SHARE })).toBe(true);
    expect(isServed(OTHER, { drive: SHARE })).toBe(false);
  });

  it("gives a drive whose holder is unknown to no stranger", () => {
    const { isServed } = setUp([album({}, { unknownHolders: [BENS_DRIVE] })]);
    expect(isServed(BEN, { drive: BENS_DRIVE })).toBe(false);
    expect(isServed(BEN, { drive: SHARE })).toBe(false);
  });

  it("still places the other drives when a list names something that is no key", () => {
    const { isServed } = setUp([album(holder, { drives: [BROKEN, SHARE] })]);
    expect(isServed(BEN, { drive: SHARE })).toBe(true);
    expect(isServed(BEN, { drive: OTHER })).toBe(false);
  });

  it("keeps a drive that left the lists under its album's rule", () => {
    const { known, isServed } = setUp([album(holder)]);
    isServed(BEN, { drive: BENS_DRIVE });
    known.placed.set(`disc:${BENS_DRIVE}`, BENS_DRIVE);
    known.albums = [album({}, { drives: [SHARE] })];
    expect(isServed(BEN, { drive: BENS_DRIVE })).toBe(false);
  });

  it("gives a removed person nothing of an album, also when they were added by key only", () => {
    const { known, isServed } = setUp([
      album({ standings: { [BEN]: standingOf("removed") } }, { drives: [SHARE, BENS_DRIVE] }),
    ]);
    known.holders.set(BENS_DRIVE, BEN);
    expect(isServed(BEN, { drive: BENS_DRIVE })).toBe(false);
    expect(isServed(BEN, { drive: SHARE })).toBe(false);
  });

  it("gives a removed person no drive that another album's header claims for a person who is in it", () => {
    const claimant = album(holder, { id: "claimant", drives: [BENS_DRIVE] });
    const { isServed } = setUp([
      album({ standings: { [BEN]: standingOf("removed") } }, { drives: [SHARE, BENS_DRIVE] }),
      claimant,
    ]);
    expect(isServed(BEN, { drive: BENS_DRIVE })).toBe(false);
    expect(isServed(BEN, { drive: SHARE })).toBe(false);
  });

  it("after a restart, gives a removed person nothing while a person who stays still gets the album", () => {
    const { isServed } = setUp([
      album({
        standings: { [BEN]: standingOf("removed"), [OTHER]: standingOf("inAlbum") },
      }),
    ]);
    expect(isServed(BEN, { drive: SHARE })).toBe(false);
    expect(isServed(BEN, { drive: BENS_DRIVE })).toBe(false);
    expect(isServed(OTHER, { drive: SHARE })).toBe(true);
  });
});

describe("when an answer may have changed", () => {
  it("closes nothing while the answers stay the same", () => {
    const { serving, closed, isServed } = setUp([album(holder)]);
    isServed(BEN, { drive: SHARE });
    serving.mayHaveChanged(BEN);
    vi.advanceTimersByTime(SERVING_SETTLE_MS);
    expect(closed).toEqual([]);
  });

  it("closes that person's connections once after a burst of changes", () => {
    const { known, serving, closed, isServed } = setUp([album({ areListsRead: false })]);
    isServed(BEN, { drive: SHARE });
    isServed(ADMIN, { drive: SHARE });
    known.albums = [album(holder)];
    for (let change = 0; change < 5; change++) {
      serving.mayHaveChanged();
      vi.advanceTimersByTime(SERVING_SETTLE_MS / 2);
    }
    vi.advanceTimersByTime(SERVING_SETTLE_MAX_MS);
    expect(closed).toEqual([BEN]);
  });

  it("does not wait for a burst that never ends", () => {
    const { known, serving, closed, isServed } = setUp([album(holder)]);
    isServed(BEN, { drive: SHARE });
    known.albums = [album({ standings: { [BEN]: standingOf("removed") } })];
    for (let waited = 0; waited <= SERVING_SETTLE_MAX_MS; waited += 100) {
      serving.mayHaveChanged();
      vi.advanceTimersByTime(100);
    }
    expect(closed).toEqual([BEN]);
  });

  it("closes a removed person's connections at once, and once", () => {
    const { known, serving, closed, isServed } = setUp([album(holder)]);
    isServed(BEN, { drive: SHARE });
    known.albums = [album({ standings: { [BEN]: standingOf("removed", { counter: 1 }) } })];
    serving.mayHaveChanged();
    serving.cutOffRemoved();
    expect(closed).toEqual([BEN]);
    vi.advanceTimersByTime(SERVING_SETTLE_MAX_MS);
    expect(closed).toEqual([BEN]);
  });

  it("goes by what is saved at that moment, with nothing in between", () => {
    const { known, serving, closed, isServed } = setUp([album(holder)]);
    expect(isServed(BEN, { drive: SHARE })).toBe(true);
    serving.cutOffRemoved();
    known.albums = [album({ standings: { [BEN]: standingOf("removed") } })];
    serving.cutOffRemoved();
    expect(closed).toEqual([BEN]);
    expect(isServed(BEN, { drive: SHARE })).toBe(false);
    known.albums = [album(holder)];
    expect(isServed(BEN, { drive: SHARE })).toBe(true);
  });

  it("sees a Remove that is saved while another person's connection closes", () => {
    const people = { [BEN]: standingOf("inAlbum"), [OTHER]: standingOf("inAlbum") };
    const { known, serving, closed, onClosed, isServed } = setUp([album({ standings: people })]);
    isServed(BEN, { drive: SHARE });
    isServed(OTHER, { drive: SHARE });
    known.albums = [album({ standings: { ...people, [BEN]: standingOf("removed") } })];
    onClosed.run = () => {
      const removed = { [BEN]: standingOf("removed"), [OTHER]: standingOf("removed") };
      known.albums = [album({ standings: removed })];
    };
    serving.cutOffRemoved();
    expect(closed).toEqual([BEN, OTHER]);
  });

  it("asks again for a person's computer after a word about another phone of theirs", () => {
    const whose = () => ({ person: BEN, isShutOut: false });
    const { known, serving, closed, isServed } = setUp([album({ whose })]);
    for (const device of ["phone", OTHER]) known.people.set(device, BEN);
    expect(isServed(OTHER, { drive: SHARE })).toBe(false);
    known.albums = [album({ ...holder, whose })];
    serving.mayHaveChanged("phone");
    vi.runAllTimers();
    expect(closed).toEqual([OTHER]);
  });

  it("cuts off nobody who was not removed, or who was given nothing of that album", () => {
    const other = album(holder, { id: "other", drives: [OTHER] });
    const { known, serving, closed, isServed } = setUp([album(holder), other]);
    isServed(BEN, { drive: OTHER });
    known.albums = [album({ standings: { [BEN]: standingOf("removed", { counter: 1 }) } }), other];
    serving.cutOffRemoved();
    known.albums = [album(holder), album({}, { id: "other", drives: [OTHER] })];
    serving.cutOffRemoved();
    expect(closed).toEqual([]);
  });

  it("closes nothing when the peer asked again and got the new answer", () => {
    const { known, serving, closed, isServed } = setUp([album()]);
    isServed(BEN, { drive: SHARE });
    known.albums = [album({ standings: { [BEN]: standingOf("lettingIn") } })];
    serving.mayHaveChanged(BEN);
    isServed(BEN, { drive: SHARE });
    vi.advanceTimersByTime(SERVING_SETTLE_MS);
    expect(closed).toEqual([]);
  });

  it("closes nothing for a person who is gone, or after closing", () => {
    const { known, serving, closed, isServed } = setUp([album()]);
    isServed(BEN, { drive: SHARE });
    isServed(ADMIN, { drive: SHARE });
    known.albums = [album({ admin: undefined, ...holder })];
    serving.forget(BEN);
    serving.mayHaveChanged(BEN);
    vi.advanceTimersByTime(SERVING_SETTLE_MS);
    serving.mayHaveChanged();
    serving.close();
    vi.advanceTimersByTime(SERVING_SETTLE_MAX_MS);
    expect(closed).toEqual([]);
  });
});

it("looks again at a person's computer when something changes for the person", () => {
  const MAC = "ee".repeat(32);
  const isMacs = (identity: string) => identity === MAC;
  const whose: AlbumServing["whose"] = (identity) => {
    return { person: isMacs(identity) ? BEN : identity, isShutOut: false };
  };
  const { known, serving, closed, isServed } = setUp([album({ ...holder, whose })]);
  known.people.set(MAC, BEN);
  expect(isServed(MAC, { drive: SHARE })).toBe(true);
  known.albums = [album({ standings: { [BEN]: standingOf("removed") }, whose })];
  serving.mayHaveChanged(BEN);
  vi.advanceTimersByTime(SERVING_SETTLE_MS);
  expect(closed).toEqual([MAC]);
});

it("looks again at a computer that was the person's before, when something changes for them", () => {
  const MAC = "ee".repeat(32);
  function whose(identity: string): Whose {
    const own = { person: identity, isShutOut: false };
    return identity === MAC ? { ...own, formerly: [BEN] } : own;
  }
  const mac = { [MAC]: standingOf("inAlbum") };
  const { known, serving, closed, isServed } = setUp([album({ standings: mac, whose })]);
  known.former.set(MAC, BEN);
  expect(isServed(MAC, { drive: SHARE })).toBe(true);
  known.albums = [album({ standings: { ...mac, [BEN]: standingOf("removed") }, whose })];
  serving.mayHaveChanged(BEN);
  vi.advanceTimersByTime(SERVING_SETTLE_MS);
  expect(closed).toEqual([MAC]);
});
