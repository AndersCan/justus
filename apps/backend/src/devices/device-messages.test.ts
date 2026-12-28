import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../../test/fakes/fake-world";
import { decideServing } from "../albums/serve-rule";
import type { StandingName } from "../albums/person-in-album-machine";
import type { DriveStore } from "../ports/drive-store";
import { createDeviceMessages, type DeviceMessages, type DevicesMessage } from "./device-messages";
import { TELL_SETTLE_MS } from "./news-teller";
import { type DeviceListText, writeDeviceList, writeMyPerson } from "./device-texts";
import { bundleOf, computersOf, type KnownDevices, listWith, NO_DEVICES } from "./known-devices";

interface Device {
  conn: number;
  identity: string;
  drives: DriveStore;
  messages: DeviceMessages;
  sent: DevicesMessage[];
  changed: string[];
  /** The people it has something to do with. */
  people: Set<string>;
}

const hub = createFakeHub();
/** The devices that are on. A device has one connection number for good. */
let devices: Device[] = [];
let isDiskFull = false;

function at(conn: number): Device | undefined {
  return devices.find((each) => each.conn === conn);
}

async function deviceOf(people: Set<string>): Promise<Device> {
  const drives = createFakeDriveStore({ hub, node: addFakeNode(hub) });
  const identity = (await drives.openOwn()).key.toLowerCase();
  let saved: KnownDevices = NO_DEVICES;
  const sent: DevicesMessage[] = [];
  const changed: string[] = [];
  const messages = createDeviceMessages({
    ownIdentity: () => identity,
    verify: (proof) => drives.verifyIdentity(proof),
    sign: (message) => drives.signAsIdentity(message),
    connections: () => devices.map(({ conn, identity: each }) => ({ conn, identity: each })),
    provenIdentity: (conn) => Promise.resolve(at(conn)?.identity),
    send(conn, message) {
      sent.push(message);
      at(conn)?.messages.hear(message, { sender: identity });
      return true;
    },
    kept: {
      load: () => saved,
      save(devicesNow) {
        if (isDiskFull) throw new Error("no space left on device");
        saved = devicesNow;
      },
    },
    isKnown: (person) => people.has(person),
    isClose: () => false,
    mayHearAbout: (other, { person }) => {
      return devices.some((each) => each.identity === other && each.people.has(person));
    },
    changed: (person) => changed.push(person),
    log() {},
  });
  const device = { conn: devices.length, identity, drives, messages, sent, changed, people };
  devices.push(device);
  return device;
}

let anders: Device;
let mac: Device;
let ben: Device;
let kim: Device;

beforeEach(async () => {
  vi.useFakeTimers();
  devices = [];
  isDiskFull = false;
  // Everybody is in one album, and knows Anders by it.
  const people = new Set<string>();
  anders = await deviceOf(people);
  mac = await deviceOf(people);
  ben = await deviceOf(people);
  people.add(anders.identity);
  kim = await deviceOf(new Set());
});

afterEach(() => {
  for (const { messages } of devices) messages.close();
  vi.useRealTimers();
});

async function timePasses(): Promise<void> {
  await vi.advanceTimersByTimeAsync(TELL_SETTLE_MS * 4);
}

async function list(text: DeviceListText): Promise<void> {
  const [error, signed] = await writeDeviceList((each) => anders.drives.signAsIdentity(each), text);
  if (error) throw error;
  anders.messages.put({ person: anders.identity, lists: [signed], words: [] });
}

async function addMac(): Promise<void> {
  const person = anders.identity;
  const word = { v: 1, person, from: mac.identity, counter: 1 } as const;
  const [error, signed] = await writeMyPerson((each) => mac.drives.signAsIdentity(each), word);
  if (error) throw error;
  mac.messages.put({ person, lists: [], words: [signed] });
  const computer = { identity: mac.identity, name: "Home Mac" };
  const next = listWith(anders.messages.known(), { person, computer });
  if (typeof next === "string") throw new Error(next);
  await list(next);
  await timePasses();
}

function computersAt(device: Device): string[] {
  const listed = computersOf(device.messages.known(), { person: anders.identity });
  return listed.map(({ name }) => name);
}

it("tells everybody who knows the person whose the computer is, and nobody else", async () => {
  await addMac();
  expect([anders, mac, ben, kim].map(computersAt)).toEqual([
    ["Home Mac"],
    ["Home Mac"],
    ["Home Mac"],
    [],
  ]);
  expect(ben.changed).toContain(anders.identity);
});

it("tells each of them once, until something is new", async () => {
  await addMac();
  const sentBefore = ben.sent.length;
  ben.messages.mayTellMore();
  await timePasses();
  expect(ben.sent).toHaveLength(sentBefore);
});

it("passes on what somebody missed", async () => {
  devices = [anders, mac];
  await addMac();
  devices = [ben, mac];
  mac.messages.mayTellMore();
  await timePasses();
  expect(computersAt(ben)).toEqual(["Home Mac"]);
});

it("keeps what came before it knew the person, and takes it in then", async () => {
  await addMac();
  const bundle = bundleOf(anders.messages.known(), { person: anders.identity });
  if (bundle === undefined) throw new Error("no bundle");
  kim.messages.hear({ kind: "devices", ...bundle }, { sender: ben.identity });
  expect(computersAt(kim)).toEqual([]);
  kim.people.add(anders.identity);
  kim.messages.mayTellMore();
  await timePasses();
  expect(computersAt(kim)).toEqual(["Home Mac"]);
});

it("signs a newer list when the phone signed two under one counter", async () => {
  await addMac();
  const person = anders.identity;
  await list({ v: 1, person, from: person, counter: 1, computers: [], shutOut: [] });
  await timePasses();
  const counters = [anders, mac, ben].map(({ messages }) => {
    return messages.known()[person]?.lists.map(({ said }) => said.counter);
  });
  expect(counters).toEqual([[2], [2], [2]]);
  expect(computersAt(ben)).toEqual([]);
});

/** What Anders's phone tells now, as a message. */
function andersTells(): DevicesMessage {
  const bundle = bundleOf(anders.messages.known(), { person: anders.identity });
  if (bundle === undefined) throw new Error("no bundle");
  return { kind: "devices", ...bundle };
}

it("lets no older news take the place of newer, while it does not know the person", async () => {
  await addMac();
  const older = andersTells();
  const person = anders.identity;
  const shutOut = [mac.identity];
  await list({ v: 1, person, from: person, counter: 2, computers: [], shutOut });
  kim.messages.hear(andersTells(), { sender: ben.identity });
  kim.messages.hear(older, { sender: mac.identity });
  kim.messages.hear({ ...older, lists: [], words: [] }, { sender: mac.identity });
  kim.people.add(person);
  kim.messages.mayTellMore();
  await timePasses();
  expect(kim.messages.whose(mac.identity)).toEqual({ person, isShutOut: true });
});

it("shuts a computer out also when that cannot be saved, and saves it later", async () => {
  await addMac();
  isDiskFull = true;
  const person = anders.identity;
  const shutOut = [mac.identity];
  await list({ v: 1, person, from: person, counter: 2, computers: [], shutOut });
  await timePasses();
  expect(ben.messages.whose(mac.identity).isShutOut).toBe(true);
  expect(ben.changed).toHaveLength(2);
});

it("takes nothing in once it is closed", async () => {
  await addMac();
  const message = andersTells();
  kim.people.add(anders.identity);
  kim.messages.close();
  kim.messages.hear(message, { sender: ben.identity });
  expect(kim.messages.known()).toEqual({});
});

it("keeps the newest of too many strangers one device tells about, and takes them in once it knows them", async () => {
  await addMac();
  const bundle = bundleOf(anders.messages.known(), { person: anders.identity });
  if (bundle === undefined) throw new Error("no bundle");
  const strangers = await Promise.all(
    Array.from({ length: 60 }, async () => {
      const drives = createFakeDriveStore({ hub, node: addFakeNode(hub) });
      const person = (await drives.openOwn()).key.toLowerCase();
      const text = { v: 1, person, from: person, counter: 1, computers: [], shutOut: [] } as const;
      const [error, signed] = await writeDeviceList((each) => drives.signAsIdentity(each), text);
      if (error) throw error;
      return { person, lists: [signed], words: [] };
    }),
  );
  for (const stranger of [...strangers, bundle]) {
    kim.messages.hear({ kind: "devices", ...stranger }, { sender: ben.identity });
  }
  kim.people.add(anders.identity);
  kim.messages.mayTellMore();
  await timePasses();
  expect(computersAt(kim)).toEqual(["Home Mac"]);
});

interface ServedOptions {
  by: Device;
  /** How Anders stands in Ben's album. The Mac has a place of its own there, from before it was his. */
  anders: StandingName;
}

function isServed(device: Device, options: ServedOptions): boolean {
  const { by } = options;
  const standings = {
    [anders.identity]: { name: options.anders, counter: 2, wasListed: true },
    [mac.identity]: { name: "inAlbum", counter: 1, wasListed: true },
    [kim.identity]: { name: "inAlbum", counter: 1, wasListed: true },
  } as const;
  function whose(identity: string) {
    return by.messages.whose(identity);
  }
  const album = { areListsRead: true, admin: ben.identity, standings, whose };
  return decideServing(device.identity, album).isServed;
}

interface WordOptions {
  counter: number;
}

/** The Mac's word for that person, as it sends it. */
async function wordOfMac(person: string, options: WordOptions) {
  const { counter } = options;
  const text = { v: 1, person, from: mac.identity, counter } as const;
  const [error, word] = await writeMyPerson((each) => mac.drives.signAsIdentity(each), text);
  if (error) throw error;
  return word;
}

it("gives a removed person's computer nothing, whatever the two send about it", async () => {
  await addMac();
  expect(isServed(mac, { by: ben, anders: "inAlbum" })).toBe(true);
  expect(isServed(mac, { by: ben, anders: "removed" })).toBe(false);
  const person = anders.identity;
  const old = andersTells();
  // The Mac says two things under one counter, and then that it is Kim's, who lists it for a moment.
  const about = { kind: "devices", person: kim.identity } as const;
  const [error, kims] = await writeDeviceList((each) => kim.drives.signAsIdentity(each), {
    v: 1,
    person: kim.identity,
    from: kim.identity,
    counter: 1,
    shutOut: [],
    computers: [
      {
        identity: mac.identity,
        name: "Mac",
      },
    ],
  });
  if (error) throw error;
  const [failed, kimsNext] = await writeDeviceList((each) => kim.drives.signAsIdentity(each), {
    v: 1,
    person: kim.identity,
    from: kim.identity,
    counter: 2,
    computers: [],
    shutOut: [],
  });
  if (failed) throw failed;
  ben.people.add(kim.identity);
  const tricks: DevicesMessage[] = [
    { ...about, lists: [kims], words: [await wordOfMac(kim.identity, { counter: 1 })] },
    { ...about, lists: [kimsNext], words: [await wordOfMac(kim.identity, { counter: 5 })] },
    { kind: "devices", person, lists: [], words: [await wordOfMac(person, { counter: 6 })] },
    old,
  ];
  await list({ v: 1, person, from: person, counter: 2, computers: [], shutOut: [] });
  await list({ v: 1, person, from: person, counter: 3, computers: [], shutOut: [] });
  await timePasses();
  expect(isServed(mac, { by: ben, anders: "removed" })).toBe(false);
  for (const trick of tricks) {
    ben.messages.hear(trick, { sender: mac.identity });
    expect(isServed(mac, { by: ben, anders: "removed" })).toBe(false);
  }
  // Let in again, the person takes nobody's place away, and who has nothing to do with them never lost theirs.
  expect(isServed(mac, { by: ben, anders: "inAlbum" })).toBe(true);
  expect(isServed(kim, { by: ben, anders: "removed" })).toBe(true);
});
