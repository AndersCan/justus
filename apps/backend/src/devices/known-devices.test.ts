import { beforeEach, describe, expect, it } from "vite-plus/test";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../../test/fakes/fake-world";
import type { Signed } from "../membership/records";
import type { DriveStore, OpenResult } from "../ports/drive-store";
import {
  type DeviceListText,
  type ListedComputer,
  MAX_COMPUTERS,
  MAX_ON_LIST,
  readDeviceList,
  readMyPerson,
  writeDeviceList,
  writeMyPerson,
} from "./device-texts";
import {
  bundleOf,
  computersOf,
  devicesFromJson,
  devicesOf,
  devicesToJson,
  hearDevices,
  type KnownDevices,
  lastWordOf,
  listWith,
  listWithAll,
  listWithout,
  MAX_PEOPLE,
  NO_DEVICES,
  settledList,
  whoseDevice,
  withoutPeople,
  withoutStrangers,
} from "./known-devices";

interface Device {
  drives: DriveStore;
  identity: string;
}

const hub = createFakeHub();

async function device(): Promise<Device> {
  const drives = createFakeDriveStore({ hub, node: addFakeNode(hub) });
  return { drives, identity: (await drives.openOwn()).key.toLowerCase() };
}

function valueOf<T>(result: OpenResult<T>): T {
  const [error, value] = result;
  if (error) throw error;
  return value;
}

let anders: Device;
let mac: Device;
let linux: Device;
let ben: Device;

beforeEach(async () => {
  [anders, mac, linux, ben] = await Promise.all([device(), device(), device(), device()]);
});

interface ListOptions extends Partial<DeviceListText> {
  by?: Device;
}

async function listOf(computers: Device[], options: ListOptions = {}): Promise<Signed> {
  const { by = anders, ...changed } = options;
  const listed: ListedComputer[] = computers.map(({ identity }) => ({ identity, name: "Mac" }));
  const text: DeviceListText = {
    v: 1,
    person: by.identity,
    from: by.identity,
    counter: 1,
    computers: listed,
    shutOut: [],
    ...changed,
  };
  return valueOf(await writeDeviceList((message) => by.drives.signAsIdentity(message), text));
}

interface WordOptions {
  to?: Device;
  counter?: number;
}

async function wordOf(computer: Device, options: WordOptions = {}): Promise<Signed> {
  const { to = anders, counter = 1 } = options;
  const text = { v: 1, person: to.identity, from: computer.identity, counter } as const;
  return valueOf(await writeMyPerson((message) => computer.drives.signAsIdentity(message), text));
}

interface TellOptions {
  known?: KnownDevices;
  about?: Device;
  lists?: Signed[];
  words?: Signed[];
}

function tell(options: TellOptions): KnownDevices {
  const { known = NO_DEVICES, about = anders, lists = [], words = [] } = options;
  const bundle = { person: about.identity, lists, words };
  return hearDevices(known, { bundle, verify, self: "0".repeat(64) });
}

const verify: DriveStore["verifyIdentity"] = (proof) => ben.drives.verifyIdentity(proof);

function whoseMac(known: KnownDevices) {
  return whoseDevice(known, { identity: mac.identity });
}

function computers(known: KnownDevices): string[] {
  return computersOf(known, { person: anders.identity }).map(({ identity }) => identity);
}

describe("whose a computer is", () => {
  it("is the person's when the phone names it and it says so itself", async () => {
    const known = tell({ lists: [await listOf([mac])], words: [await wordOf(mac)] });
    expect(whoseMac(known)).toEqual({ person: anders.identity, isShutOut: false });
    expect(computers(known)).toEqual([mac.identity]);
    expect(devicesOf(known, { person: anders.identity })).toEqual([anders.identity, mac.identity]);
  });

  it("is nobody's when only one of the two says so", async () => {
    const own = { person: mac.identity, isShutOut: false };
    expect(whoseMac(tell({ lists: [await listOf([mac])] }))).toEqual(own);
    expect(whoseMac(tell({ words: [await wordOf(mac)] }))).toEqual(own);
  });

  it("is not whose list names it, when its newest word names somebody else", async () => {
    const first = tell({ lists: [await listOf([mac])], words: [await wordOf(mac)] });
    const known = tell({
      known: first,
      about: ben,
      lists: [await listOf([mac], { by: ben })],
      words: [await wordOf(mac, { to: ben, counter: 2 })],
    });
    expect(whoseMac(known).person).toBe(ben.identity);
    expect(computers(known)).toEqual([]);
  });

  it("is nobody's when it names two people under one counter", async () => {
    const first = tell({ lists: [await listOf([mac])], words: [await wordOf(mac)] });
    const lists = [await listOf([mac], { by: ben })];
    const known = tell({
      known: first,
      about: ben,
      lists,
      words: [await wordOf(mac, { to: ben })],
    });
    expect(whoseMac(known).person).toBe(mac.identity);
  });

  it("goes by the newest list, whatever comes first", async () => {
    const words = [await wordOf(mac), await wordOf(linux)];
    const newer = await listOf([linux], { counter: 2 });
    const older = await listOf([mac]);
    const one = tell({ known: tell({ lists: [older], words }), lists: [newer], words });
    const two = tell({ known: tell({ lists: [newer], words }), lists: [older], words });
    expect([computers(one), computers(two)]).toEqual([[linux.identity], [linux.identity]]);
  });

  it("drops a computer that only one of two lists with one counter names, until a newer one settles it", async () => {
    const words = [await wordOf(mac), await wordOf(linux)];
    const both = tell({ lists: [await listOf([mac]), await listOf([mac, linux])], words });
    expect(computers(both)).toEqual([mac.identity]);
    const settled = settledList(both, { person: anders.identity });
    expect(settled).toMatchObject({ counter: 2, computers: [{ identity: mac.identity }] });
    expect(settledList(tell({ lists: [await listOf([mac])] }), { person: anders.identity })).toBe(
      undefined,
    );
  });
});

describe("a computer that was shut out", () => {
  async function shutOut(): Promise<KnownDevices> {
    const lists = [await listOf([], { counter: 2, shutOut: [mac.identity] })];
    return tell({ lists, words: [await wordOf(mac)] });
  }

  it("is on no list, and stays shut out when a newer list forgets it", async () => {
    const known = await shutOut();
    expect(whoseMac(known)).toEqual({ person: anders.identity, isShutOut: true });
    const later = tell({ known, lists: [await listOf([mac], { counter: 3 })] });
    expect(whoseMac(later).isShutOut).toBe(true);
    expect(computers(later)).toEqual([]);
  });

  it("stays shut out when it says that it is somebody else's", async () => {
    const known = tell({
      known: await shutOut(),
      about: ben,
      lists: [await listOf([mac], { by: ben })],
      words: [await wordOf(mac, { to: ben, counter: 9 })],
    });
    expect(whoseMac(known).isShutOut).toBe(true);
  });

  it("brings no other computer in by a list of its own", async () => {
    const lists = [await listOf([linux], { by: mac })];
    const words = [await wordOf(linux, { to: mac })];
    const early = tell({ about: mac, lists, words });
    const whoseLinux = (known: KnownDevices) => whoseDevice(known, { identity: linux.identity });
    expect(whoseLinux(early).person).toBe(mac.identity);
    const listed = tell({ known: early, lists: [await listOf([mac])], words: [await wordOf(mac)] });
    expect(whoseLinux(listed).person).toBe(linux.identity);
    const shut = tell({
      known: listed,
      lists: [await listOf([], { counter: 2, shutOut: [mac.identity] })],
    });
    expect(whoseLinux(shut).person).toBe(linux.identity);
  });

  it("is said again by a phone that was put back from an old copy and shut it out there", async () => {
    const words = [await wordOf(mac)];
    const fromCopy = tell({
      lists: [await listOf([], { counter: 4, shutOut: [mac.identity] })],
      words,
    });
    const known = tell({ known: fromCopy, lists: [await listOf([mac, linux], { counter: 7 })] });
    expect(settledList(known, { person: anders.identity })).toMatchObject({
      counter: 8,
      computers: [{ identity: linux.identity }],
      shutOut: [mac.identity],
    });
  });

  it("is proven to others by the older list, until a newer one says it again", async () => {
    const words = [await wordOf(mac)];
    const shut = tell({
      lists: [await listOf([], { counter: 4, shutOut: [mac.identity] })],
      words,
    });
    const known = tell({ known: shut, lists: [await listOf([mac], { counter: 5 })] });
    const bundle = bundleOf(known, { person: anders.identity });
    // The phone itself, put back from a copy from before the shut-out.
    const phone = tell({ lists: [await listOf([mac], { counter: 5 })], words });
    const heard = tell({ known: phone, lists: [...(bundle?.lists ?? [])] });
    expect(whoseMac(heard)).toEqual({ person: anders.identity, isShutOut: true });
    expect(settledList(heard, { person: anders.identity })).toMatchObject({
      counter: 6,
      computers: [],
      shutOut: [mac.identity],
    });
  });

  it("says nothing new when more of them than fit are heard again", async () => {
    const many = Array.from({ length: 130 }, (_each, at) => at.toString(16).padStart(64, "0"));
    const lists = [
      await listOf([], { shutOut: many.slice(0, 70) }),
      await listOf([], { shutOut: many.slice(70) }),
    ];
    const known = tell({ lists });
    expect(tell({ known, lists })).toBe(known);
    expect(tell({ known, lists: lists.toReversed() })).toBe(known);
  });

  interface MadeOptions {
    count: number;
  }

  /** Identities of computers that do not exist. */
  function made(from: number, options: MadeOptions): string[] {
    const { count } = options;
    return Array.from({ length: count }, (_each, at) => (from + at).toString(16).padStart(64, "0"));
  }

  it("stays shut out however many others are, that nobody ever heard of", async () => {
    const lists = [
      await listOf([], { shutOut: made(0, { count: 70 }) }),
      await listOf([], { shutOut: [...made(70, { count: 31 }), mac.identity] }),
    ];
    const known = tell({ lists, words: [await wordOf(mac)] });
    expect(whoseMac(known)).toEqual({ person: anders.identity, isShutOut: true });
    const first = tell({ known: tell({ lists }), words: [await wordOf(mac)], lists });
    expect(whoseMac(first).isShutOut).toBe(true);
  });

  it("stays shut out when over a hundred others were real computers too, also after a start", async () => {
    const halves = await Promise.all(
      [2, 3].map(async (counter) => {
        const some = await Promise.all(Array.from({ length: 70 }, device));
        const ids = some.map(({ identity }) => identity);
        const words = await Promise.all(some.map((each) => wordOf(each)));
        return { ids, words, lists: [await listOf([], { counter, shutOut: ids })] };
      }),
    );
    let known = tell({
      lists: [await listOf([], { shutOut: [mac.identity] })],
      words: [await wordOf(mac)],
    });
    for (const { lists, words } of halves) {
      known = tell({ known, lists, words });
      expect(whoseMac(known).isShutOut).toBe(true);
    }
    const ids = halves.flatMap((half) => half.ids);
    const out = ids.filter((identity) => whoseDevice(known, { identity }).isShutOut);
    expect(out).toHaveLength(130);
    const saved: unknown = JSON.parse(JSON.stringify(devicesToJson(known)));
    const again = devicesFromJson(saved, { verify, self: ben.identity });
    expect(again && whoseMac(again).isShutOut).toBe(true);
  });

  it("can be shut out by a phone that already shut out more than one list holds", async () => {
    const person = anders.identity;
    const lists = [
      await listOf([mac], { shutOut: made(0, { count: 69 }) }),
      await listOf([mac], { shutOut: made(100, { count: 69 }) }),
    ];
    const known = tell({ lists, words: [await wordOf(mac)] });
    const settled = settledList(known, { person });
    if (settled === undefined) throw new Error("nothing to settle");
    const one = tell({ known, lists: [await listOf([], settled)] });
    expect(settledList(one, { person })).toBeUndefined();
    const next = listWithout(one, { person, identity: mac.identity });
    const after = tell({ known: one, lists: [await listOf([], next)] });
    expect(whoseMac(after).isShutOut).toBe(true);
    // Whoever comes later hears of all of them.
    const { lists: all = [], words = [] } = bundleOf(after, { person }) ?? {};
    expect(tell({ lists: [...all], words: [...words] })[person]?.shutOut).toHaveLength(100);
  });

  it("is only whose own word it is: nobody can shut out somebody else's phone", async () => {
    const known = tell({ lists: [await listOf([], { shutOut: [ben.identity] })] });
    expect(whoseDevice(known, { identity: ben.identity })).toEqual({
      person: ben.identity,
      isShutOut: false,
    });
  });
});

describe("what is taken in", () => {
  it("nothing that is not signed by who it names", async () => {
    const forged = await listOf([mac], { by: ben, person: anders.identity });
    const taken = { ...(await listOf([mac])), publicKey: "0".repeat(64) };
    expect(readDeviceList(forged, { verify })).toBeUndefined();
    expect(tell({ lists: [forged, taken] })).toBe(NO_DEVICES);
    const bensWord = await wordOf(ben);
    const asMac = { ...bensWord, text: bensWord.text.replace(ben.identity, mac.identity) };
    expect(readMyPerson(asMac, { verify })).toBeUndefined();
  });

  it("nothing about somebody else than the bundle says", async () => {
    const lists = [await listOf([mac], { by: ben })];
    expect(tell({ lists, words: [await wordOf(mac, { to: ben })] })).toBe(NO_DEVICES);
  });

  it("no words of computers that no list names", async () => {
    const lists = [await listOf([mac])];
    const known = tell({ lists, words: [await wordOf(mac), await wordOf(linux)] });
    expect(bundleOf(known, { person: anders.identity })?.words).toHaveLength(1);
  });

  it("the same value when nothing is new", async () => {
    const known = tell({ lists: [await listOf([mac])], words: [await wordOf(mac)] });
    const bundle = bundleOf(known, { person: anders.identity });
    if (bundle === undefined) throw new Error("no bundle");
    expect(hearDevices(known, { bundle, verify, self: ben.identity })).toBe(known);
  });

  it("a text it has without checking the signature again, and one with another signature not at all", async () => {
    const shutOut = [linux.identity];
    const lists = [await listOf([mac]), await listOf([], { counter: 2, shutOut })];
    const words = [await wordOf(mac), await wordOf(linux)];
    const known = tell({ lists, words });
    let checks = 0;
    function counted(proof: Parameters<typeof verify>[0]): boolean {
      checks += 1;
      return verify(proof);
    }
    const options = { verify: counted, self: ben.identity };
    const bundle = bundleOf(known, { person: anders.identity });
    if (bundle === undefined) throw new Error("no bundle");
    expect(bundle.lists.length + bundle.words.length).toBe(4);
    expect(hearDevices(known, { bundle, ...options })).toBe(known);
    expect(checks).toBe(0);
    const signature = "f".repeat(128);
    const forged = { ...bundle, lists: bundle.lists.map((each) => ({ ...each, signature })) };
    expect(hearDevices(known, { bundle: forged, ...options })).toBe(known);
    expect(checks).toBe(2);
  });

  it("a computer's own word, before the phone's list is there", async () => {
    const bundle = { person: anders.identity, lists: [], words: [await wordOf(mac)] };
    const known = hearDevices(NO_DEVICES, { bundle, verify, self: mac.identity });
    expect(lastWordOf(known, { identity: mac.identity })?.person).toBe(anders.identity);
    expect(whoseMac(known).person).toBe(mac.identity);
  });
});

describe("a computer that its person took off the list without shutting it out", () => {
  async function takenOff(): Promise<KnownDevices> {
    const known = tell({ lists: [await listOf([mac])], words: [await wordOf(mac)] });
    return tell({ known, lists: [await listOf([], { counter: 2 })] });
  }

  it("is nobody's, and was theirs, also after a start", async () => {
    const known = await takenOff();
    const wasAnders = { person: mac.identity, isShutOut: false, formerly: [anders.identity] };
    expect(whoseMac(known)).toEqual(wasAnders);
    expect(computers(known)).toEqual([]);
    const saved: unknown = JSON.parse(JSON.stringify(devicesToJson(known)));
    const again = devicesFromJson(saved, { verify, self: ben.identity });
    expect(again).toEqual(known);
  });

  it("was theirs also for who comes later, and hears it from another device", async () => {
    const { lists = [], words = [] } =
      bundleOf(await takenOff(), { person: anders.identity }) ?? {};
    const later = tell({ lists: [...lists], words: [...words] });
    expect(whoseMac(later).formerly).toEqual([anders.identity]);
  });

  it("was theirs however many lists follow, and however many computers come and go", async () => {
    const later = await Promise.all(
      Array.from({ length: 20 }, async (_each, at) => {
        const some = await Promise.all(Array.from({ length: MAX_COMPUTERS }, device));
        const words = await Promise.all(some.map((each) => wordOf(each)));
        return { lists: [await listOf(some, { counter: at + 3 })], words };
      }),
    );
    let known = await takenOff();
    for (const { lists, words } of later) known = tell({ known, lists, words });
    expect(whoseMac(known).formerly).toEqual([anders.identity]);
    const saved: unknown = JSON.parse(JSON.stringify(devicesToJson(known)));
    const again = devicesFromJson(saved, { verify, self: ben.identity });
    expect(again && whoseMac(again).formerly).toEqual([anders.identity]);
  });

  it("is somebody else's once they list it and it says so", async () => {
    const known = tell({
      known: await takenOff(),
      about: ben,
      lists: [await listOf([mac], { by: ben })],
      words: [await wordOf(mac, { to: ben, counter: 2 })],
    });
    expect(whoseMac(known)).toEqual({ person: ben.identity, isShutOut: false });
  });
});

describe("the phone's next list", () => {
  const seeded = (seed: number) => ({ identity: seed.toString(16).padStart(64, "0"), name: "PC" });

  it("adds a computer and shuts it out, for good", async () => {
    const person = anders.identity;
    const computer = { identity: mac.identity, name: "Home Mac" };
    const first = listWith(NO_DEVICES, { person, computer });
    expect(first).toEqual({
      v: 1,
      person,
      from: person,
      counter: 1,
      computers: [computer],
      shutOut: [],
    });
    const known = tell({ lists: [await listOf([mac])], words: [await wordOf(mac)] });
    const next = listWithout(known, { person, identity: mac.identity });
    expect(next).toMatchObject({ counter: 2, computers: [], shutOut: [mac.identity] });
    const after = tell({ known, lists: [await listOf([], next)] });
    expect(listWith(after, { person, computer })).toBe("shutOut");
  });

  it("takes as many of another phone's computers as fit, without those it shut out", async () => {
    const person = anders.identity;
    const known = tell({ lists: [await listOf([], { shutOut: [mac.identity] })] });
    const all = Array.from({ length: MAX_COMPUTERS + 3 }, (_each, at) => seeded(at + 1));
    const offered = [{ identity: mac.identity, name: "PC" }, ...all];
    const next = listWithAll(known, { person, computers: offered });
    expect(next).toMatchObject({ counter: 2, computers: all.slice(0, MAX_COMPUTERS) });
  });

  it("keeps the places of computers that come later", async () => {
    const person = anders.identity;
    const known = tell({ lists: [await listOf([mac])] });
    const toCome = Array.from({ length: MAX_COMPUTERS - 1 }, (_each, at) => seeded(at + 1));
    expect(listWith(known, { person, computer: seeded(99), toCome })).toBe("full");
    const early = listWith(known, { person, computer: seeded(1), toCome });
    expect(early).toMatchObject({ computers: [{ identity: mac.identity }, seeded(1)] });
  });

  it("has room for 8 computers, and always for a shut-out", async () => {
    const person = anders.identity;
    const all = Array.from({ length: MAX_COMPUTERS }, (_each, at) => seeded(at + 1));
    const full = tell({ lists: [await listOf([], { computers: all })] });
    expect(listWith(full, { person, computer: seeded(99) })).toBe("full");
    const out = Array.from({ length: MAX_ON_LIST - 1 }, (_each, at) => seeded(at + 200).identity);
    const long = { identity: mac.identity, name: "é".repeat(40) };
    const crowded = tell({ lists: [await listOf([], { computers: [long], shutOut: out })] });
    expect(listWith(crowded, { person, computer: seeded(99) })).toBe("full");
    const next = listWithout(crowded, { person, identity: mac.identity });
    expect(next.shutOut).toHaveLength(MAX_ON_LIST);
    expect(readDeviceList(await listOf([], next), { verify })).toEqual(next);
  });

  it("keeps isPhone only when it is true, for a computer that was added as a phone", async () => {
    const phone: ListedComputer = { identity: mac.identity, name: "Mac", isPhone: true };
    const yes = Object.assign({}, phone, { isPhone: "yes" });
    const kept = readDeviceList(await listOf([], { computers: [phone] }), { verify });
    const dropped = readDeviceList(await listOf([], { computers: [yes] }), { verify });
    expect(kept?.computers).toEqual([phone]);
    expect(dropped?.computers).toEqual([{ identity: mac.identity, name: "Mac" }]);
  });
});

it("goes back to its person when the phone it moved to was refused, also when that one shut it out", async () => {
  let known = tell({ lists: [await listOf([mac])], words: [await wordOf(mac)] });
  const lists = [await listOf([], { by: ben, shutOut: [mac.identity] })];
  known = tell({ known, about: ben, lists, words: [await wordOf(mac, { to: ben, counter: 2 })] });
  expect(whoseMac(known)).toEqual({ person: ben.identity, isShutOut: true });
  const trusted = withoutPeople(known, { people: new Set([ben.identity]) });
  expect(whoseMac(trusted)).toEqual({ person: anders.identity, isShutOut: false });
  expect(computers(trusted)).toEqual([mac.identity]);
  expect(withoutPeople(known, { people: new Set([linux.identity]) })).toBe(known);
});

it("reads back what it saved, with a shut-out that no list says any more", async () => {
  const shut = tell({
    lists: [await listOf([], { counter: 2, shutOut: [mac.identity] })],
    words: [await wordOf(mac)],
  });
  const known = tell({ known: shut, lists: [await listOf([linux], { counter: 3 })] });
  const saved: unknown = JSON.parse(JSON.stringify(devicesToJson(known)));
  expect(devicesFromJson(saved, { verify, self: ben.identity })).toEqual(known);
  expect(devicesFromJson({ version: 1, people: [{}] }, { verify, self: ben.identity })).toBe(
    undefined,
  );
});

it("forgets people it has nothing to do with only once there are too many", async () => {
  const known = tell({ lists: [await listOf([mac])], words: [await wordOf(mac)] });
  function isAnders(person: string) {
    return person === anders.identity;
  }
  const options = { isKept: isAnders, isClose: isAnders };
  expect(withoutStrangers(known, options)).toBe(known);
  const devices = known[anders.identity];
  if (devices === undefined) throw new Error("no devices");
  const crowd = Array.from({ length: MAX_PEOPLE }, (_each, at) => [`person ${at}`, devices]);
  const crowded: KnownDevices = { ...Object.fromEntries(crowd), ...known };
  expect(withoutStrangers(crowded, options)).toEqual(known);
  // An album that lists people who do not exist pushes out nobody close.
  const kept = withoutStrangers(crowded, { ...options, isKept: () => true });
  expect([Object.keys(kept).length, kept[anders.identity]]).toEqual([MAX_PEOPLE, devices]);
});

describe("how much people who are not close can make this device keep", () => {
  interface TheirOptions {
    /** How long the word of each computer is. */
    chars: number;
  }

  function personWith(computersOfTheirs: number, options: TheirOptions): KnownDevices[string] {
    const { chars } = options;
    const signed = {
      text: "x".repeat(chars),
      publicKey: "0".repeat(64),
      signature: "0".repeat(128),
    };
    const all = Array.from({ length: computersOfTheirs }, (_each, at) => {
      const from = String(at);
      return [from, { signed, said: { v: 1, person: "", from, counter: 1 } }] as const;
    });
    return { lists: [], proofs: [], shutOut: [], words: Object.fromEntries(all) };
  }

  const all = { isKept: () => true, isClose: () => false };
  function normal(count: number) {
    return Array.from({ length: count }, (_each, at) => {
      return [`normal ${at}`, personWith(9, { chars: 400 })] as const;
    });
  }

  it("has room for a full album whose people all have 8 computers", () => {
    const known: KnownDevices = Object.fromEntries(normal(MAX_PEOPLE));
    expect(withoutStrangers(known, all)).toBe(known);
  });

  it("drops those with the most first, and nobody close", () => {
    const flood = Array.from({ length: 40 }, (_each, at) => [
      `flood ${at}`,
      personWith(131, { chars: 512 }),
    ]);
    const known: KnownDevices = Object.fromEntries([...flood, ...normal(MAX_PEOPLE - 40)]);
    const kept = withoutStrangers(known, { ...all, isClose: (person) => person === "flood 39" });
    const names = Object.keys(kept);
    const close = names.filter((name) => name === "flood 39");
    const flooding = names.filter((name) => name.startsWith("flood"));
    // The close one, and as many of the others as there is room for.
    expect([close.length, flooding.length, names.length]).toEqual([1, 6, MAX_PEOPLE - 40 + 6]);
  });
});
