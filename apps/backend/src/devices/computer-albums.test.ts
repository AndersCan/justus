import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { GivenAlbum, NamedPerson } from "../membership/records";
import type { KnownDevices } from "./known-devices";
import {
  COUNT_LAG_MS,
  type ComputerAlbumMessage,
  type ComputerAlbums,
  createComputerAlbums,
  ROUND_SETTLE_MS,
  TAKE_AGAIN_MS,
} from "./computer-albums";
import {
  type GivenAlbums,
  givenAlbumsFromJson,
  givenAlbumsToJson,
  MAX_GIVEN_ALBUMS,
  NO_GIVEN_ALBUMS,
} from "./given-albums";

const PHONE = "a".repeat(64);
const MAC = "b".repeat(64);
const FRESH = "f".repeat(64);
/** A device that only takes a connection number, so the others get new ones. */
const DUMMY = "e".repeat(64);
const BEN = "c".repeat(64);
const GARDEN: GivenAlbum = {
  id: "garden",
  name: "Garden",
  shareKey: "1".repeat(64),
  admin: PHONE,
  keys: [],
  ownDrive: "3".repeat(64),
};
const BEACH: GivenAlbum = {
  id: "beach",
  name: "Beach",
  shareKey: "2".repeat(64),
  admin: BEN,
  keys: [],
  ownDrive: "4".repeat(64),
};

/** The computer gave its word to the phone. */
const knownOfMac: KnownDevices = {
  [PHONE]: {
    lists: [],
    shutOut: [],
    proofs: [],
    words: {
      [MAC]: {
        signed: { text: "", publicKey: MAC, signature: "" },
        said: { v: 1, person: PHONE, from: MAC, counter: 1 },
      },
    },
  },
};

interface Device {
  albums: ComputerAlbums;
  sent: ComputerAlbumMessage[];
  saved(): GivenAlbums;
  /** How many times the device was told that a computer changed. */
  changes(): number;
  taken: string[];
  letGo: string[];
  /** What the phone said its person is called. */
  named: NamedPerson[];
}

/** Whose the computer is. */
let phoneIdentity: string;
let devices: Map<string, Device>;
let owned: Set<string>;
let phoneAlbums: GivenAlbum[];
let phonePeople: { name: string; friends: NamedPerson[] };
let connected: string[];
let opens: boolean;
let isDiskFull: boolean;
/** The phone's list with the computer on it reached the computer. */
let isListed: boolean;
/** An album that never opens. */
let broken: string | undefined;
/** Each album takes until then to open. */
let isOpened: Promise<void>;

function deviceOf(own: string): Device {
  let kept: GivenAlbums = NO_GIVEN_ALBUMS;
  const sent: ComputerAlbumMessage[] = [];
  const taken: string[] = [];
  const letGo: string[] = [];
  const named: NamedPerson[] = [];
  let changes = 0;
  const albums = createComputerAlbums({
    ownIdentity: () => own,
    devices: {
      trusted: () => knownOfMac,
      whose(identity) {
        if (identity !== MAC || !isListed) return { person: identity, isShutOut: false };
        return { person: phoneIdentity, isShutOut: !owned.has(MAC) };
      },
    },
    computers: () => [...owned],
    connections: () => {
      if (!connected.includes(own)) return [];
      const others = connected.filter((each) => each !== own);
      return others.map((identity) => ({ conn: connected.indexOf(identity), identity }));
    },
    provenIdentity: (conn) => Promise.resolve(connected[conn]),
    send(conn, message) {
      sent.push(message);
      const to = connected[conn];
      // As it arrives: only the text goes over.
      const arrived: ComputerAlbumMessage = JSON.parse(JSON.stringify(message));
      if (to)
        void devices.get(to)?.albums.hear(arrived, { conn: connected.indexOf(own), sender: own });
      return true;
    },
    kept: {
      load: () => kept,
      save(now) {
        if (isDiskFull) throw new Error("no space left on device");
        kept = now;
      },
    },
    albums: () => (own === PHONE ? phoneAlbums : []),
    people: () => phonePeople,
    personNamed: (person) => named.push(person),
    async take({ id }) {
      taken.push(id);
      await isOpened;
      return opens && id !== broken;
    },
    letGo({ id }) {
      letGo.push(id);
      return Promise.resolve(true);
    },
    newPhone: {
      isHere: () => own === FRESH && isBack,
      isGiver: (identity) => identity === MAC && own === FRESH && isBack,
      isTheirs: (identity) => own === MAC && identity === FRESH && isBack,
      mayNotDelete: (identity) => identity === FRESH && isBanned,
      personName: () => "Anders",
      friendsCame(friends) {
        cameBack = [...friends];
        return Promise.resolve();
      },
    },
    changed() {
      changes += 1;
    },
    now: () => Date.now(),
    log() {},
  });
  const device = { albums, sent, taken, letGo, named, saved: () => kept, changes: () => changes };
  devices.set(own, device);
  albums.start();
  return device;
}

/** The computer named the new phone, and nobody refused it. */
let isBack: boolean;
/** Nothing the new phone says may make anybody delete anything. */
let isBanned: boolean;
/** The friends the new phone got. */
let cameBack: NamedPerson[];
let phone: Device;
let mac: Device;

beforeEach(() => {
  vi.useFakeTimers();
  phoneIdentity = PHONE;
  isBack = true;
  isBanned = false;
  cameBack = [];
  devices = new Map();
  owned = new Set([MAC]);
  phoneAlbums = [GARDEN, BEACH];
  phonePeople = { name: "Anders", friends: [] };
  connected = [PHONE, MAC, BEN];
  opens = true;
  isDiskFull = false;
  isListed = true;
  broken = undefined;
  isOpened = Promise.resolve();
  phone = deviceOf(PHONE);
  mac = deviceOf(MAC);
});

afterEach(() => {
  for (const { albums } of devices.values()) albums.close();
  vi.useRealTimers();
});

async function roundsPass(): Promise<void> {
  await vi.advanceTimersByTimeAsync(ROUND_SETTLE_MS * 4);
}

describe("computer albums", () => {
  it("gives the computer each album once, and a later one when it comes", async () => {
    phoneAlbums = [GARDEN];
    await roundsPass();
    expect(mac.taken).toEqual(["garden"]);
    phoneAlbums = [GARDEN, BEACH];
    phone.albums.mayTellMore();
    await roundsPass();
    expect(mac.taken).toEqual(["garden", "beach"]);
    expect(phone.sent.filter(({ kind }) => kind === "yourAlbum")).toHaveLength(2);
  });

  it("opens a few albums at a time, and all in the end", async () => {
    phoneAlbums = Array.from({ length: 11 }, (_, at) => {
      return { ...GARDEN, id: `album-${at}`, shareKey: at.toString(16).padStart(64, "0") };
    });
    let open = () => {};
    isOpened = new Promise<void>((resolve) => {
      open = resolve;
    });
    await roundsPass();
    expect(mac.taken).toHaveLength(4);
    open();
    await roundsPass();
    expect(new Set(mac.taken).size).toBe(11);
  });

  it("gives nothing to somebody else, or to a computer that was shut out", async () => {
    owned.delete(MAC);
    const ben = deviceOf(BEN);
    await roundsPass();
    expect(phone.sent).toEqual([]);
    expect([...mac.taken, ...ben.taken]).toEqual([]);
  });

  it("takes albums only from the phone of its person", async () => {
    connected = [MAC, BEN];
    await mac.albums.hear(
      { kind: "yourAlbum", album: GARDEN },
      { conn: connected.indexOf(BEN), sender: BEN },
    );
    await mac.albums.hear(
      { kind: "yourAlbumGone", id: GARDEN.id, shareKey: GARDEN.shareKey },
      { conn: connected.indexOf(BEN), sender: BEN },
    );
    await roundsPass();
    expect([...mac.taken, ...mac.letGo]).toEqual([]);
  });

  it("takes what the phone said before its list came, and nothing of anybody else", async () => {
    isListed = false;
    connected = [];
    await mac.albums.hear(
      { kind: "yourAlbum", album: BEACH },
      { conn: connected.indexOf(BEN), sender: BEN },
    );
    await mac.albums.hear(
      { kind: "yourAlbum", album: GARDEN },
      { conn: connected.indexOf(PHONE), sender: PHONE },
    );
    await roundsPass();
    expect(mac.taken).toEqual([]);
    isListed = true;
    mac.albums.mayTellMore();
    await roundsPass();
    expect(mac.taken).toEqual(["garden"]);
  });

  it("tries an album again that could not be opened", async () => {
    phoneAlbums = [GARDEN];
    opens = false;
    await roundsPass();
    expect(mac.taken).toEqual(["garden"]);
    opens = true;
    await vi.advanceTimersByTimeAsync(TAKE_AGAIN_MS);
    expect(mac.taken).toEqual(["garden", "garden"]);
    await vi.advanceTimersByTimeAsync(TAKE_AGAIN_MS * 2);
    expect(mac.taken).toEqual(["garden", "garden"]);
  });

  it("goes on with the other albums when some cannot be opened", async () => {
    const many = Array.from({ length: 6 }, (_none, index) => {
      return { ...GARDEN, id: `album-${index}`, shareKey: String(index).repeat(64) };
    });
    phoneAlbums = many;
    broken = "album-0";
    await roundsPass();
    expect(mac.taken).toEqual(many.map(({ id }) => id));
  });

  it("does not say that an album is gone which is there again under another id", async () => {
    await roundsPass();
    connected = [];
    phoneAlbums = [{ ...GARDEN, id: "garden-again" }, BEACH];
    phone.albums.albumGone(GARDEN);
    await roundsPass();
    connected = [PHONE, MAC];
    phone.albums.mayTellMore();
    await roundsPass();
    expect(mac.letGo).toEqual([]);
    expect(mac.taken).toEqual(["garden", "beach", "garden-again"]);
  });

  it("says that an album is gone which was left, joined again and left again", async () => {
    const again = { ...GARDEN, id: "garden-again" };
    phoneAlbums = [BEACH];
    phone.albums.albumGone(GARDEN);
    phoneAlbums = [again, BEACH];
    phone.albums.mayTellMore();
    await roundsPass();
    phoneAlbums = [BEACH];
    phone.albums.albumGone(again);
    await roundsPass();
    expect(mac.letGo).toEqual(["garden-again"]);
  });

  it("tells the phone how much is left, also an album it said nothing about", async () => {
    await roundsPass();
    expect(phone.albums.progressOf(MAC)).toEqual({ photosLeft: 0, albumsLeft: 2 });
    mac.albums.counted(GARDEN.id, { photosLeft: 42, photosKnown: 42, isListed: true });
    await roundsPass();
    expect(phone.albums.progressOf(MAC)).toEqual({ photosLeft: 42, albumsLeft: 1 });
  });

  it("tells the phone how many originals it does not fetch again, and when it has them again", async () => {
    await roundsPass();
    mac.albums.counted(GARDEN.id, { photosLeft: 0, photosKnown: 0, isListed: true });
    mac.albums.counted(BEACH.id, { photosLeft: 0, photosKnown: 0, isListed: true });
    await roundsPass();
    mac.albums.counted(GARDEN.id, { photosLeft: 0, notKept: 3, photosKnown: 3, isListed: true });
    await roundsPass();
    expect(phone.albums.progressOf(MAC)).toEqual({ photosLeft: 0, albumsLeft: 0, notKept: 3 });
    mac.albums.counted(GARDEN.id, { photosLeft: 0, photosKnown: 3, isListed: true });
    await roundsPass();
    expect(phone.albums.progressOf(MAC)).toEqual({ photosLeft: 0, albumsLeft: 0 });
  });

  it("keeps no more counts of a computer than a person has albums, whatever it sends", async () => {
    await roundsPass();
    function say(id: string) {
      return phone.albums.hear(
        { kind: "albumKept", id, photosLeft: 7 },
        { conn: connected.indexOf(MAC), sender: MAC },
      );
    }
    const madeUp = Array.from({ length: MAX_GIVEN_ALBUMS + 50 }, (_each, at) => `made up ${at}`);
    await Promise.all(madeUp.map(say));
    await say(GARDEN.id);
    expect(Object.keys(phone.saved().photosLeft[MAC] ?? {})).toHaveLength(MAX_GIVEN_ALBUMS);
    expect(phone.albums.progressOf(MAC)).toEqual({ photosLeft: 7, albumsLeft: 1 });
  });

  it("keeps an album the phone does not name any more, until it says that it is gone", async () => {
    await roundsPass();
    phoneAlbums = [BEACH];
    phone.albums.mayTellMore();
    await roundsPass();
    expect(mac.letGo).toEqual([]);
    connected = [];
    phone.albums.albumGone(GARDEN);
    await roundsPass();
    expect(mac.letGo).toEqual([]);
    connected = [PHONE, MAC];
    phone.albums.mayTellMore();
    await roundsPass();
    expect(mac.letGo).toEqual(["garden"]);
    expect(phone.saved().gone).toEqual([]);
    expect(mac.saved().given.map(({ id }) => id)).toEqual(["beach"]);
  });

  it("keeps the person's friends, also when the phone lost its list", async () => {
    const ben = { identity: BEN, name: "Ben" };
    const kari = { identity: "d".repeat(64), name: "Kari" };
    phonePeople = { name: "Anders", friends: [ben, kari] };
    await roundsPass();
    expect(mac.saved().friends).toEqual([ben, kari]);
    expect(mac.named).toEqual([{ identity: PHONE, name: "Anders" }]);

    phonePeople = { name: "Anders J", friends: [{ ...ben, name: "Benny" }] };
    phone.albums.mayTellMore();
    await roundsPass();
    expect(mac.saved().friends).toEqual([kari, { ...ben, name: "Benny" }]);
    expect(mac.named.at(-1)?.name).toBe("Anders J");
  });

  it("forgets a friend the person removed, also while the computer was off, until they are added again", async () => {
    const kari = { identity: "d".repeat(64), name: "Kari" };
    phonePeople.friends = [kari];
    await roundsPass();
    connected = [PHONE];
    phonePeople.friends = [];
    phone.albums.friendGone(kari);
    await roundsPass();
    expect(mac.saved().friends).toEqual([kari]);
    connected = [PHONE, MAC];
    phone.albums.mayTellMore();
    await roundsPass();
    expect(mac.saved().friends).toEqual([]);

    phonePeople.friends = [kari];
    phone.albums.mayTellMore();
    await roundsPass();
    expect(mac.saved().friends).toEqual([kari]);
  });

  it("does not forget a friend who was added again when the phone loses its list later", async () => {
    const kari = { identity: "d".repeat(64), name: "Kari" };
    phone.albums.friendGone(kari);
    phonePeople.friends = [kari];
    await roundsPass();
    phonePeople.friends = [];
    phone.albums.mayTellMore();
    await roundsPass();
    expect(mac.saved().friends).toEqual([kari]);
  });

  it("takes friends only from the phone of its person, and in the order it named them", async () => {
    const kari = { identity: "d".repeat(64), name: "Kari" };
    connected = [];
    isListed = false;
    const named = { kind: "yourPeople" as const, name: "Anders", friends: [kari], removed: [] };
    await mac.albums.hear({ ...named, name: "Ben" }, { conn: connected.indexOf(BEN), sender: BEN });
    await mac.albums.hear(named, { conn: connected.indexOf(PHONE), sender: PHONE });
    isListed = true;
    // Before the round that takes what was said earlier.
    const newer = { ...named, friends: [], removed: [kari.identity] };
    await mac.albums.hear(newer, { conn: connected.indexOf(PHONE), sender: PHONE });
    await roundsPass();
    expect(mac.saved().friends).toEqual([]);
    expect(mac.named).toEqual([
      { identity: PHONE, name: "Anders" },
      { identity: PHONE, name: "Anders" },
    ]);

    owned.delete(MAC);
    await mac.albums.hear(named, { conn: connected.indexOf(PHONE), sender: PHONE });
    expect(mac.saved().friends).toEqual([]);
  });

  it("goes on with a full disk, and saves with the next change", async () => {
    await roundsPass();
    isDiskFull = true;
    expect(() => phone.albums.albumGone(GARDEN)).not.toThrow();
    isDiskFull = false;
    connected = [];
    phone.albums.albumGone(BEACH);
    expect(phone.saved().gone.map(({ id }) => id)).toEqual(["garden", "beach"]);
  });

  it("reads its file back as it was", async () => {
    phonePeople.friends = [{ identity: BEN, name: "Ben" }];
    phone.albums.friendGone({ identity: "d".repeat(64) });
    await roundsPass();
    mac.albums.counted(GARDEN.id, { photosLeft: 3, photosKnown: 3, isListed: true });
    phone.albums.albumGone(BEACH);
    connected = [];
    for (const { saved } of [phone, mac]) {
      const file: unknown = JSON.parse(JSON.stringify(givenAlbumsToJson(saved())));
      expect(givenAlbumsFromJson(file)).toEqual(saved());
    }
    expect(givenAlbumsFromJson({ version: 2 })).toBeUndefined();
  });
});

/** What the phone says of the computer's count of the album. */
function gardenOnMac() {
  return phone.albums.albumsOf(MAC).find(({ id }) => id === GARDEN.id);
}

function countsSentByMac(): number {
  return mac.sent.filter(({ kind }) => kind === "albumKept").length;
}

interface MacCount {
  left: number;
  known: number;
}

let lastCount: MacCount;

/** The computer counts the album, and the phone hears it. */
async function macCounts(options: MacCount): Promise<number> {
  const { left, known } = options;
  lastCount = options;
  mac.albums.counted(GARDEN.id, { photosLeft: left, photosKnown: known, isListed: true });
  await vi.advanceTimersByTimeAsync(ROUND_SETTLE_MS);
  return Date.now();
}

/** The two connect again, and the computer says what it counted before. */
async function connectsAgain(): Promise<number> {
  const { left, known } = lastCount;
  connected = [DUMMY, PHONE, MAC, BEN];
  mac.albums.counted(GARDEN.id, { photosLeft: left, photosKnown: known, isListed: true });
  mac.albums.mayTellMore();
  await vi.advanceTimersByTimeAsync(ROUND_SETTLE_MS);
  return Date.now();
}

describe("how far the phone trusts a computer's count", () => {
  it("lists each album it gives, and says nothing sure of a count until the computer caught up", async () => {
    expect(phone.albums.albumsOf(MAC)).toEqual([{ id: GARDEN.id }, { id: BEACH.id }]);
    mac.albums.counted(GARDEN.id, { photosLeft: 42, notKept: 3, photosKnown: 45, isListed: true });
    await vi.advanceTimersByTimeAsync(ROUND_SETTLE_MS);
    const heardAt = Date.now();
    expect(gardenOnMac()).toEqual({ id: GARDEN.id, photosLeft: 42, notKept: 3 });
    const changes = phone.changes();
    await vi.advanceTimersByTimeAsync(COUNT_LAG_MS);
    const settled = { photosLeft: 42, notKept: 3, coversUntil: heardAt, isNow: true };
    expect(phone.albums.albumsOf(MAC)).toEqual([{ id: GARDEN.id, ...settled }, { id: BEACH.id }]);
    expect(phone.changes()).toBe(changes + 1);
  });

  it("hears a count again after any change in the album, also when it ends as it was", async () => {
    await macCounts({ left: 0, known: 5 });
    await macCounts({ left: 0, known: 5 });
    expect(countsSentByMac()).toBe(1);
    await macCounts({ left: 0, known: 6 });
    expect(countsSentByMac()).toBe(2);
    // One was deleted and one added, and that one was saved before the phone was told.
    mac.albums.counted(GARDEN.id, { photosLeft: 1, photosKnown: 6, isListed: true });
    await macCounts({ left: 0, known: 6 });
    expect(countsSentByMac()).toBe(3);
  });

  it("trusts a later count only once it settled, as it can be read long after it came", async () => {
    const before = await macCounts({ left: 0, known: 5 });
    await vi.advanceTimersByTimeAsync(2 * COUNT_LAG_MS);
    const heardAt = await macCounts({ left: 0, known: 6 });
    expect(gardenOnMac()).toMatchObject({ coversUntil: before, isNow: true });
    await vi.advanceTimersByTimeAsync(COUNT_LAG_MS);
    expect(gardenOnMac()).toMatchObject({ coversUntil: heardAt, isNow: true });
  });

  it("has no earlier count with a photo that was added after the clock was set back", async () => {
    await macCounts({ left: 0, known: 5 });
    await vi.advanceTimersByTimeAsync(COUNT_LAG_MS);
    await macCounts({ left: 0, known: 6 });
    const addedAt = Date.now() - 3_600_000;
    vi.setSystemTime(addedAt);
    phone.albums.added(GARDEN.id, { addedAt });
    expect(gardenOnMac()?.coversUntil).toBe(addedAt - 1);
    await vi.advanceTimersByTimeAsync(3_600_000 + 2 * COUNT_LAG_MS);
    expect(gardenOnMac()?.coversUntil).toBe(addedAt - 1);
  });

  it("takes no count of a new connection before the computer caught up, also not the second", async () => {
    const before = await macCounts({ left: 0, known: 5 });
    await vi.advanceTimersByTimeAsync(COUNT_LAG_MS);
    await connectsAgain();
    expect(gardenOnMac()).toEqual({
      id: GARDEN.id,
      photosLeft: 0,
      coversUntil: before,
    });
    const second = await macCounts({ left: 0, known: 6 });
    expect(gardenOnMac()).toEqual({
      id: GARDEN.id,
      photosLeft: 0,
      coversUntil: before,
    });
    await vi.advanceTimersByTimeAsync(COUNT_LAG_MS);
    expect(gardenOnMac()).toMatchObject({ coversUntil: second, isNow: true });
  });

  it("hears nothing on a new connection before the computer listed the album again", async () => {
    await macCounts({ left: 0, known: 5 });
    await vi.advanceTimersByTimeAsync(COUNT_LAG_MS);
    connected = [DUMMY, PHONE, MAC, BEN];
    mac.albums.mayTellMore();
    // One photo landed: that says nothing of what the phone added since.
    mac.albums.counted(GARDEN.id, { photosLeft: 0, photosKnown: 6 });
    await vi.advanceTimersByTimeAsync(COUNT_LAG_MS + ROUND_SETTLE_MS);
    expect(countsSentByMac()).toBe(1);
    expect(gardenOnMac()?.isNow).toBeUndefined();
    mac.albums.counted(GARDEN.id, { photosLeft: 0, photosKnown: 6, isListed: true });
    await vi.advanceTimersByTimeAsync(ROUND_SETTLE_MS);
    expect(countsSentByMac()).toBe(2);
  });

  it("takes no count for a video that was still written then", async () => {
    const startedAt = Date.now();
    await macCounts({ left: 0, known: 5 });
    await vi.advanceTimersByTimeAsync(COUNT_LAG_MS);
    phone.albums.added(GARDEN.id, { addedAt: startedAt });
    expect(gardenOnMac()?.coversUntil).toBe(startedAt - 1);
    const heardAt = await macCounts({ left: 0, known: 6 });
    await vi.advanceTimersByTimeAsync(COUNT_LAG_MS);
    expect(gardenOnMac()?.coversUntil).toBe(heardAt);
  });

  it("is not with a photo that was added while the computer listed other albums for 30 seconds", async () => {
    await macCounts({ left: 0, known: 5 });
    await vi.advanceTimersByTimeAsync(COUNT_LAG_MS);
    const addedAt = Date.now();
    phone.albums.added(GARDEN.id, { addedAt });
    function isCounted(): boolean {
      return (gardenOnMac()?.coversUntil ?? 0) >= addedAt;
    }
    // An older photo was saved: that count is without the new one.
    await vi.advanceTimersByTimeAsync(5_000);
    await macCounts({ left: 1, known: 5 });
    await macCounts({ left: 0, known: 5 });
    await vi.advanceTimersByTimeAsync(25_000);
    expect(isCounted()).toBe(false);
    await macCounts({ left: 0, known: 6 });
    await vi.advanceTimersByTimeAsync(COUNT_LAG_MS - 1_000);
    expect(isCounted()).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(isCounted()).toBe(true);
  });

  it("knows after a start only that what was added since is not counted", async () => {
    const addedAt = Date.now();
    phone.albums.added(GARDEN.id, { addedAt });
    phone.albums.added(GARDEN.id, { addedAt: addedAt + 5 });
    await macCounts({ left: 0, known: 5 });
    expect(gardenOnMac()).toEqual({ id: GARDEN.id, photosLeft: 0, uncountedFrom: addedAt });
  });

  it("waits again when the app was asleep, as a newer count can be there", async () => {
    await macCounts({ left: 0, known: 5 });
    vi.setSystemTime(Date.now() + 2 * COUNT_LAG_MS);
    await vi.advanceTimersByTimeAsync(COUNT_LAG_MS);
    expect(gardenOnMac()?.coversUntil).toBeUndefined();
    await vi.advanceTimersByTimeAsync(COUNT_LAG_MS);
    expect(gardenOnMac()?.isNow).toBe(true);
  });

  it("forgets a count that did not settle before the two lost each other", async () => {
    const before = await macCounts({ left: 0, known: 5 });
    await vi.advanceTimersByTimeAsync(COUNT_LAG_MS);
    await connectsAgain();
    connected = [];
    await vi.advanceTimersByTimeAsync(COUNT_LAG_MS);
    expect(gardenOnMac()).toEqual({
      id: GARDEN.id,
      photosLeft: 0,
      coversUntil: before,
    });
  });

  it("keeps a count about an album it does not give, and lists none", async () => {
    mac.albums.counted("made up", { photosLeft: 7, photosKnown: 7, isListed: true });
    await roundsPass();
    expect(phone.saved().photosLeft[MAC]?.["made up"]).toBe(7);
    expect(phone.albums.albumsOf(MAC)).toEqual([{ id: GARDEN.id }, { id: BEACH.id }]);
  });
});

describe("a new phone, with the lost one off", () => {
  let fresh: Device;

  beforeEach(async () => {
    phonePeople = { name: "Anders", friends: [{ identity: "9".repeat(64), name: "Maya" }] };
    phone.albums.mayTellMore();
    await roundsPass();
    connected = [MAC, FRESH];
    fresh = deviceOf(FRESH);
  });

  it("gets every album and the friends from the computer", async () => {
    mac.albums.mayTellMore();
    await roundsPass();
    expect(fresh.taken.toSorted()).toEqual([GARDEN.id, BEACH.id].toSorted());
    expect(cameBack.map(({ name }) => name)).toEqual(["Maya"]);
  });

  it("gets them again when it only hears now that it was named", async () => {
    const conn = connected.indexOf(FRESH);
    const { albums } = fresh;
    // What the computer says before does not count there.
    devices.delete(FRESH);
    mac.albums.mayTellMore();
    await roundsPass();
    devices.set(FRESH, fresh);
    mac.albums.mayTellMore();
    await roundsPass();
    expect(albums.given()).toEqual([]);
    mac.albums.tellAgain(conn);
    await roundsPass();
    expect(fresh.taken.toSorted()).toEqual([GARDEN.id, BEACH.id].toSorted());
  });

  it("gets nothing when it was refused, and is not listened to", async () => {
    isBack = false;
    mac.albums.mayTellMore();
    await roundsPass();
    const { id, shareKey } = GARDEN;
    await mac.albums.hear(
      { kind: "yourAlbumGone", id, shareKey },
      { conn: connected.indexOf(FRESH), sender: FRESH },
    );
    expect([fresh.taken, mac.letGo]).toEqual([[], []]);
  });

  it("does not get an album back that its person left on it", async () => {
    mac.albums.mayTellMore();
    await roundsPass();
    fresh.albums.albumGone(GARDEN);
    const before = fresh.taken.length;
    // Something changed in it, so the computer says it again.
    const album = { ...GARDEN, name: "Garden 2" };
    await fresh.albums.hear(
      { kind: "yourAlbum", album },
      { conn: connected.indexOf(MAC), sender: MAC },
    );
    await roundsPass();
    expect(fresh.taken).toHaveLength(before);
  });

  it("cannot make the computer let an album go before it may", async () => {
    // The new phone speaks for the person now.
    phoneIdentity = FRESH;
    const { id, shareKey } = GARDEN;
    const gone = { kind: "yourAlbumGone", id, shareKey } as const;
    isBanned = true;
    await mac.albums.hear(gone, { conn: connected.indexOf(FRESH), sender: FRESH });
    expect(mac.letGo).toEqual([]);
    isBanned = false;
    await mac.albums.hear(gone, { conn: connected.indexOf(FRESH), sender: FRESH });
    expect(mac.letGo).toEqual([id]);
  });
});
