import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../../test/fakes/fake-world";
import { decideServing } from "../albums/serve-rule";
import { checkCode } from "../membership/check-code";
import type { Signed } from "../membership/records";
import type { DriveStore } from "../ports/drive-store";
import {
  CLAIM_AGAIN_MS,
  COMPUTER_CODE_MS,
  type ComputerCodeMessage,
  type ComputerCodes,
  createComputerCodes,
  PHONE_AWAY_MS,
} from "./computer-code";
import { createDeviceMessages, type DeviceMessages, type DevicesMessage } from "./device-messages";
import {
  bundleOf,
  type KnownDevices,
  lastWordOf,
  NO_DEVICES,
  relationTo,
  whoseDevice,
} from "./known-devices";
import { type ListedComputer, writeDeviceList, writeMyPerson } from "./device-texts";
import { type Meetings, meetingsFromJson, meetingsToJson, NO_MEETINGS } from "./meetings";

interface Device {
  conn: number;
  identity: string;
  drives: DriveStore;
  computers: ComputerCodes;
  devices: DeviceMessages;
  topics: Set<string>;
  heard: ComputerCodeMessage[];
  meetings: () => Meetings;
}

/** Names of the devices whose disk takes nothing more. */
const fullDisks = new Set<string>();
/** The phone whose computers its new phone took over without. */
let leftOutBy: string | undefined;
/** New phones that the old one said no to. */
let refusedPhones: ReadonlySet<string> = new Set();
/** People every device has something to do with: a friend, or somebody in an album. */
let knownToAll: string[] = [];
/** Computers that come to every phone later. */
let toCome: ListedComputer[] = [];
const hub = createFakeHub();
/** The devices that are on. Two can talk only while they are on a topic both have joined, as over a swarm. */
let on: Device[] = [];
let conns = 0;
let randoms = 0x100;

function peersOf(device: Device): Device[] {
  return on.filter((other) => {
    return other !== device && [...other.topics].some((topic) => device.topics.has(topic));
  });
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function random(): string {
  randoms += 1;
  return randoms.toString(16).padStart(64, "0");
}

/** A phone that saves as a computer: the test changes whether it may still show a code. */
interface PhoneState {
  mayShowCode: boolean;
}

async function deviceOf(name: string, phone?: PhoneState): Promise<Device> {
  const drives = createFakeDriveStore({ hub, node: addFakeNode(hub) });
  const identity = (await drives.openOwn()).key.toLowerCase();
  const topics = new Set<string>();
  const heard: ComputerCodeMessage[] = [];
  let known: KnownDevices = NO_DEVICES;
  let meetings: Meetings = NO_MEETINGS;
  let isStartOverAsked = false;
  // As photo-store decides it for somebody with no friends and no albums.
  function isKnown(person: string): boolean {
    const own = [identity, whoseDevice(known, { identity }).person];
    if (knownToAll.includes(person)) return true;
    return own.includes(person) || lastWordOf(known, { identity })?.person === person;
  }
  function sendTo(conn: number, message: ComputerCodeMessage | DevicesMessage): boolean {
    const other = peersOf(device).find((each) => each.conn === conn);
    if (other === undefined) return false;
    if (message.kind === "devices") {
      other.devices.hear(message, { sender: identity });
      return true;
    }
    other.heard.push(message);
    void other.computers.hear(message, { conn: device.conn, sender: identity });
    return true;
  }
  const shared = {
    ownIdentity: () => identity,
    sign: (message: Uint8Array) => drives.signAsIdentity(message),
    verify: (proof: Parameters<DriveStore["verifyIdentity"]>[0]) => drives.verifyIdentity(proof),
    connections: () =>
      peersOf(device).map((each) => {
        return { conn: each.conn, identity: each.identity, isProven: true };
      }),
    provenIdentity: (conn: number) =>
      Promise.resolve(on.find((each) => each.conn === conn)?.identity),
    send: sendTo,
    log() {},
  };
  const devices = createDeviceMessages({
    ...shared,
    kept: {
      load: () => known,
      save(value) {
        if (fullDisks.has(name)) throw new Error("the disk is full");
        known = value;
      },
    },
    isKnown,
    isClose: () => true,
    mayHearAbout: (_peer, { person }) => isKnown(person),
    refusedPhones: () => refusedPhones,
    changed: () => computers.devicesChanged(),
  });
  const computers = createComputerCodes({
    ...shared,
    ownName: () => name,
    personName: () => name,
    isComputer: phone === undefined,
    mayShowCode: () => phone?.mayShowCode ?? true,
    isLeftOut: () => whoseDevice(known, { identity }).person === leftOutBy,
    startsOverAsComputer: () => name === "Mac" || phone !== undefined,
    toCome: () => toCome,
    digest: sha256,
    random,
    devices,
    startOver: {
      isAsked: () => isStartOverAsked,
      ask() {
        if (fullDisks.has(name)) throw new Error("the disk is full");
        isStartOverAsked = true;
      },
      cancel: () => void (isStartOverAsked = false),
    },
    meetings: {
      load: () => meetings,
      save(meetingsNow) {
        if (fullDisks.has(name)) throw new Error("the disk is full");
        const file: unknown = JSON.parse(JSON.stringify(meetingsToJson(meetingsNow)));
        meetings = meetingsFromJson(file) ?? {};
      },
    },
    serveTopic: (topic) => void topics.add(topic),
    leaveTopic: (topic) => void topics.delete(topic),
    changed() {},
    now: () => Date.now(),
    albumsOf: () => [{ id: "garden", photosLeft: 2 }],
  });
  conns += 1;
  const device: Device = {
    conn: conns,
    identity,
    drives,
    computers,
    devices,
    topics,
    heard,
    meetings: () => meetings,
  };
  on.push(device);
  computers.start();
  return device;
}

let anders: Device;
let ben: Device;
let mac: Device;

beforeEach(async () => {
  vi.useFakeTimers({ now: 1_000_000 });
  on = [];
  fullDisks.clear();
  leftOutBy = undefined;
  refusedPhones = new Set();
  toCome = [];
  knownToAll = [];
  anders = await deviceOf("Anders's phone");
  ben = await deviceOf("Ben's phone");
  mac = await deviceOf("Mac");
});

afterEach(() => {
  for (const { computers, devices } of on) {
    computers.close();
    devices.close();
  }
  vi.useRealTimers();
});

async function timePasses(ms = CLAIM_AGAIN_MS): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

/** What a person reads. */
function idOf(identity: string): string {
  return checkCode(identity, { createHash } as unknown as Parameters<typeof checkCode>[1]);
}

function codeOf(computer: Device) {
  const { code } = computer.computers.read();
  if (code === undefined) throw new Error("no code shows");
  return { secret: code.secret, computer: code.computer, name: code.name };
}

async function added(): Promise<void> {
  mac.computers.showCode();
  anders.computers.add(codeOf(mac));
  await timePasses();
}

describe("adding a computer with the code it shows", () => {
  it("makes it the person's, on both, and ends the code", async () => {
    await added();
    const listed = { identity: mac.identity, name: "Mac", isOnline: true };
    expect(anders.computers.read()).toMatchObject({
      computers: [listed],
      adding: { state: "added", name: "Mac" },
    });
    expect(mac.computers.read()).toEqual({
      isComputer: true,
      computers: [listed],
      owner: { identity: anders.identity, name: "Anders's phone", isShutOut: false },
    });
  });

  it("says on both when they found each other, and not again once it is added", async () => {
    mac.computers.showCode();
    const { hear } = anders.computers;
    anders.computers.hear = () => Promise.resolve();
    on = [anders];
    anders.computers.add(codeOf(mac));
    expect(anders.computers.read().adding?.isFound).toBeUndefined();
    on = [anders, mac];
    await timePasses();
    expect(anders.computers.read().adding).toMatchObject({ state: "reaching", isFound: true });
    expect(mac.computers.read()).toMatchObject({ code: { isFound: true } });
    expect(mac.computers.read().owner).toBeUndefined();
    on = [anders];
    expect(anders.computers.read().adding?.isFound).toBeUndefined();
    on = [anders, mac];
    anders.computers.hear = hear;
    await timePasses();
    expect(anders.computers.read().adding?.state).toBe("added");
    expect(anders.computers.read().adding?.isFound).toBeUndefined();
  });

  it("shows the code again a moment after its phone went away, and that phone can still use it", async () => {
    mac.computers.showCode();
    const code = codeOf(mac);
    const { hear } = anders.computers;
    anders.computers.hear = () => Promise.resolve();
    anders.computers.add(code);
    await timePasses();
    anders.computers.stopAdding();
    expect(peersOf(mac)).toEqual([]);
    expect(mac.computers.read().code?.isFound).toBe(true);
    await timePasses(PHONE_AWAY_MS);
    expect(mac.computers.read().code).toMatchObject(code);
    expect(mac.computers.read().code?.isFound).toBeUndefined();
    anders.computers.hear = hear;
    anders.computers.add(code);
    await timePasses();
    expect(mac.computers.read().owner?.identity).toBe(anders.identity);
  });

  it("does not take the code of a computer for found because somebody who guessed came", async () => {
    mac.computers.showCode();
    anders.computers.add({ ...codeOf(mac), secret: random() });
    await timePasses();
    expect(mac.computers.read().code?.isFound).toBeUndefined();
  });

  it("lets the two meet on a topic of their own from then on", async () => {
    await added();
    expect(anders.meetings()[mac.identity]?.secret).toBe(mac.meetings()[anders.identity]?.secret);
    await timePasses(COMPUTER_CODE_MS);
    anders.computers.stopAdding();
    expect(peersOf(anders)).toEqual([mac]);
  });

  it("tells who comes too late, and a new code works", async () => {
    mac.computers.showCode();
    const old = codeOf(mac);
    await timePasses(COMPUTER_CODE_MS);
    expect(mac.computers.read().code).toBeUndefined();
    anders.computers.add(old);
    await timePasses();
    expect(anders.computers.read().adding?.state).toBe("tooOld");
    await added();
    expect(anders.computers.read().adding?.state).toBe("added");
  });

  it("works once: somebody else with the same code hears that it was used", async () => {
    mac.computers.showCode();
    const code = codeOf(mac);
    anders.computers.add(code);
    await timePasses();
    ben.computers.add(code);
    await timePasses();
    expect(ben.computers.read()).toMatchObject({ computers: [], adding: { state: "used" } });
    expect(mac.computers.read().owner?.identity).toBe(anders.identity);
  });

  it("goes on when the phone missed the answer, also after the code ended", async () => {
    mac.computers.showCode();
    const code = codeOf(mac);
    const { hear } = anders.computers;
    anders.computers.hear = () => Promise.resolve();
    anders.computers.add(code);
    await timePasses();
    expect(anders.computers.read().adding?.state).toBe("reaching");
    anders.computers.hear = hear;
    await timePasses(COMPUTER_CODE_MS);
    expect(anders.computers.read().adding?.state).toBe("added");
  });

  it("waits for a computer that is off", async () => {
    mac.computers.showCode();
    const code = codeOf(mac);
    on = [anders];
    anders.computers.add(code);
    await timePasses(CLAIM_AGAIN_MS * 3);
    expect(anders.computers.read().adding?.state).toBe("reaching");
    on = [anders, mac];
    await timePasses();
    expect(anders.computers.read().adding?.state).toBe("added");
  });

  it("adds nothing once the person stopped", async () => {
    mac.computers.showCode();
    anders.computers.add(codeOf(mac));
    anders.computers.stopAdding();
    await timePasses();
    expect(anders.computers.read()).toEqual({
      isComputer: true,
      canShowCode: true,
      computers: [],
    });
  });

  it("shows no code on a computer that is somebody's, and none on a phone with computers", async () => {
    await added();
    expect(mac.computers.showCode()).toBe("owned");
    expect(anders.computers.showCode()).toBe("owned");
    expect(mac.computers.add({ secret: random(), computer: ben.identity, name: "PC" })).toBe(
      "owned",
    );
  });
});

describe("a device belongs to one person", () => {
  /** The Mac takes Anders's code, but his phone does not hear so. */
  async function claimedUnheard() {
    mac.computers.showCode();
    const code = codeOf(mac);
    const { hear } = anders.computers;
    anders.computers.hear = () => Promise.resolve();
    anders.computers.add(code);
    await timePasses();
    return () => void (anders.computers.hear = hear);
  }

  it("an old code does not take the computer from whoever used the newer one", async () => {
    const answersAgain = await claimedUnheard();
    mac.computers.showCode();
    ben.computers.add(codeOf(mac));
    await timePasses();
    expect(mac.computers.read().owner?.identity).toBe(ben.identity);
    answersAgain();
    await timePasses();
    expect(anders.computers.read()).toMatchObject({ computers: [], adding: { state: "used" } });
    expect(mac.computers.read().owner?.identity).toBe(ben.identity);
  });

  it("a phone that shows a code and then adds a computer cannot be taken with that code", async () => {
    anders.computers.showCode();
    const code = codeOf(anders);
    mac.computers.showCode();
    const codeOfMac = codeOf(mac);
    anders.computers.add(codeOfMac);
    await timePasses();
    ben.computers.add(code);
    await timePasses();
    expect(ben.computers.read()).toMatchObject({ computers: [] });
    expect(anders.computers.read()).toEqual({
      isComputer: true,
      computers: [
        {
          identity: mac.identity,
          name: "Mac",
          isOnline: true,
          albums: [{ id: "garden", photosLeft: 2 }],
        },
      ],
      adding: { ...codeOfMac, state: "added" },
    });
  });

  it("a computer that gave its word adds no computer, also before it is listed", async () => {
    await claimedUnheard();
    const code = { secret: random(), computer: ben.identity, name: "PC" };
    expect(mac.computers.add(code)).toBe("owned");
  });

  it("two devices that add each other at once do not both end up as computers", async () => {
    anders.computers.showCode();
    const ofAnders = codeOf(anders);
    mac.computers.showCode();
    const ofMac = codeOf(mac);
    anders.computers.add(ofMac);
    mac.computers.add(ofAnders);
    await timePasses(COMPUTER_CODE_MS);
    const owners = [anders, mac].flatMap(({ computers }) => computers.read().owner ?? []);
    expect(owners.length).toBeLessThan(2);
  });
});

describe("when something goes wrong", () => {
  it("the phone stops looking once the code cannot work any more", async () => {
    anders.computers.add({ secret: random(), computer: mac.identity, name: "Mac" });
    await timePasses(COMPUTER_CODE_MS);
    expect(anders.computers.read().adding?.state).toBe("tooOld");
  });

  it("a full disk on the phone adds nothing, and says so", async () => {
    fullDisks.add("Anders's phone");
    await added();
    expect(anders.computers.read()).toMatchObject({ computers: [], adding: { state: "failed" } });
  });

  it("a full disk on the computer gives no word, and it is added once there is space", async () => {
    mac.computers.showCode();
    const code = codeOf(mac);
    fullDisks.add("Mac");
    anders.computers.add(code);
    await timePasses();
    expect(mac.meetings()).toEqual({});
    expect(mac.computers.read().code).toMatchObject(code);
    expect(mac.computers.read().code?.isFound).toBeUndefined();
    expect(anders.computers.read().adding?.state).toBe("reaching");
    fullDisks.delete("Mac");
    await timePasses();
    expect(anders.computers.read().adding?.state).toBe("added");
  });

  it("says that a shut-out is not on the disk, and shuts the computer out all the same", async () => {
    await added();
    fullDisks.add("Anders's phone");
    expect(await anders.computers.shutOut({ identity: mac.identity })).toBe("notSaved");
    expect(anders.computers.read().computers).toEqual([]);
    expect(await anders.computers.rename({ identity: mac.identity, name: "x" })).toBe("notFound");
  });

  it("a code that was taken back while it is used twice gives no word", async () => {
    mac.computers.showCode();
    const code = codeOf(mac);
    const { signAsIdentity } = mac.drives;
    mac.drives.signAsIdentity = (message) => {
      mac.computers.hideCode();
      return signAsIdentity.call(mac.drives, message);
    };
    anders.computers.add(code);
    anders.computers.devicesChanged();
    await timePasses(CLAIM_AGAIN_MS * 3);
    expect(mac.computers.read().owner).toBeUndefined();
    expect(anders.computers.read().computers).toEqual([]);
  });

  it("leaves the topic of a code some time after it ended", async () => {
    await added();
    const [codeTopic] = [...mac.topics];
    anders.computers.stopAdding();
    await timePasses(COMPUTER_CODE_MS);
    expect(codeTopic === undefined || mac.topics.has(codeTopic)).toBe(false);
    expect(mac.topics.size).toBe(1);
  });

  it("a person who stops while the list is signed adds nothing", async () => {
    mac.computers.showCode();
    anders.computers.add(codeOf(mac));
    const { signAsIdentity } = anders.drives;
    anders.drives.signAsIdentity = (message) => {
      anders.computers.stopAdding();
      return signAsIdentity.call(anders.drives, message);
    };
    await timePasses();
    expect(anders.computers.read()).toEqual({
      isComputer: true,
      canShowCode: true,
      computers: [],
    });
  });
});

describe("somebody who only knows the computer's identity", () => {
  it("gets no answer without the code", async () => {
    mac.computers.showCode();
    const { secret } = codeOf(mac);
    const topic = sha256(`justus-computer/v1:${secret}`);
    ben.topics.add(topic);
    await mac.computers.hear(
      { kind: "computerClaim", topic, proof: random(), name: "Kim" },
      { conn: ben.conn, sender: ben.identity },
    );
    expect(ben.heard).toEqual([]);
    expect(mac.computers.read().owner).toBeUndefined();
  });

  it("cannot take the computer's place: the phone answers only the one in the code", async () => {
    mac.computers.showCode();
    const code = codeOf(mac);
    on = [anders, ben];
    ben.topics.add(sha256(`justus-computer/v1:${code.secret}`));
    anders.computers.add(code);
    await timePasses();
    expect(ben.heard).toEqual([]);
    expect(anders.computers.read().adding?.state).toBe("reaching");
  });

  it("cannot be put in the link unseen: its ID is another one, and the computer that shows the code is not added", async () => {
    mac.computers.showCode();
    const swapped = { ...codeOf(mac), computer: ben.identity };
    expect(idOf(swapped.computer)).not.toBe(idOf(mac.identity));
    anders.computers.add(swapped);
    await timePasses();
    expect(anders.computers.read().computers).toEqual([]);
    expect(mac.computers.read().owner).toBeUndefined();
  });
});

describe("the person's computers", () => {
  it("show their albums on the phone, and not on a computer that belongs to somebody", async () => {
    await added();
    const onPhone = anders.computers
      .read()
      .computers.find(({ identity }) => identity === mac.identity);
    const onComputer = mac.computers
      .read()
      .computers.find(({ identity }) => identity === mac.identity);
    expect(onPhone?.albums).toEqual([{ id: "garden", photosLeft: 2 }]);
    expect(onComputer).not.toHaveProperty("albums");
  });

  it("get a new name", async () => {
    await added();
    await anders.computers.rename({ identity: mac.identity, name: "Home Mac" });
    await timePasses();
    const names = [anders, mac].map(({ computers }) => computers.read().computers[0]?.name);
    expect(names).toEqual(["Home Mac", "Home Mac"]);
    expect(await anders.computers.rename({ identity: ben.identity, name: "Ben" })).toBe("notFound");
  });

  it("hear a new name of the person, and nobody else's", async () => {
    await added();
    mac.computers.personNamed({ identity: anders.identity, name: "Anders J" });
    mac.computers.personNamed({ identity: ben.identity, name: "Ben" });
    expect(mac.computers.read().owner).toMatchObject({
      identity: anders.identity,
      name: "Anders J",
    });
  });

  it("can be shut out, and the computer hears so", async () => {
    await added();
    await anders.computers.shutOut({ identity: mac.identity });
    await timePasses();
    expect(anders.computers.read().computers).toEqual([]);
    expect(mac.computers.read()).toEqual({
      isComputer: true,
      computers: [],
      owner: { identity: anders.identity, name: "Anders's phone", isShutOut: true },
    });
    expect(mac.computers.showCode()).toBe("owned");
  });

  it("can be shut out also when it gave its word to somebody else since", async () => {
    await added();
    const text = { v: 1, person: ben.identity, from: mac.identity, counter: 9 } as const;
    const [error, word] = await writeMyPerson((m) => mac.drives.signAsIdentity(m), text);
    if (error) throw error;
    const [, list] = await writeDeviceList((m) => ben.drives.signAsIdentity(m), {
      v: 1,
      person: ben.identity,
      from: ben.identity,
      counter: 1,
      computers: [{ identity: mac.identity, name: "Mac" }],
      shutOut: [],
    });
    if (list === null) throw new Error("no list");
    anders.devices.put({ person: ben.identity, lists: [list], words: [word] });
    expect(await anders.computers.shutOut({ identity: mac.identity })).toBeUndefined();
    expect(anders.computers.read().computers).toEqual([]);
    expect(
      relationTo(anders.devices.known(), { person: anders.identity, identity: mac.identity }),
    ).toBe("shutOut");
  });

  it("can be shut out before they gave their word", async () => {
    const { identity: person } = anders;
    const computers = [{ identity: mac.identity, name: "Mac" }];
    const text = { v: 1, person, from: person, counter: 1, computers, shutOut: [] } as const;
    const [error, list] = await writeDeviceList((m) => anders.drives.signAsIdentity(m), text);
    if (error) throw error;
    anders.devices.put({ person, lists: [list], words: [] });
    expect(await anders.computers.shutOut({ identity: mac.identity })).toBeUndefined();
    expect(anders.devices.known()[person]?.shutOut).toEqual([mac.identity]);
  });

  it("can be added again when the person's new phone took over without them", async () => {
    await added();
    expect(mac.computers.showCode()).toBe("owned");
    leftOutBy = anders.identity;
    expect(mac.computers.read().owner).toBeUndefined();
    expect(mac.computers.showCode()).toBeUndefined();
    ben.computers.add(codeOf(mac));
    await timePasses();
    expect(mac.computers.read().owner).toMatchObject({ identity: ben.identity, isShutOut: false });
  });

  it("still start over when the old phone's no took away who added them", async () => {
    await added();
    expect(mac.computers.startOver({ isWanted: true })).toBeUndefined();
    refusedPhones = new Set([anders.identity]);
    const waiting = { isShutOut: true, willStartOver: true };
    expect(mac.computers.read().owner).toMatchObject(waiting);
    expect(mac.computers.showCode()).toBe("owned");
    expect(mac.computers.startOver({ isWanted: false })).toBeUndefined();
    expect(mac.computers.read().owner).toBeUndefined();
    expect(mac.computers.showCode()).toBeUndefined();
  });

  it("are too many when those of the lost phone still come", async () => {
    toCome = Array.from({ length: 8 }, () => ({ identity: random(), name: "PC" }));
    await added();
    expect(anders.computers.read()).toMatchObject({ computers: [], adding: { state: "full" } });
  });

  it("serve the topic of a new phone also before they know that it is one", () => {
    const secret = "5".repeat(64);
    const before = mac.topics.size;
    expect(mac.computers.keepMeeting(ben.identity, { secret })).toBe(true);
    expect(mac.topics.size).toBe(before);
    expect(mac.computers.keepMeeting(ben.identity, { secret, isNewPhone: true })).toBe(true);
    expect(mac.topics.size).toBe(before + 1);
  });

  it("can start over, also once shut out, and a phone or nobody's computer cannot", async () => {
    expect(mac.computers.startOver({ isWanted: true })).toBe("notOwned");
    await added();
    expect(anders.computers.startOver({ isWanted: true })).toBe("notOwned");
    fullDisks.add("Mac");
    expect(mac.computers.startOver({ isWanted: true })).toBe("notSaved");
    expect(mac.computers.read().owner).not.toHaveProperty("willStartOver");
    fullDisks.clear();
    await anders.computers.shutOut({ identity: mac.identity });
    await timePasses();
    expect(mac.computers.startOver({ isWanted: true })).toBeUndefined();
    expect(mac.computers.read().owner).toEqual({
      identity: anders.identity,
      name: "Anders's phone",
      isShutOut: true,
      willStartOver: true,
    });
    expect(mac.computers.startOver({ isWanted: false })).toBeUndefined();
    expect(mac.computers.read().owner).not.toHaveProperty("willStartOver");
  });

  it("are both kept when two are renamed at once", async () => {
    await added();
    const linux = await deviceOf("Linux computer");
    linux.computers.showCode();
    anders.computers.add(codeOf(linux));
    await timePasses();
    await Promise.all([
      anders.computers.rename({ identity: mac.identity, name: "One" }),
      anders.computers.rename({ identity: linux.identity, name: "Two" }),
    ]);
    const names = anders.computers.read().computers.map(({ name }) => name);
    expect(names.toSorted()).toEqual(["One", "Two"]);
  });
});

describe("a phone that saves as a computer", () => {
  it("a computer that is nobody's can show a code, and the key is gone once it has an owner", async () => {
    expect(mac.computers.read()).toMatchObject({ canShowCode: true });
    await added();
    expect(mac.computers.read()).not.toHaveProperty("canShowCode");
    expect(anders.computers.read()).not.toHaveProperty("canShowCode");
  });

  it("a phone that may show a code shows one", async () => {
    const kari = await deviceOf("Kari's phone", { mayShowCode: true });
    const before = kari.computers.read();
    const refusal = kari.computers.showCode();
    expect({ before, refusal, code: kari.computers.read().code !== undefined }).toEqual({
      before: { isComputer: false, canShowCode: true, computers: [] },
      refusal: undefined,
      code: true,
    });
  });

  it("a phone that may not show a code says it is owned", async () => {
    const kari = await deviceOf("Kari's phone", { mayShowCode: false });
    expect(kari.computers.read()).not.toHaveProperty("canShowCode");
    expect(kari.computers.read()).toMatchObject({ isComputer: false });
    expect(kari.computers.showCode()).toBe("owned");
  });

  it("an added phone is listed with isPhone, and an added computer is not", async () => {
    const kari = await deviceOf("Kari's phone", { mayShowCode: true });
    kari.computers.showCode();
    anders.computers.add(codeOf(kari));
    await timePasses();
    expect(anders.computers.read()).toMatchObject({
      adding: { state: "added" },
      computers: [{ identity: kari.identity, name: "Kari's phone", isPhone: true }],
    });
    await added();
    const onMac = anders.computers
      .read()
      .computers.find(({ identity }) => identity === mac.identity);
    expect(onMac).not.toHaveProperty("isPhone");
  });

  it("renaming an added phone keeps isPhone", async () => {
    const kari = await deviceOf("Kari's phone", { mayShowCode: true });
    kari.computers.showCode();
    anders.computers.add(codeOf(kari));
    await timePasses();
    await anders.computers.rename({ identity: kari.identity, name: "Kari J" });
    await timePasses();
    expect(anders.computers.read().computers).toEqual([
      expect.objectContaining({ identity: kari.identity, name: "Kari J", isPhone: true }),
    ]);
  });

  it("a phone that showed a code and then got albums before the claim is used, and has no owner", async () => {
    const phone = { mayShowCode: true };
    const kari = await deviceOf("Kari's phone", phone);
    kari.computers.showCode();
    const code = codeOf(kari);
    phone.mayShowCode = false;
    anders.computers.add(code);
    await timePasses();
    expect(anders.computers.read()).toMatchObject({ computers: [], adding: { state: "used" } });
    expect(kari.computers.read().owner).toBeUndefined();
  });

  it("a phone that gave its word and has albums since answers the same person's claim again, and not with used", async () => {
    const phone = { mayShowCode: true };
    const kari = await deviceOf("Kari's phone", phone);
    kari.computers.showCode();
    const code = codeOf(kari);
    const { hear } = anders.computers;
    anders.computers.hear = () => Promise.resolve();
    anders.computers.add(code);
    await timePasses();
    expect(anders.computers.read().adding?.state).toBe("reaching");
    phone.mayShowCode = false;
    anders.computers.hear = hear;
    await timePasses(COMPUTER_CODE_MS);
    expect({
      state: anders.computers.read().adding?.state,
      owner: kari.computers.read().owner?.identity,
    }).toEqual({ state: "added", owner: anders.identity });
  });

  it("starts over once added, and says notOwned while nobody's", async () => {
    const kari = await deviceOf("Kari's phone", { mayShowCode: true });
    expect(kari.computers.startOver({ isWanted: true })).toBe("notOwned");
    kari.computers.showCode();
    anders.computers.add(codeOf(kari));
    await timePasses();
    expect(kari.computers.startOver({ isWanted: true })).toBeUndefined();
    expect(kari.computers.read().owner).toMatchObject({ willStartOver: true });
  });
});

describe("a stolen computer that says it is somebody else's", () => {
  interface WordOptions {
    counter: number;
  }

  async function wordOfMac(person: string, options: WordOptions): Promise<Signed> {
    const { counter } = options;
    const text = { v: 1, person, from: mac.identity, counter } as const;
    const [error, word] = await writeMyPerson((m) => mac.drives.signAsIdentity(m), text);
    if (error) throw error;
    return word;
  }

  /** What the Mac sends to take itself away from Anders, with the help of Ben, whom Anders knows. */
  async function toBen(counter: number): Promise<DevicesMessage> {
    const person = ben.identity;
    const computers = [{ identity: mac.identity, name: "Mac" }];
    const text = { v: 1, person, from: person, counter: 1, computers, shutOut: [] } as const;
    const [error, list] = await writeDeviceList((m) => ben.drives.signAsIdentity(m), text);
    if (error) throw error;
    return {
      kind: "devices",
      person,
      lists: [list],
      words: [await wordOfMac(person, { counter })],
    };
  }

  function aboutAnders(): DevicesMessage {
    const bundle = bundleOf(anders.devices.known(), { person: anders.identity });
    if (bundle === undefined) throw new Error("no bundle");
    return { kind: "devices", ...bundle };
  }

  /** Whether the device gives the Mac an album that Anders is in. */
  function isMacServedBy(device: Device): boolean {
    const standings = {
      [anders.identity]: { name: "inAlbum", counter: 1, wasListed: true },
    } as const;
    function whose(identity: string) {
      return device.devices.whose(identity);
    }
    return decideServing(mac.identity, { areListsRead: true, admin: undefined, standings, whose })
      .isServed;
  }

  // Two words under one counter make it nobody's, and a newer one makes it Ben's.
  it.each([1, 2])("stays on the phone's list, by a word with counter %i", async (counter) => {
    await added();
    knownToAll = [ben.identity];
    anders.devices.hear(await toBen(counter), { sender: mac.identity });
    await timePasses();
    const { computers } = anders.computers.read();
    expect(computers.map(({ identity }) => identity)).toEqual([mac.identity]);
    const renamed = { identity: mac.identity, name: "Stolen" };
    expect(await anders.computers.rename(renamed)).toBeUndefined();
    expect(anders.computers.read().computers[0]?.name).toBe("Stolen");
  });

  it("gets nothing from anybody once it is removed there, whatever it sends them", async () => {
    await added();
    const carla = await deviceOf("Carla's phone");
    const dan = await deviceOf("Dan's phone");
    knownToAll = [anders.identity, ben.identity];
    const before = aboutAnders();
    const claim = await toBen(9);
    anders.devices.hear(claim, { sender: mac.identity });
    // Carla hears only of Anders, as somebody who does not know Ben. Dan hears of both.
    carla.devices.hear(before, { sender: mac.identity });
    dan.devices.hear(before, { sender: mac.identity });
    dan.devices.hear(claim, { sender: mac.identity });
    expect(isMacServedBy(carla)).toBe(true);
    expect(await anders.computers.shutOut({ identity: mac.identity })).toBeUndefined();
    expect(anders.computers.read().computers).toEqual([]);
    const later = {
      ...before,
      lists: [],
      words: [await wordOfMac(anders.identity, { counter: 20 })],
    };
    for (const device of [carla, dan]) {
      device.devices.hear(aboutAnders(), { sender: anders.identity });
      for (const message of [before, claim, later, await toBen(30)]) {
        device.devices.hear(message, { sender: mac.identity });
      }
      expect(device.devices.whose(mac.identity).isShutOut).toBe(true);
      expect(isMacServedBy(device)).toBe(false);
    }
  });
});
