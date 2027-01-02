import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { GivenAlbum, NamedPerson, ReadTo } from "../membership/records";
import type { KnownDevices } from "./known-devices";
import {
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

function deviceOf(own: string, saved: GivenAlbums = NO_GIVEN_ALBUMS): Device {
  let kept: GivenAlbums = saved;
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
    mac.albums.counted(GARDEN.id, { photosLeft: 42, isListed: true });
    await roundsPass();
    expect(phone.albums.progressOf(MAC)).toEqual({ photosLeft: 42, albumsLeft: 1 });
  });

  it("tells the phone how many originals it does not fetch again, and when it has them again", async () => {
    await roundsPass();
    mac.albums.counted(GARDEN.id, { photosLeft: 0, isListed: true });
    mac.albums.counted(BEACH.id, { photosLeft: 0, isListed: true });
    await roundsPass();
    mac.albums.counted(GARDEN.id, { photosLeft: 0, notKept: 3, isListed: true });
    await roundsPass();
    expect(phone.albums.progressOf(MAC)).toEqual({ photosLeft: 0, albumsLeft: 0, notKept: 3 });
    mac.albums.counted(GARDEN.id, { photosLeft: 0, isListed: true });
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
    mac.albums.counted(GARDEN.id, { photosLeft: 3, isListed: true });
    phone.albums.albumGone(BEACH);
    connected = [];
    for (const { saved } of [phone, mac]) {
      const file: unknown = JSON.parse(JSON.stringify(givenAlbumsToJson(saved())));
      expect(givenAlbumsFromJson(file)).toEqual(saved());
    }
    expect(givenAlbumsFromJson({ version: 2 })).toBeUndefined();
  });
});

/** What the phone says of the computer's count of the garden. */
function gardenOnMac() {
  return phone.albums.albumsOf(MAC).find(({ id }) => id === GARDEN.id);
}

function countsSentByMac(): number {
  return mac.sent.filter(({ kind }) => kind === "albumKept").length;
}

/** The phone's own drive of the garden, and a count made from it up to `length`. */
function readToOf(length: number): ReadTo {
  return { drive: GARDEN.ownDrive, length };
}

interface MacCount {
  left: number;
  readTo?: ReadTo;
}

/** The computer counts the garden, and the phone hears it. */
async function macCounts(options: MacCount): Promise<void> {
  const { left, readTo } = options;
  mac.albums.counted(GARDEN.id, { photosLeft: left, readTo, isListed: true });
  await vi.advanceTimersByTimeAsync(ROUND_SETTLE_MS);
}

/** The saved file of a device, written and read back as the phone does it. */
function savedOf(device: Device): GivenAlbums {
  const file: unknown = JSON.parse(JSON.stringify(givenAlbumsToJson(device.saved())));
  const read = givenAlbumsFromJson(file);
  if (read === undefined) throw new Error("the saved file does not read back");
  return read;
}

/** The phone restarts over the same saved file. */
function restartPhone(): void {
  const saved = savedOf(phone);
  phone.albums.close();
  phone = deviceOf(PHONE, saved);
}

describe("what the phone keeps of a computer's count", () => {
  it("gives a count with its readTo at once, and only the id of an album without a count", async () => {
    mac.albums.counted(GARDEN.id, {
      photosLeft: 2,
      notKept: 3,
      readTo: readToOf(6),
      isListed: true,
    });
    await vi.advanceTimersByTimeAsync(ROUND_SETTLE_MS);
    expect(phone.albums.albumsOf(MAC)).toEqual([
      { id: GARDEN.id, photosLeft: 2, notKept: 3, readTo: 6, isNow: true },
      { id: BEACH.id },
    ]);
  });

  it("sends a count again when only its readTo changed, and not when nothing did", async () => {
    await macCounts({ left: 0, readTo: readToOf(5) });
    await macCounts({ left: 0, readTo: readToOf(5) });
    expect(countsSentByMac()).toBe(1);
    await macCounts({ left: 0, readTo: readToOf(6) });
    expect(countsSentByMac()).toBe(2);
    expect(mac.sent.at(-1)).toEqual({
      kind: "albumKept",
      id: GARDEN.id,
      photosLeft: 0,
      readTo: readToOf(6),
    });
  });

  it("keeps the readTo of a count until a count with a longer one comes, also when the phone wrote on", async () => {
    await macCounts({ left: 0, readTo: readToOf(5) });
    // The phone wrote version 6 while the computer listed: nothing the phone does moves the count.
    await roundsPass();
    expect(gardenOnMac()).toEqual({ id: GARDEN.id, photosLeft: 0, readTo: 5, isNow: true });
    await macCounts({ left: 0, readTo: readToOf(6) });
    expect(gardenOnMac()).toEqual({ id: GARDEN.id, photosLeft: 0, readTo: 6, isNow: true });
  });

  it("reads a count made from another drive than the album's own as readTo 0", async () => {
    await macCounts({ left: 0, readTo: readToOf(4) });
    expect(gardenOnMac()).toEqual({ id: GARDEN.id, photosLeft: 0, readTo: 4, isNow: true });
    // The album got a new drive: the count is of the old one.
    phoneAlbums = [{ ...GARDEN, ownDrive: "6".repeat(64) }, BEACH];
    expect(gardenOnMac()).toEqual({ id: GARDEN.id, photosLeft: 0, readTo: 0, isNow: true });
  });

  it("has no readTo after a count without one, as v2.0.0 sends, also in the saved file", async () => {
    await macCounts({ left: 2, readTo: readToOf(5) });
    await macCounts({ left: 1 });
    expect(gardenOnMac()).toEqual({ id: GARDEN.id, photosLeft: 1, isOld: true, isNow: true });
    expect(savedOf(phone).readTo[MAC]?.[GARDEN.id]).toBeUndefined();
    connected = [PHONE];
    expect(gardenOnMac()).toEqual({ id: GARDEN.id, photosLeft: 1, isOld: true });
    // It can be updated by now.
    restartPhone();
    expect(gardenOnMac()).toEqual({ id: GARDEN.id, photosLeft: 1 });
  });

  it("keeps readTo and photosLeft of a computer that is off after the phone restarts, and says it is not now", async () => {
    await macCounts({ left: 3, readTo: readToOf(6) });
    connected = [PHONE];
    restartPhone();
    expect(gardenOnMac()).toEqual({ id: GARDEN.id, photosLeft: 3, readTo: 6 });
  });

  it("says a count is not now on a new connection until the computer listed the album there, then says it once", async () => {
    await macCounts({ left: 0, readTo: readToOf(5) });
    const changes = phone.changes();
    // The connection numbers change: the computer is on another one, and nothing in the album changed.
    connected = [DUMMY, PHONE, MAC, BEN];
    mac.albums.counted(GARDEN.id, { photosLeft: 0, readTo: readToOf(5) });
    await roundsPass();
    expect(countsSentByMac()).toBe(1);
    expect(gardenOnMac()).toEqual({ id: GARDEN.id, photosLeft: 0, readTo: 5 });
    mac.albums.counted(GARDEN.id, { photosLeft: 0, readTo: readToOf(5), isListed: true });
    await roundsPass();
    expect(countsSentByMac()).toBe(2);
    expect(gardenOnMac()).toEqual({ id: GARDEN.id, photosLeft: 0, readTo: 5, isNow: true });
    expect(phone.changes()).toBe(changes + 1);
  });

  it("keeps a count about an album it does not give, and lists none", async () => {
    mac.albums.counted("made up", { photosLeft: 7, isListed: true });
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

describe("an album switched off on a computer", () => {
  it("leaves the off album out of what is left, and says how many are off", async () => {
    await roundsPass();
    mac.albums.counted(GARDEN.id, { photosLeft: 5, notKept: 3, isOff: true, isListed: true });
    mac.albums.counted(BEACH.id, { photosLeft: 2, isListed: true });
    await roundsPass();
    expect(phone.albums.progressOf(MAC)).toEqual({ photosLeft: 2, albumsLeft: 0, albumsOff: 1 });
  });

  it("says isOff on that album only", async () => {
    await roundsPass();
    mac.albums.counted(GARDEN.id, { photosLeft: 5, isOff: true, isListed: true });
    mac.albums.counted(BEACH.id, { photosLeft: 2, isListed: true });
    await roundsPass();
    expect(gardenOnMac()).toMatchObject({ id: GARDEN.id, photosLeft: 5, isOff: true });
    expect(phone.albums.albumsOf(MAC).find(({ id }) => id === BEACH.id)).not.toHaveProperty(
      "isOff",
    );
  });

  it("tells the phone it is off also when the album was never listed on that connection", async () => {
    await roundsPass();
    mac.albums.counted(GARDEN.id, { photosLeft: 0, isOff: true });
    await roundsPass();
    expect(mac.sent.at(-1)).toEqual({
      kind: "albumKept",
      id: GARDEN.id,
      photosLeft: 0,
      isOff: true,
    });
    expect(phone.saved().off[MAC]?.[GARDEN.id]).toBe(true);
  });

  it("has no isOff once it is switched on again", async () => {
    await roundsPass();
    mac.albums.counted(GARDEN.id, { photosLeft: 0, isOff: true, isListed: true });
    mac.albums.counted(BEACH.id, { photosLeft: 0, isListed: true });
    await roundsPass();
    mac.albums.counted(GARDEN.id, { photosLeft: 0, isListed: true });
    await roundsPass();
    expect(mac.sent.at(-1)).not.toHaveProperty("isOff");
    expect(phone.saved().off[MAC]?.[GARDEN.id]).toBeUndefined();
    expect(phone.albums.progressOf(MAC)).toEqual({ photosLeft: 0, albumsLeft: 0 });
  });
});
