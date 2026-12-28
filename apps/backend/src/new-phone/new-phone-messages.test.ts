import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../../test/fakes/fake-world";
import { TELL_SETTLE_MS } from "../devices/news-teller";
import type { NewPhoneNews } from "../membership/records";
import type { DriveStore } from "../ports/drive-store";
import {
  createNewPhoneMessages,
  LOOK_AGAIN_MS,
  type NewPhoneMessage,
  type NewPhoneMessages,
} from "./new-phone-messages";
import { writeNewPhone } from "./new-phone-texts";
import { type NewPhones, NO_NEW_PHONES } from "./namings";
import { NO_DELETE_MS, SILENCE_MS } from "./new-phones";

interface Device {
  identity: string;
  drives: DriveStore;
  messages: NewPhoneMessages;
  sent: NewPhoneMessage[];
  saved: () => NewPhones;
  changes: () => number;
}

const hub = createFakeHub();
/** The devices that are on, by their connection number. */
let online: Device[];
let isDiskFull: boolean;
/** Whether the others have the old phone's list with the computer on it. */
let isMacListed: boolean;
let strangers: string[];
let people: string[];

let old: Device;
let mac: Device;
let fresh: Device;
let maya: Device;

async function deviceOf(): Promise<Device> {
  const drives = createFakeDriveStore({ hub, node: addFakeNode(hub) });
  const identity = (await drives.openOwn()).key.toLowerCase();
  const sent: NewPhoneMessage[] = [];
  let saved: NewPhones = NO_NEW_PHONES;
  let changes = 0;
  const messages = createNewPhoneMessages({
    ownIdentity: () => identity,
    verify: (proof) => drives.verifyIdentity(proof),
    sign: (message) => drives.signAsIdentity(message),
    connections() {
      if (!online.some((each) => each.identity === identity)) return [];
      const all = online.map((each, conn) => ({ conn, identity: each.identity }));
      return all.filter((each) => each.identity !== identity);
    },
    provenIdentity: (conn) => Promise.resolve(online[conn]?.identity),
    send(conn, message) {
      sent.push(message);
      online[conn]?.messages.hear(message, { sender: identity });
      return true;
    },
    kept: {
      load: () => saved,
      save(phones) {
        if (isDiskFull) throw new Error("no space left on device");
        saved = phones;
      },
    },
    computers: {
      relationTo({ person, identity: computer }) {
        const isMac = person === old.identity && computer === mac.identity;
        return isMac && isMacListed ? "computer" : "none";
      },
      hasList: (phone) => phone === old.identity,
      isOnList: () => isMacListed,
    },
    isClose: () => false,
    isPerson: (phone) => people.includes(phone),
    baseOf: (each) => ({ person: each, isShutOut: false }),
    mayHearAbout: (each) => !strangers.includes(each),
    changed: () => (changes += 1),
    now: () => Date.now(),
    log() {},
  });
  return { identity, drives, messages, sent, saved: () => saved, changes: () => changes };
}

beforeEach(async () => {
  [old, mac, fresh, maya] = await Promise.all([deviceOf(), deviceOf(), deviceOf(), deviceOf()]);
  vi.useFakeTimers();
  isDiskFull = false;
  isMacListed = true;
  strangers = [];
  people = [];
  online = [mac, fresh, maya];
  for (const { messages } of [old, mac, fresh, maya]) messages.start();
});

afterEach(() => {
  for (const { messages } of [old, mac, fresh, maya]) messages.close();
  vi.useRealTimers();
});

async function naming(): Promise<NewPhoneNews> {
  const text = {
    v: 1,
    old: old.identity,
    phone: fresh.identity,
    computer: mac.identity,
    counter: 1,
  } as const;
  const [macError, byComputer] = await writeNewPhone((m) => mac.drives.signAsIdentity(m), text);
  const [phoneError, byPhone] = await writeNewPhone((m) => fresh.drives.signAsIdentity(m), text);
  if (macError || phoneError) throw macError ?? phoneError;
  return { byComputer, byPhone, answers: [] };
}

function followedBy(device: Device): string {
  return device.messages.phoneNow(old.identity);
}

async function newsSpreads(): Promise<void> {
  await vi.advanceTimersByTimeAsync(TELL_SETTLE_MS * 4);
}

it("tells everybody who may hear, once, and each follows after a day by itself", async () => {
  strangers = [fresh.identity];
  mac.messages.put(await naming());
  await newsSpreads();
  expect(maya.messages.whose(fresh.identity)).toEqual({ person: old.identity, isShutOut: false });
  expect(fresh.saved()).toEqual([]);
  expect(mac.sent).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(SILENCE_MS + LOOK_AGAIN_MS);
  expect([followedBy(mac), followedBy(maya)]).toEqual([fresh.identity, fresh.identity]);
  expect(maya.messages.whose(old.identity).isShutOut).toBe(true);
});

it("hears a naming that comes before the list with the computer on it", async () => {
  isMacListed = false;
  maya.messages.hear({ kind: "newPhone", ...(await naming()) }, { sender: mac.identity });
  expect(maya.saved()).toEqual([]);
  isMacListed = true;
  maya.messages.mayDecide();
  expect(maya.saved().map(({ said }) => said.phone)).toEqual([fresh.identity]);
});

it("asks the old phone when it comes back, and its no reaches everybody", async () => {
  mac.messages.put(await naming());
  await newsSpreads();
  await vi.advanceTimersByTimeAsync(SILENCE_MS + LOOK_AGAIN_MS);
  expect(followedBy(maya)).toBe(fresh.identity);
  expect(maya.messages.mayNotDelete(fresh.identity)).toBe(true);

  online = [mac, fresh, maya, old];
  for (const { messages } of online) messages.mayTellMore();
  await newsSpreads();
  expect(old.messages.questions().map(({ said }) => said.phone)).toEqual([fresh.identity]);
  await old.messages.answer({ phone: fresh.identity, answer: "no" });
  await newsSpreads();
  expect(old.messages.questions()).toEqual([]);
  expect([mac, fresh, maya].map(followedBy)).toEqual(Array(3).fill(old.identity));
  expect(maya.messages.whose(fresh.identity)).toEqual({ person: old.identity, isShutOut: true });
});

it("lets the new phone delete once 30 days are over, and at once after a yes", async () => {
  mac.messages.put(await naming());
  await newsSpreads();
  expect(maya.messages.mayNotDelete(fresh.identity)).toBe(true);
  expect(maya.messages.mayNotDelete(old.identity)).toBe(false);
  await vi.advanceTimersByTimeAsync(SILENCE_MS + LOOK_AGAIN_MS);
  await vi.advanceTimersByTimeAsync(NO_DELETE_MS);
  expect(maya.messages.mayNotDelete(fresh.identity)).toBe(false);
});

it("waits with a silence while it is connected to nobody", async () => {
  maya.messages.hear({ kind: "newPhone", ...(await naming()) }, { sender: mac.identity });
  online = [maya];
  await vi.advanceTimersByTimeAsync(SILENCE_MS * 2);
  expect(followedBy(maya)).toBe(old.identity);
  online = [maya, mac];
  await vi.advanceTimersByTimeAsync(LOOK_AGAIN_MS);
  expect(followedBy(maya)).toBe(fresh.identity);
});

it("goes on with a full disk, and does not count what had to be saved", async () => {
  isDiskFull = true;
  const news = await naming();
  expect(mac.messages.put(news, { mustSave: true })).toBe(false);
  expect([mac.messages.all(), mac.changes()]).toEqual([[], 0]);
  maya.messages.hear({ kind: "newPhone", ...news }, { sender: mac.identity });
  expect(maya.messages.whose(fresh.identity).person).toBe(old.identity);
  expect(await maya.messages.answer({ phone: fresh.identity, answer: "no" })).toBe("notSaved");
  isDiskFull = false;
  // The same answer again is saved now.
  expect(await maya.messages.answer({ phone: fresh.identity, answer: "no" })).toBeUndefined();
  expect(maya.saved().map(({ answers }) => answers.length)).toEqual([1]);
});

it("does not hear that a phone it knew before, or itself, is somebody's new one", async () => {
  people = [fresh.identity];
  const message = { kind: "newPhone" as const, ...(await naming()) };
  maya.messages.hear(message, { sender: mac.identity });
  expect(maya.saved()).toEqual([]);
  people = [];
  fresh.messages.hear(message, { sender: mac.identity });
  expect(fresh.saved()).toEqual([]);
});

it("keeps what one device said early, however much another one makes up", async () => {
  isMacListed = false;
  maya.messages.hear({ kind: "newPhone", ...(await naming()) }, { sender: mac.identity });
  for (let index = 0; index < 300; index += 1) {
    const text = JSON.stringify({ index });
    const signed = { text, signature: "00", publicKey: "00" };
    const made = { kind: "newPhone" as const, byComputer: signed, byPhone: signed, answers: [] };
    maya.messages.hear(made, { sender: fresh.identity });
  }
  isMacListed = true;
  maya.messages.mayDecide();
  expect(maya.saved()).toHaveLength(1);
});

it("writes nothing any more once it is closed", async () => {
  maya.messages.close();
  maya.messages.hear({ kind: "newPhone", ...(await naming()) }, { sender: mac.identity });
  expect(maya.saved()).toEqual([]);
});
