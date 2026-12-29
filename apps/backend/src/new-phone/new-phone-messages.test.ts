import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../../test/fakes/fake-world";
import { TELL_SETTLE_MS } from "../devices/news-teller";
import type { NewPhoneNews } from "../membership/records";
import type { DriveStore } from "../ports/drive-store";
import {
  createNewPhoneMessages,
  HEAR_ALL_MS,
  HEAR_FIRST_MS,
  LOOK_AGAIN_MS,
  type NewPhoneMessage,
  type NewPhoneMessages,
} from "./new-phone-messages";
import { writeNewPhone, writePhoneAnswer } from "./new-phone-texts";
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

/** More than are ever on at once. */
const CONNS = 100;
/** Too short for a connection to count as heard. */
const RECONNECT_MS = 4_000;

const hub = createFakeHub();
/** The devices that are on, by their connection number. */
let online: Device[];
/** The device whose connection is a new one each time `reconnects` goes up. */
let restless: Device | undefined;
let reconnects: number;
let isDiskFull: boolean;
/** Whether the others have the old phone's list with the computer on it. */
let isMacListed: boolean;
let strangers: string[];
let people: string[];
/** The computers on the lists of the other phones. */
let lists: Map<string, string[]>;
/** Computers that gave a phone their word. */
let words: Map<string, string>;

let old: Device;
let mac: Device;
let fresh: Device;
let maya: Device;

interface ListedOptions {
  person: string;
  identity: string;
}

function isListed(options: ListedOptions): boolean {
  const { person, identity: computer } = options;
  if (person === old.identity) return isMacListed && computer === mac.identity;
  return lists.get(person)?.includes(computer) ?? false;
}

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
      const all = online.map((each, index) => {
        const conn = each === restless ? index + reconnects * CONNS : index;
        return { conn, identity: each.identity, isProven: true };
      });
      return all.filter((each) => each.identity !== identity);
    },
    provenIdentity: (conn) => Promise.resolve(online[conn % CONNS]?.identity),
    send(conn, message) {
      sent.push(message);
      online[conn % CONNS]?.messages.hear(message, { sender: identity });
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
      relationTo: (options) => (isListed(options) ? "computer" : "none"),
      hasList: (phone) => phone === old.identity || lists.has(phone),
      isOnList: isListed,
      isShutOutBy: () => false,
    },
    isClose: () => false,
    isPerson: (phone) => people.includes(phone),
    baseOf: (each) => ({ person: words.get(each) ?? each, isShutOut: false }),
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
  restless = undefined;
  reconnects = 0;
  isDiskFull = false;
  isMacListed = true;
  strangers = [];
  people = [];
  lists = new Map();
  words = new Map();
  online = [mac, fresh, maya];
  for (const { messages } of [old, mac, fresh, maya]) messages.start();
});

afterEach(() => {
  for (const { messages } of [old, mac, fresh, maya]) messages.close();
  vi.useRealTimers();
});

interface NamingOptions {
  counter?: number;
  phone?: Device;
  replaces?: Device;
  by?: Device;
}

async function naming(options: NamingOptions = {}): Promise<NewPhoneNews> {
  const { phone = fresh, replaces = old, by = mac, counter = 1 } = options;
  const text = {
    v: 1,
    old: replaces.identity,
    phone: phone.identity,
    computer: by.identity,
    counter,
  } as const;
  const [macError, byComputer] = await writeNewPhone((m) => by.drives.signAsIdentity(m), text);
  const [phoneError, byPhone] = await writeNewPhone((m) => phone.drives.signAsIdentity(m), text);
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
  await vi.advanceTimersByTimeAsync(LOOK_AGAIN_MS + HEAR_FIRST_MS);
  expect(followedBy(maya)).toBe(fresh.identity);
});

it("takes a silence that is over for a yes as soon as somebody connects", async () => {
  online = [];
  maya.messages.put(await naming());
  await vi.advanceTimersByTimeAsync(SILENCE_MS + LOOK_AGAIN_MS);
  expect(followedBy(maya)).toBe(old.identity);

  online = [mac, maya];
  maya.messages.mayTellMore();
  expect(followedBy(maya)).toBe(old.identity);
  await vi.advanceTimersByTimeAsync(HEAR_FIRST_MS);
  expect(followedBy(maya)).toBe(fresh.identity);
});

interface ChurnOptions {
  forMs: number;
}

/** The computer connects to Maya's phone again and again. */
async function computerChurns(options: ChurnOptions): Promise<void> {
  restless = mac;
  for (let passed = 0; passed < options.forMs; passed += RECONNECT_MS) {
    reconnects += 1;
    maya.messages.mayTellMore();
    await vi.advanceTimersByTimeAsync(RECONNECT_MS);
  }
}

it("takes a silence for a yes though one peer connects again every few seconds", async () => {
  maya.messages.put(await naming());
  await vi.advanceTimersByTimeAsync(SILENCE_MS - RECONNECT_MS);
  await computerChurns({ forMs: HEAR_ALL_MS / 2 });
  expect(followedBy(maya)).toBe(old.identity);
  await computerChurns({ forMs: HEAR_ALL_MS });
  expect(followedBy(maya)).toBe(fresh.identity);
});

it("hears the old phone first, also when others kept a silence waiting for too long", async () => {
  const news = await naming();
  maya.messages.put(news);
  old.messages.put(news);
  await vi.advanceTimersByTimeAsync(SILENCE_MS - RECONNECT_MS);
  await computerChurns({ forMs: HEAR_ALL_MS });
  expect(followedBy(maya)).toBe(old.identity);
  // The wait is over the moment the old phone comes.
  online = [...online, old];
  await computerChurns({ forMs: RECONNECT_MS });
  expect(followedBy(maya)).toBe(old.identity);
  await old.messages.answer({ phone: fresh.identity, answer: "no" });
  await newsSpreads();
  await computerChurns({ forMs: HEAR_ALL_MS });
  expect(maya.saved().map(({ followedAt }) => followedAt)).toEqual([undefined]);
});

it("knows at once that it was replaced itself, when the silence is over and somebody connects", async () => {
  online = [];
  old.messages.put(await naming());
  await vi.advanceTimersByTimeAsync(SILENCE_MS + LOOK_AGAIN_MS);
  expect(followedBy(old)).toBe(old.identity);
  online = [mac, old];
  old.messages.mayTellMore();
  expect(followedBy(old)).toBe(fresh.identity);
});

it("hears the no of the old phone that connects before a silence that is over counts", async () => {
  const news = await naming();
  const text = { v: 1, from: old.identity, phone: fresh.identity, answer: "no" } as const;
  const [error, no] = await writePhoneAnswer((said) => old.drives.signAsIdentity(said), text);
  if (error) throw error;
  online = [];
  maya.messages.put(news);
  await vi.advanceTimersByTimeAsync(SILENCE_MS + LOOK_AGAIN_MS);
  const before = maya.changes();

  online = [maya, old];
  maya.messages.mayTellMore();
  // Its list of computers comes first.
  maya.messages.mayDecide();
  await vi.advanceTimersByTimeAsync(HEAR_FIRST_MS / 2);
  expect([followedBy(maya), maya.changes()]).toEqual([old.identity, before]);
  maya.messages.hear({ kind: "newPhone", ...news, answers: [no] }, { sender: old.identity });
  await vi.advanceTimersByTimeAsync(LOOK_AGAIN_MS);
  expect(maya.saved().map(({ followedAt }) => followedAt)).toEqual([undefined]);
  expect(maya.messages.stateOf(fresh.identity)?.state).toBe("out");
});

it("decides soon when its timer fires a moment early", async () => {
  online = [];
  maya.messages.put(await naming());
  await vi.advanceTimersByTimeAsync(SILENCE_MS + LOOK_AGAIN_MS);
  online = [maya, mac];
  maya.messages.mayTellMore();
  // The clock is a millisecond behind the timers from here.
  vi.setSystemTime(Date.now() - 1);
  await vi.advanceTimersByTimeAsync(HEAR_FIRST_MS);
  expect(followedBy(maya)).toBe(old.identity);
  await vi.advanceTimersByTimeAsync(1_000);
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
  lists.set(fresh.identity, [maya.identity]);
  const message = { kind: "newPhone" as const, ...(await naming()) };
  maya.messages.hear(message, { sender: mac.identity });
  expect(maya.saved()).toEqual([]);
  people = [];
  lists.clear();
  fresh.messages.hear(message, { sender: mac.identity });
  expect(fresh.saved()).toEqual([]);
});

it("does not hear a naming with a counter that no later one can go above", async () => {
  const tooHigh = await naming({ counter: Number.MAX_SAFE_INTEGER });
  maya.messages.hear({ kind: "newPhone", ...tooHigh }, { sender: mac.identity });
  expect(maya.saved()).toEqual([]);
  expect(fresh.messages.put(tooHigh, { mustSave: true })).toBe(false);
  // The clock of the computer is years ahead.
  const counter = Date.now() + 1_000 * SILENCE_MS;
  const ahead = await naming({ counter });
  maya.messages.hear({ kind: "newPhone", ...ahead }, { sender: mac.identity });
  expect(maya.saved().map(({ said }) => said.counter)).toEqual([counter]);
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

it("hears that a phone it met in an album first is a new one, also once that has a list", async () => {
  people = [fresh.identity];
  const message = { kind: "newPhone" as const, ...(await naming()) };
  maya.messages.hear(message, { sender: mac.identity });
  expect(maya.messages.whose(fresh.identity).person).toBe(old.identity);
  lists.set(fresh.identity, [mac.identity]);
  online[0]?.messages.hear(message, { sender: maya.identity });
  expect(mac.messages.whose(fresh.identity).person).toBe(old.identity);
});

it.each(["silence", "yes"])(
  "keeps a phone it follows by %s when a finder names it",
  async (why) => {
    const news = await naming();
    const text = { v: 1, from: old.identity, phone: fresh.identity, answer: "yes" } as const;
    const [error, yes] = await writePhoneAnswer((m) => old.drives.signAsIdentity(m), text);
    if (error) throw error;
    const answers = why === "yes" ? [yes] : [];
    maya.messages.hear({ kind: "newPhone", ...news, answers }, { sender: mac.identity });
    if (why === "silence") await vi.advanceTimersByTimeAsync(SILENCE_MS + LOOK_AGAIN_MS);
    expect(followedBy(maya)).toBe(fresh.identity);
    const [stranger, theirs] = await Promise.all([deviceOf(), deviceOf()]);
    lists.set(stranger.identity, [theirs.identity]);
    const made = await naming({ replaces: stranger, by: theirs });
    maya.messages.hear({ kind: "newPhone", ...made }, { sender: theirs.identity });
    expect(followedBy(maya)).toBe(fresh.identity);
    expect(maya.messages.whose(fresh.identity)).toEqual({ person: old.identity, isShutOut: false });
  },
);

it("knows a person by each of their phones, without one that was refused", async () => {
  expect(maya.messages.phonesOf(old.identity)).toEqual([old.identity]);
  const news = await naming();
  maya.messages.put(news);
  expect(maya.messages.phonesOf(old.identity)).toEqual([old.identity, fresh.identity]);
  old.messages.put(news);
  await old.messages.answer({ phone: fresh.identity, answer: "no" });
  const [refused] = old.saved();
  if (refused === undefined) throw new Error("the old phone heard nothing");
  maya.messages.put({ ...news, answers: refused.answers.map(({ signed }) => signed) });
  expect(maya.messages.phonesOf(old.identity)).toEqual([old.identity]);
});

it("lets a new phone speak for the person only once it is followed", async () => {
  maya.messages.put(await naming());
  expect(maya.messages.phonesFor(old.identity)).toEqual([]);
  expect(maya.messages.phonesFor(fresh.identity)).toEqual([fresh.identity]);
  await vi.advanceTimersByTimeAsync(SILENCE_MS + LOOK_AGAIN_MS);
  expect(maya.messages.phonesFor(old.identity)).toEqual([fresh.identity]);
  expect(maya.messages.phonesFor(mac.identity)).toEqual([]);
});

it("knows a new phone that broke as the person's once another one came", async () => {
  const next = await deviceOf();
  maya.messages.put(await naming());
  await vi.advanceTimersByTimeAsync(SILENCE_MS + LOOK_AGAIN_MS);
  expect(maya.messages.phonesThatBroke(old.identity)).toEqual([]);
  maya.messages.put(await naming({ phone: next, counter: 2 }));
  await vi.advanceTimersByTimeAsync(SILENCE_MS + LOOK_AGAIN_MS);
  expect(maya.messages.phonesFor(old.identity)).toEqual([next.identity]);
  expect(maya.messages.phonesThatBroke(old.identity)).toEqual([fresh.identity]);
});

it("takes a phone that nobody followed before the same computer named another one for nobody's", async () => {
  const next = await deviceOf();
  maya.messages.put(await naming());
  await vi.advanceTimersByTimeAsync(SILENCE_MS / 2);
  maya.messages.put(await naming({ phone: next, counter: 2 }));
  await vi.advanceTimersByTimeAsync(SILENCE_MS + LOOK_AGAIN_MS);
  expect(maya.messages.phonesFor(old.identity)).toEqual([next.identity]);
  expect(maya.messages.phonesThatBroke(old.identity)).toEqual([]);
});

it("takes a phone it followed for nobody's once the old phone says yes to another", async () => {
  const next = await deviceOf();
  maya.messages.put(await naming());
  await vi.advanceTimersByTimeAsync(SILENCE_MS + LOOK_AGAIN_MS);
  const text = { v: 1, from: old.identity, phone: next.identity, answer: "yes" } as const;
  const [error, yes] = await writePhoneAnswer((m) => old.drives.signAsIdentity(m), text);
  if (error) throw error;
  maya.messages.put({ ...(await naming({ phone: next, counter: 2 })), answers: [yes] });
  expect(maya.messages.phonesFor(old.identity)).toEqual([next.identity]);
  expect(maya.messages.phonesThatBroke(old.identity)).toEqual([]);
});

it("ends when phones are named for each other", async () => {
  const laptop = await deviceOf();
  lists.set(fresh.identity, [mac.identity, laptop.identity]);
  maya.messages.put(await naming({ counter: 2 }));
  maya.messages.put(await naming({ phone: old, replaces: fresh, by: laptop }));
  expect(maya.messages.all()).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(SILENCE_MS + LOOK_AGAIN_MS);
  // Each is its own first phone then, so neither speaks for the other.
  expect(maya.messages.phonesFor(old.identity)).toEqual([old.identity]);
  expect(maya.messages.phonesFor(fresh.identity)).toEqual([fresh.identity]);
});

it("knows a computer that the new phone took over without", async () => {
  words.set(maya.identity, old.identity);
  maya.messages.put(await naming());
  await vi.advanceTimersByTimeAsync(SILENCE_MS + LOOK_AGAIN_MS);
  lists.set(fresh.identity, [mac.identity]);
  maya.messages.mayDecide();
  expect(maya.messages.isLeftOut(maya.identity)).toBe(true);
  lists.set(fresh.identity, [mac.identity, maya.identity]);
  maya.messages.mayDecide();
  expect(maya.messages.isLeftOut(maya.identity)).toBe(false);
});
