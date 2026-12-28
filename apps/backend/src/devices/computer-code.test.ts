import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../../test/fakes/fake-world";
import type { DriveStore } from "../ports/drive-store";
import {
  CLAIM_AGAIN_MS,
  COMPUTER_CODE_MS,
  type ComputerCodeMessage,
  type ComputerCodes,
  createComputerCodes,
} from "./computer-code";
import { createDeviceMessages, type DeviceMessages, type DevicesMessage } from "./device-messages";
import { type KnownDevices, NO_DEVICES } from "./known-devices";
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

async function deviceOf(name: string): Promise<Device> {
  const drives = createFakeDriveStore({ hub, node: addFakeNode(hub) });
  const identity = (await drives.openOwn()).key.toLowerCase();
  const topics = new Set<string>();
  const heard: ComputerCodeMessage[] = [];
  let known: KnownDevices = NO_DEVICES;
  let meetings: Meetings = NO_MEETINGS;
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
    kept: { load: () => known, save: (value) => void (known = value) },
    isKnown: () => true,
    mayHearAbout: () => true,
    changed: () => computers.devicesChanged(),
  });
  const computers = createComputerCodes({
    ...shared,
    ownName: () => name,
    digest: sha256,
    random,
    devices,
    meetings: {
      load: () => meetings,
      save(value) {
        meetings = meetingsFromJson(JSON.parse(JSON.stringify(meetingsToJson(value)))) ?? {};
      },
    },
    serveTopic: (topic) => void topics.add(topic),
    leaveTopic: (topic) => void topics.delete(topic),
    changed() {},
    now: () => Date.now(),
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
      computers: [listed],
      owner: { identity: anders.identity, isShutOut: false },
    });
  });

  it("lets the two meet on a topic of their own from then on", async () => {
    await added();
    expect(anders.meetings()[mac.identity]).toBe(mac.meetings()[anders.identity]);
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
    expect(anders.computers.read()).toEqual({ computers: [] });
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

describe("somebody who only knows the computer's identity", () => {
  it("gets no answer without the code", async () => {
    mac.computers.showCode();
    const { secret } = codeOf(mac);
    const topic = sha256(`justus-computer/v1:${secret}`);
    ben.topics.add(topic);
    await mac.computers.hear(
      { kind: "computerClaim", topic, proof: random() },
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
});

describe("the person's computers", () => {
  it("get a new name", async () => {
    await added();
    await anders.computers.rename({ identity: mac.identity, name: "Home Mac" });
    await timePasses();
    const names = [anders, mac].map(({ computers }) => computers.read().computers[0]?.name);
    expect(names).toEqual(["Home Mac", "Home Mac"]);
    expect(await anders.computers.rename({ identity: ben.identity, name: "Ben" })).toBe("notFound");
  });

  it("can be shut out, and the computer hears so", async () => {
    await added();
    await anders.computers.shutOut({ identity: mac.identity });
    await timePasses();
    expect(anders.computers.read().computers).toEqual([]);
    expect(mac.computers.read()).toEqual({
      computers: [],
      owner: { identity: anders.identity, isShutOut: true },
    });
    expect(mac.computers.showCode()).toBe("owned");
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
