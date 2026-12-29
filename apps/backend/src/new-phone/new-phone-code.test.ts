import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../../test/fakes/fake-world";
import { createDeviceMessages, type DeviceMessages } from "../devices/device-messages";
import { writeDeviceList, writeMyPerson } from "../devices/device-texts";
import { isOnList, type KnownDevices, NO_DEVICES, relationTo } from "../devices/known-devices";
import type { Meetings } from "../devices/meetings";
import { TELL_SETTLE_MS } from "../devices/news-teller";
import type { FriendMessage } from "../membership/records";
import type { DriveStore, OpenResult } from "../ports/drive-store";
import { type NewPhones, NO_NEW_PHONES } from "./namings";
import {
  BRING_AGAIN_MS,
  createNewPhoneCodes,
  isNewPhoneCodeMessage,
  type NewPhoneCodeMessage,
  type NewPhoneCodes,
  PHONE_CODE_MS,
} from "./new-phone-code";
import { createNewPhoneMessages, type NewPhoneMessages } from "./new-phone-messages";
import { SILENCE_MS } from "./new-phones";
import { type NewPhoneText, writeNewPhone } from "./new-phone-texts";

interface Device {
  conn: number;
  identity: string;
  drives: DriveStore;
  devices: DeviceMessages;
  newPhones: NewPhoneMessages;
  codes: NewPhoneCodes;
  topics: Set<string>;
  heard: NewPhoneCodeMessage[];
  removed: string[];
  /** Whether the next start deletes everything. */
  isAsked: () => boolean;
  meetings: () => Meetings;
}

const hub = createFakeHub();
/** Every device there is. */
let all: Device[];
/** Those that are switched online. */
let online: Set<Device>;
let conns = 0;
let secrets = 0;
let isDiskFull: boolean;
/** The messages about a code that do not arrive. */
let lost: Set<NewPhoneCodeMessage["kind"]>;
let used: Set<string>;
/** Those that Justus calls computers, by name. */
const COMPUTERS = ["Mac"];

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** Devices meet on a topic they share, and the two that know each other's meeting stay together. */
function peersOf(device: Device): Device[] {
  if (!online.has(device)) return [];
  return [...online].filter((other) => {
    if (other === device) return false;
    const isOnTopic = [...device.topics].some((topic) => other.topics.has(topic));
    const theirs = device.meetings()[other.identity]?.secret;
    const isMeeting = theirs !== undefined && other.meetings()[device.identity]?.secret === theirs;
    return isOnTopic || isMeeting;
  });
}

/** Computers of nobody, by identity: somebody uses one as their phone. */
const desktops = new Set<string>();

async function deviceOf(name: string): Promise<Device> {
  const drives = createFakeDriveStore({ hub, node: addFakeNode(hub) });
  const identity = (await drives.openOwn()).key.toLowerCase();
  let known: KnownDevices = NO_DEVICES;
  let phones: NewPhones = NO_NEW_PHONES;
  let meetings: Meetings = {};
  function send(conn: number, message: FriendMessage): boolean {
    const other = peersOf(device).find((each) => each.conn === conn);
    if (other === undefined) return false;
    if (message.kind === "devices") other.devices.hear(message, { sender: identity });
    if (message.kind === "newPhone") other.newPhones.hear(message, { sender: identity });
    if (isNewPhoneCodeMessage(message) && !lost.has(message.kind)) {
      other.heard.push(message);
      void other.codes.hear(message, { conn: device.conn, sender: identity });
    }
    return true;
  }
  function keep<Value>(set: (kept: Value) => void) {
    return (kept: Value) => {
      if (isDiskFull) throw new Error("the disk is full");
      set(kept);
    };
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
      Promise.resolve(all.find((each) => each.conn === conn)?.identity),
    send,
    now: () => Date.now(),
    log() {},
  };
  const devices = createDeviceMessages({
    ...shared,
    kept: { load: () => known, save: keep((devicesNow: KnownDevices) => (known = devicesNow)) },
    isKnown: () => true,
    isClose: () => true,
    mayHearAbout: () => true,
    refusedPhones: () => newPhones.refused(),
    changed: () => newPhones.mayDecide(),
  });
  const newPhones = createNewPhoneMessages({
    ...shared,
    kept: { load: () => phones, save: keep((phonesNow: NewPhones) => (phones = phonesNow)) },
    computers: {
      relationTo: (options) => relationTo(devices.known(), options),
      hasList: (phone) => (devices.known()[phone]?.lists.length ?? 0) > 0,
      isOnList: (options) => isOnList(devices.known(), options),
      isShutOutBy: ({ person, identity: computer }) =>
        devices.known()[person]?.shutOut.includes(computer) ?? false,
    },
    isClose: () => false,
    isPerson: () => false,
    baseOf: devices.whose,
    mayHearAbout: () => true,
    changed: () => codes.mayGoOn(),
  });
  const topics = new Set<string>();
  const removed: string[] = [];
  let isAsked = false;
  const codes = createNewPhoneCodes({
    ...shared,
    startsOverAsComputer() {
      const isComputer = COMPUTERS.includes(name) || desktops.has(identity);
      return isComputer && devices.whose(identity).person !== identity;
    },
    startOver: {
      isAsked: () => isAsked,
      ask: () => keep((asked: boolean) => (isAsked = asked))(true),
      cancel: () => keep((asked: boolean) => (isAsked = asked))(false),
    },
    ownName: () => name,
    owner() {
      const { person, isShutOut } = devices.whose(identity);
      return person === identity || isShutOut ? undefined : { person, name: "Anders" };
    },
    isUsed: () => used.has(identity),
    digest: sha256,
    random: () => sha256(`secret ${(secrets += 1)}`),
    devices,
    newPhones,
    meetings: () => meetings,
    keepMeeting(other, meeting) {
      if (isDiskFull) return false;
      meetings = { ...meetings, [other]: meeting };
      return true;
    },
    tellAgain() {},
    serveTopic: (topic) => void topics.add(topic),
    leaveTopic: (topic) => void topics.delete(topic),
    shutOut: ({ identity: computer }) => {
      removed.push(computer);
      return Promise.resolve(undefined);
    },
    changed() {},
  });
  conns += 1;
  const device: Device = {
    conn: conns,
    identity,
    drives,
    devices,
    newPhones,
    codes,
    topics,
    heard: [],
    removed,
    isAsked: () => isAsked,
    meetings: () => meetings,
  };
  all.push(device);
  online.add(device);
  devices.start();
  newPhones.start();
  codes.start();
  return device;
}

let old: Device;
let mac: Device;
let fresh: Device;
let other: Device;

function valueOf<Text>(result: OpenResult<Text>): Text {
  const [error, text] = result;
  if (error) throw error;
  return text;
}

/** The Mac is the old phone's, and the old phone is off. */
beforeEach(async () => {
  vi.useFakeTimers({ now: 1_000_000 });
  all = [];
  online = new Set();
  used = new Set();
  isDiskFull = false;
  lost = new Set();
  old = await deviceOf("Old phone");
  mac = await deviceOf("Mac");
  fresh = await deviceOf("New phone");
  other = await deviceOf("Another phone");
  const person = old.identity;
  const computers = [{ identity: mac.identity, name: "Home Mac" }];
  const list = { v: 1, person, from: person, counter: 1, computers, shutOut: [] } as const;
  const word = { v: 1, person, from: mac.identity, counter: 1 } as const;
  const [signedList, signedWord] = await Promise.all([
    writeDeviceList((message) => old.drives.signAsIdentity(message), list),
    writeMyPerson((message) => mac.drives.signAsIdentity(message), word),
  ]);
  const bundle = { person, lists: [valueOf(signedList)], words: [valueOf(signedWord)] };
  for (const { devices } of [old, mac]) devices.put(bundle);
  online.delete(old);
});

afterEach(() => {
  for (const { devices, newPhones, codes } of all) {
    codes.close();
    newPhones.close();
    devices.close();
  }
  vi.useRealTimers();
});

async function timePasses(ms = BRING_AGAIN_MS): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

function codeOf(computer: Device) {
  const { code } = computer.codes.read();
  if (code === undefined) throw new Error("no code shows");
  return { secret: code.secret, computer: code.computer, name: code.name };
}

async function broughtBack(): Promise<void> {
  expect(mac.codes.showCode()).toBeUndefined();
  expect(fresh.codes.bring(codeOf(mac))).toBeUndefined();
  await timePasses();
}

describe("a new phone with the code of a computer", () => {
  it("is named, agrees, and may be looked at while the old phone can say no", async () => {
    await broughtBack();
    const came = fresh.codes.read();
    expect(came.bringing).toMatchObject({ state: "came", person: "Anders", name: "Mac" });
    expect(came.cameBack).toMatchObject({ computer: "Mac", state: "waiting" });
    const wait = (came.cameBack?.endsAt ?? 0) - Date.now();
    expect(wait).toBeGreaterThan(SILENCE_MS - BRING_AGAIN_MS * 2);
    expect(mac.codes.read().named).toMatchObject({ state: "waiting", isOnline: true });
    expect(fresh.newPhones.whose(fresh.identity).person).toBe(old.identity);
    // The code did its work.
    expect(mac.codes.read().code).toBeUndefined();
  });

  it("takes the old phone's place after a day", async () => {
    await broughtBack();
    await timePasses(SILENCE_MS + 60_000);
    expect(fresh.codes.read().cameBack).toMatchObject({ state: "followed" });
    expect(mac.codes.read().named).toMatchObject({ state: "followed" });
  });

  it("goes when the old phone comes back and says no, and so does the computer that named it", async () => {
    await broughtBack();
    await timePasses(SILENCE_MS + 60_000);
    // The old phone and the Mac meet as they always did.
    online.add(old);
    old.topics.add("home");
    mac.topics.add("home");
    mac.newPhones.mayTellMore();
    await timePasses(TELL_SETTLE_MS * 4);
    // It only heard now, so by its own clock the day starts now.
    expect(old.codes.read().questions).toMatchObject([
      { phone: fresh.identity, computer: "Home Mac", isFollowed: false },
    ]);
    await old.codes.answer({ phone: fresh.identity, isMine: false });
    expect(old.removed).toEqual([mac.identity]);
    await timePasses(TELL_SETTLE_MS * 4);
    expect(old.codes.read()).toEqual({ questions: [] });
    expect(fresh.codes.read().cameBack).toMatchObject({ state: "refused" });
    expect(mac.codes.read().named).toMatchObject({ state: "refused" });
  });

  it("comes in at once when the old phone says yes, and the computer stays", async () => {
    online.add(old);
    old.topics.add("home");
    mac.topics.add("home");
    await broughtBack();
    await timePasses(TELL_SETTLE_MS * 4);
    const [question] = old.codes.read().questions;
    expect(question).toMatchObject({ phone: fresh.identity, isFollowed: false });
    expect(question?.endsAt).toBeGreaterThan(Date.now());
    await old.codes.answer({ phone: fresh.identity, isMine: true });
    await timePasses(TELL_SETTLE_MS * 4);
    expect(old.removed).toEqual([]);
    expect(old.codes.read()).toEqual({ questions: [], isMoved: true });
    expect(fresh.codes.read().cameBack).toMatchObject({ state: "followed" });
    expect(await old.codes.answer({ phone: other.identity, isMine: true })).toBe("notFound");
  });
});

it("meets the new phone again when the connection goes before its yes arrives", async () => {
  mac.codes.showCode();
  fresh.codes.bring(codeOf(mac));
  await vi.waitFor(() => expect(fresh.codes.read().bringing?.state).toBe("came"));
  expect(mac.meetings()[fresh.identity]).toMatchObject({
    secret: fresh.meetings()[mac.identity]?.secret,
    isNewPhone: true,
  });
});

it("brings back a second new phone when the first one broke too", async () => {
  await broughtBack();
  await timePasses(SILENCE_MS + 60_000);
  online.delete(fresh);
  mac.codes.showCode();
  other.codes.bring(codeOf(mac));
  await timePasses();
  expect(other.codes.read().bringing?.state).toBe("came");
  expect(other.newPhones.whose(other.identity)).toEqual({
    person: old.identity,
    isShutOut: false,
  });
  await timePasses(SILENCE_MS + 60_000);
  const speakers = [mac, other].map(({ newPhones }) => newPhones.phoneNow(old.identity));
  expect(speakers).toEqual([other.identity, other.identity]);
});

describe("starting a phone over", () => {
  /** The old phone meets the Mac, which named the new one. */
  async function replaced(): Promise<void> {
    online.add(old);
    old.topics.add("home");
    mac.topics.add("home");
    await broughtBack();
    await timePasses(TELL_SETTLE_MS * 4);
    await timePasses(SILENCE_MS + 60_000);
    expect(old.codes.read().isMoved).toBe(true);
  }

  it("is refused while the phone is somebody's, also while a new one waits", async () => {
    expect(other.codes.startOver({ isWanted: true })).toBe("notReplaced");
    online.add(old);
    old.topics.add("home");
    mac.topics.add("home");
    await broughtBack();
    await timePasses(TELL_SETTLE_MS * 4);
    expect(old.codes.read().questions).toHaveLength(1);
    const asked = [old, fresh, mac].map(({ codes }) => codes.startOver({ isWanted: true }));
    expect(asked).toEqual(["notReplaced", "notReplaced", "notReplaced"]);
    expect(all.some((device) => device.isAsked())).toBe(false);
  });

  it("is for a phone that was replaced, and can be taken back", async () => {
    await replaced();
    expect(fresh.codes.startOver({ isWanted: true })).toBe("notReplaced");
    expect(old.codes.startOver({ isWanted: true })).toBeUndefined();
    expect(old.codes.read()).toMatchObject({ isMoved: true, willStartOver: true });
    // News that changes nothing about it.
    old.newPhones.mayDecide();
    old.codes.mayGoOn();
    expect(old.isAsked()).toBe(true);
    expect(old.codes.startOver({ isWanted: false })).toBeUndefined();
    expect(old.codes.read()).not.toHaveProperty("willStartOver");
  });

  it("is off again once the phone says no, before that no is saved", async () => {
    await replaced();
    old.codes.startOver({ isWanted: true });
    const said = old.codes.answer({ phone: fresh.identity, isMine: false });
    expect([old.isAsked(), old.codes.read().isMoved]).toEqual([false, true]);
    expect(await said).toBeUndefined();
    expect(old.codes.read()).toEqual({ questions: [] });
    expect(old.codes.startOver({ isWanted: true })).toBe("notReplaced");
  });

  it("says when the disk is full, and a no waits until it is off", async () => {
    await replaced();
    isDiskFull = true;
    expect(old.codes.startOver({ isWanted: true })).toBe("notSaved");
    isDiskFull = false;
    old.codes.startOver({ isWanted: true });
    isDiskFull = true;
    expect(old.codes.startOver({ isWanted: false })).toBe("notSaved");
    expect(await old.codes.answer({ phone: fresh.identity, isMine: false })).toBe("notSaved");
    expect(old.codes.read()).toMatchObject({ isMoved: true, willStartOver: true });
    expect(old.removed).toEqual([]);
  });

  it("is off again when news from somebody else makes it the person's phone", async () => {
    await replaced();
    old.codes.startOver({ isWanted: true });
    vi.spyOn(old.newPhones, "phoneNow").mockReturnValue(old.identity);
    old.codes.mayGoOn();
    expect(old.isAsked()).toBe(false);
  });

  it("is for a phone that was refused", async () => {
    await replaced();
    await old.codes.answer({ phone: fresh.identity, isMine: false });
    await timePasses(TELL_SETTLE_MS * 4);
    expect(fresh.codes.read().cameBack).toMatchObject({ state: "refused" });
    expect(fresh.codes.startOver({ isWanted: true })).toBeUndefined();
    expect(fresh.codes.read().willStartOver).toBe(true);
    // The computer that named it starts over as somebody's computer.
    expect(mac.codes.startOver({ isWanted: true })).toBe("notReplaced");
  });

  it("is for a computer of nobody that somebody used as their new phone", async () => {
    await replaced();
    await old.codes.answer({ phone: fresh.identity, isMine: false });
    await timePasses(TELL_SETTLE_MS * 4);
    desktops.add(fresh.identity);
    expect(fresh.codes.startOver({ isWanted: true })).toBeUndefined();
    expect(fresh.codes.read().willStartOver).toBe(true);
  });
});

describe("a code for a new phone", () => {
  it("works for one phone", async () => {
    mac.codes.showCode();
    const code = codeOf(mac);
    fresh.codes.bring(code);
    await timePasses();
    other.codes.bring(code);
    await timePasses();
    expect(other.codes.read().bringing?.state).toBe("used");
    expect(mac.newPhones.all().map(({ said }) => said.phone)).toEqual([fresh.identity]);
  });

  it("is too old after a while, or once another one shows", async () => {
    mac.codes.showCode();
    const first = codeOf(mac);
    mac.codes.showCode();
    fresh.codes.bring(first);
    await timePasses();
    expect(fresh.codes.read().bringing?.state).toBe("tooOld");
    const second = codeOf(mac);
    await timePasses(PHONE_CODE_MS);
    expect(mac.codes.read().code).toBeUndefined();
    fresh.codes.bring(second);
    await timePasses();
    expect(fresh.codes.read().bringing?.state).toBe("tooOld");
    expect(mac.newPhones.all()).toEqual([]);
  });

  it("says nothing to who has not got it, and nothing it hears back is believed without it", async () => {
    mac.codes.showCode();
    const { secret } = codeOf(mac);
    const topic = sha256(`justus-new-phone/v1:${secret}`);
    const claim = { kind: "newPhoneClaim", topic, proof: sha256("a guess") } as const;
    await mac.codes.hear(claim, { conn: other.conn, sender: other.identity });
    expect([mac.newPhones.all(), other.heard]).toEqual([[], []]);
    fresh.codes.bring({ secret, computer: other.identity, name: "Mac" });
    const off = { kind: "newPhoneCodeOff", topic, proof: sha256("a guess"), why: "used" } as const;
    await fresh.codes.hear(off, { conn: other.conn, sender: other.identity });
    expect(fresh.codes.read().bringing?.state).toBe("reaching");
  });

  it("is only shown by somebody's computer, and only brought by a phone that is new", async () => {
    expect(old.codes.showCode()).toBe("notOwned");
    expect(other.codes.showCode()).toBe("notOwned");
    used.add(other.identity);
    mac.codes.showCode();
    expect(other.codes.bring(codeOf(mac))).toBe("used");
  });

  it("does not name a phone that got an album while it waited", async () => {
    mac.codes.showCode();
    online.delete(mac);
    fresh.codes.bring(codeOf(mac));
    used.add(fresh.identity);
    online.add(mac);
    await timePasses();
    expect(fresh.codes.read().bringing?.state).toBe("notNew");
    expect(fresh.newPhones.all()).toEqual([]);
  });

  it("gives up when nobody answers, and when the person stops", async () => {
    mac.codes.showCode();
    online.delete(mac);
    fresh.codes.bring(codeOf(mac));
    await timePasses(PHONE_CODE_MS);
    expect(fresh.codes.read().bringing?.state).toBe("tooOld");
    fresh.codes.bring(codeOf({ ...mac, codes: { ...mac.codes, read: () => lastShown() } }));
    fresh.codes.stopBringing();
    expect(fresh.codes.read().bringing).toBeUndefined();
    expect(fresh.topics.size).toBe(0);
  });

  it("goes on once there is space on the disk", async () => {
    mac.codes.showCode();
    const code = codeOf(mac);
    isDiskFull = true;
    fresh.codes.bring(code);
    await timePasses();
    expect(fresh.codes.read().bringing?.state).toBe("reaching");
    isDiskFull = false;
    await timePasses();
    expect(fresh.codes.read().bringing?.state).toBe("came");
  });
});

function lastShown() {
  const secret = sha256("a code from before");
  return {
    questions: [],
    code: { secret, computer: mac.identity, name: "Mac", endsAt: Date.now() },
  };
}

describe("the computer signs last", () => {
  /** The old phone is with the Mac. */
  function oldPhoneIsHere(): void {
    online.add(old);
    for (const { topics } of [old, mac]) topics.add("home");
  }

  function kindsHeardBy(device: Device): string[] {
    return device.heard.map(({ kind }) => kind);
  }

  /** The phone brought the code, and nothing it agreed to arrived. */
  async function offered(): Promise<Extract<NewPhoneCodeMessage, { kind: "newPhoneOffer" }>> {
    lost = new Set(["newPhoneAgreed"]);
    await broughtBack();
    lost.clear();
    const offer = fresh.heard.find((message) => message.kind === "newPhoneOffer");
    if (offer === undefined) throw new Error("not offered");
    return offer;
  }

  interface AgreeOptions {
    text: NewPhoneText;
    signer: Device;
    /** Who sends it. */
    from: Device;
  }

  async function agree(secret: string, options: AgreeOptions): Promise<void> {
    const { text, signer, from } = options;
    const topic = sha256(`justus-new-phone/v1:${secret}`);
    const proof = sha256(`justus-new-phone-proof/v1:${secret}:${from.identity}:${mac.identity}`);
    const signed = await writeNewPhone((bytes) => signer.drives.signAsIdentity(bytes), text);
    const message = { kind: "newPhoneAgreed", topic, proof, byPhone: valueOf(signed) } as const;
    await mac.codes.hear(message, { conn: from.conn, sender: from.identity });
  }

  it("gives nothing it signed to a phone that never agrees, also months later", async () => {
    oldPhoneIsHere();
    const { text } = await offered();
    const { secret } = codeOf(mac);
    fresh.codes.stopBringing();
    mac.codes.hideCode();
    await timePasses(90 * SILENCE_MS);
    expect(new Set(kindsHeardBy(fresh))).toEqual(new Set(["newPhoneOffer"]));
    expect(mac.codes.read()).toEqual({ questions: [] });
    online.delete(old);
    await agree(secret, { text, signer: fresh, from: fresh });
    expect(fresh.heard.at(-1)).toMatchObject({ kind: "newPhoneCodeOff", why: "tooOld" });
    expect(mac.newPhones.all()).toEqual([]);
  });

  it("shows a phone that agreed and then says nothing, and asks the old phone about it", async () => {
    oldPhoneIsHere();
    lost = new Set(["newPhoneNamed"]);
    await broughtBack();
    fresh.codes.stopBringing();
    online.delete(fresh);
    await timePasses(TELL_SETTLE_MS * 4);
    expect(fresh.newPhones.all()).toEqual([]);
    expect(mac.codes.read().named).toMatchObject({ state: "waiting", isOnline: false });
    expect(old.codes.read().questions).toMatchObject([{ phone: fresh.identity }]);
    await old.codes.answer({ phone: fresh.identity, isMine: false });
    await timePasses(TELL_SETTLE_MS * 4);
    expect(mac.codes.read().named).toMatchObject({ state: "refused" });
  });

  it("sends nothing it signed while the disk is full", async () => {
    const { text } = await offered();
    isDiskFull = true;
    await agree(codeOf(mac).secret, { text, signer: fresh, from: fresh });
    await timePasses();
    expect(kindsHeardBy(fresh)).not.toContain("newPhoneNamed");
    expect(mac.newPhones.all()).toEqual([]);
    expect(fresh.codes.read().bringing?.state).toBe("reaching");
    isDiskFull = false;
    await timePasses();
    expect(fresh.codes.read().bringing?.state).toBe("came");
  });

  it("says it again when its last message got lost, also after the code ended", async () => {
    lost = new Set(["newPhoneNamed"]);
    await broughtBack();
    expect(fresh.codes.read().bringing?.state).toBe("reaching");
    expect(mac.codes.read().code).toBeUndefined();
    lost.clear();
    await timePasses();
    expect(fresh.codes.read().bringing?.state).toBe("came");
    expect(fresh.newPhones.all().map(({ said }) => said)).toEqual(
      mac.newPhones.all().map(({ said }) => said),
    );
  });

  it("names a slow phone that agrees in the last minute of the code", async () => {
    const { text } = await offered();
    lost = new Set(["newPhoneAgreed"]);
    await timePasses(PHONE_CODE_MS - 60_000);
    expect(mac.newPhones.all()).toEqual([]);
    lost.clear();
    await timePasses();
    expect(fresh.codes.read().bringing?.state).toBe("came");
    // However often the phone asked, it was asked to sign one text.
    expect(mac.newPhones.all().map(({ said }) => said)).toEqual([text]);
  });

  it("takes no agreement that is about something else, or signed or sent by another device", async () => {
    const { text } = await offered();
    const { secret } = codeOf(mac);
    const signs = vi.spyOn(mac.drives, "signAsIdentity");
    const swapped = { ...text, counter: text.counter + 1 };
    const stranger = { ...text, phone: other.identity };
    await agree(secret, { text: swapped, signer: fresh, from: fresh });
    await agree(secret, { text, signer: other, from: fresh });
    await agree(secret, { text: stranger, signer: other, from: fresh });
    expect(kindsHeardBy(fresh)).not.toContain("newPhoneNamed");
    for (const { topics } of [other, mac]) topics.add("home");
    await agree(secret, { text, signer: fresh, from: other });
    await agree(secret, { text: stranger, signer: other, from: other });
    expect(kindsHeardBy(other)).toEqual(["newPhoneCodeOff", "newPhoneCodeOff"]);
    expect(mac.newPhones.all()).toEqual([]);
    expect(signs).not.toHaveBeenCalled();
  });

  it("takes no agreement before it made an offer", async () => {
    mac.codes.showCode();
    const { secret } = codeOf(mac);
    const text = { v: 1, old: old.identity, phone: fresh.identity } as const;
    const madeUp = { ...text, computer: mac.identity, counter: 1 };
    await agree(secret, { text: madeUp, signer: fresh, from: fresh });
    expect([mac.newPhones.all(), fresh.heard]).toEqual([[], []]);
  });

  it("does not come in by a naming the phone did not agree to", async () => {
    const { text, topic, proof } = await offered();
    const swapped = { ...text, counter: text.counter + 1 };
    const signed = await writeNewPhone((bytes) => mac.drives.signAsIdentity(bytes), swapped);
    const message = { kind: "newPhoneNamed", topic, proof, named: valueOf(signed) } as const;
    await fresh.codes.hear(message, { conn: mac.conn, sender: mac.identity });
    expect(fresh.codes.read().bringing?.state).toBe("reaching");
    expect(fresh.newPhones.all()).toEqual([]);
  });

  it("lets a phone in with a new code when it was named and never heard so, also a day later", async () => {
    other.topics.add("home");
    mac.topics.add("home");
    lost = new Set(["newPhoneNamed"]);
    await broughtBack();
    // It ended before it heard.
    fresh.codes.stopBringing();
    lost.clear();
    await timePasses(SILENCE_MS + 60_000);
    expect(mac.newPhones.phoneNow(old.identity)).toBe(fresh.identity);
    expect(fresh.newPhones.all()).toEqual([]);
    await broughtBack();
    expect(fresh.codes.read().bringing?.state).toBe("came");
    expect(mac.codes.read().code).toBeUndefined();
    expect(mac.codes.read().named).toMatchObject({ state: "followed" });
    expect(mac.newPhones.all()).toHaveLength(1);
  });
});
