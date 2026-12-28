import { beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../../test/fakes/fake-world";
import type { NewPhoneNews, Signed } from "../membership/records";
import type { DriveStore, OpenResult } from "../ports/drive-store";
import { readNewPhone, writeNewPhone, writePhoneAnswer } from "./new-phone-texts";
import {
  hearNewPhone,
  NO_DELETE_MS,
  NO_NEW_PHONES,
  type NewPhones,
  newPhonesFromJson,
  newPhonesToJson,
  nextNamingCounter,
  nextSilenceEnds,
  noDeleteUntil,
  type PhoneComputers,
  phoneNow,
  questionsFor,
  settledPhones,
  SILENCE_MS,
  standsFor,
} from "./new-phones";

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

/** Anders's lost phone and his computers; the phones named after it; a stranger. */
let old: Device;
let mac: Device;
let laptop: Device;
let fresh: Device;
let next: Device;
let ben: Device;

beforeAll(async () => {
  [old, mac, laptop, fresh, next, ben] = await Promise.all([
    device(),
    device(),
    device(),
    device(),
    device(),
    device(),
  ]);
});

/** "person computer" pairs. */
let listed: Set<string>;
let shutOut: Set<string>;
let phones: NewPhones;
let now: number;
let isConnected: boolean;

const computers: PhoneComputers = {
  relationTo(options) {
    const pair = `${options.person} ${options.identity}`;
    if (shutOut.has(pair)) return "shutOut";
    return listed.has(pair) ? "computer" : "none";
  },
};

function both(person: Device, computer: Device): string {
  return `${person.identity} ${computer.identity}`;
}

beforeEach(() => {
  listed = new Set([both(old, mac), both(old, laptop)]);
  shutOut = new Set();
  phones = NO_NEW_PHONES;
  now = 1_000_000;
  isConnected = true;
});

interface NamingOptions {
  by?: Device;
  counter?: number;
  replaces?: Device;
}

async function naming(phone: Device, options: NamingOptions = {}): Promise<NewPhoneNews> {
  const { by = mac, counter = 1, replaces = old } = options;
  const text = {
    v: 1,
    old: replaces.identity,
    phone: phone.identity,
    computer: by.identity,
    counter,
  } as const;
  const byComputer = await writeNewPhone((message) => by.drives.signAsIdentity(message), text);
  const byPhone = await writeNewPhone((message) => phone.drives.signAsIdentity(message), text);
  return { byComputer: valueOf(byComputer), byPhone: valueOf(byPhone), answers: [] };
}

interface AnswerOptions {
  phone: Device;
  says: "yes" | "no";
}

async function answer(from: Device, options: AnswerOptions): Promise<Signed> {
  const { phone, says } = options;
  const text = { v: 1, from: from.identity, phone: phone.identity, answer: says } as const;
  return valueOf(await writePhoneAnswer((message) => from.drives.signAsIdentity(message), text));
}

const { verifyIdentity: verify } = createFakeDriveStore({ hub, node: addFakeNode(hub) });

function hear(news: NewPhoneNews): void {
  phones = hearNewPhone(phones, { news, verify });
  settle();
}

function settle(): void {
  phones = settledPhones(phones, { computers, now, isConnected });
}

function pass(ms: number): void {
  now += ms;
  settle();
}

function speaker(): string {
  return phoneNow(phones, { identity: old.identity, computers });
}

function whose(who: Device) {
  const { identity } = who;
  const base = { person: identity, isShutOut: false };
  return standsFor(phones, { identity, base, computers });
}

function askedOf(who: Device): string[] {
  const open = questionsFor(phones, { identity: who.identity, computers });
  return open.map(({ said }) => said.phone);
}

const isOld = { person: "", isShutOut: false };
beforeEach(() => {
  isOld.person = old.identity;
});

describe("new phones", () => {
  it("lets the new phone look at once, and follows it after a day of silence", async () => {
    hear(await naming(fresh));
    expect(whose(fresh)).toEqual(isOld);
    expect(whose(old)).toEqual(isOld);
    expect(speaker()).toBe(old.identity);
    expect(nextSilenceEnds(phones, { computers })).toBe(now + SILENCE_MS);
    pass(SILENCE_MS - 1);
    expect(speaker()).toBe(old.identity);
    pass(1);
    expect(speaker()).toBe(fresh.identity);
    expect(whose(fresh)).toEqual(isOld);
    // The replaced phone gets nothing more, and is still known as the person's.
    expect(whose(old)).toEqual({ ...isOld, isShutOut: true });
    expect(nextSilenceEnds(phones, { computers })).toBeUndefined();
  });

  it("does not take silence for a yes while it is connected to nobody", async () => {
    isConnected = false;
    hear(await naming(fresh));
    pass(SILENCE_MS * 3);
    expect(speaker()).toBe(old.identity);
    isConnected = true;
    settle();
    expect(speaker()).toBe(fresh.identity);
  });

  it("does not wait longer because the clock was set back", async () => {
    hear(await naming(fresh));
    pass(-SILENCE_MS);
    pass(SILENCE_MS);
    expect(speaker()).toBe(fresh.identity);
  });

  it("follows at once when the old phone says yes, and may delete then", async () => {
    const news = await naming(fresh);
    hear({ ...news, answers: [await answer(old, { phone: fresh, says: "yes" })] });
    expect(speaker()).toBe(fresh.identity);
    expect(noDeleteUntil(phones, { identity: fresh.identity, computers })).toBeUndefined();
  });

  it("deletes nothing for 30 days after a silence", async () => {
    hear(await naming(fresh));
    expect(noDeleteUntil(phones, { identity: fresh.identity, computers })).toBeUndefined();
    pass(SILENCE_MS);
    const until = now + NO_DELETE_MS;
    expect(noDeleteUntil(phones, { identity: fresh.identity, computers })).toBe(until);
  });

  it("gives a refused phone nothing, in whatever order the no is heard", async () => {
    const news = await naming(fresh);
    const no = await answer(old, { phone: fresh, says: "no" });
    const yes = await answer(old, { phone: fresh, says: "yes" });
    for (const answers of [[no], [yes, no], [no, yes]]) {
      phones = NO_NEW_PHONES;
      hear({ ...news, answers });
      pass(SILENCE_MS * 2);
      expect(speaker()).toBe(old.identity);
      expect(whose(fresh)).toEqual({ ...isOld, isShutOut: true });
      expect(whose(old)).toEqual(isOld);
    }
  });

  it("undoes the takeover when the no comes late, also months later", async () => {
    const news = await naming(fresh);
    hear(news);
    pass(SILENCE_MS + NO_DELETE_MS * 3);
    expect(speaker()).toBe(fresh.identity);
    hear({ ...news, answers: [await answer(old, { phone: fresh, says: "no" })] });
    expect(speaker()).toBe(old.identity);
    expect(whose(old)).toEqual(isOld);
    expect(whose(fresh).isShutOut).toBe(true);
  });

  it("refuses every phone a computer named for the phone that shuts it out", async () => {
    hear(await naming(fresh));
    pass(SILENCE_MS);
    shutOut.add(both(old, mac));
    hear(await naming(next, { counter: 2 }));
    pass(SILENCE_MS);
    expect(speaker()).toBe(old.identity);
    expect([whose(fresh), whose(next)].map(({ isShutOut }) => isShutOut)).toEqual([true, true]);
  });

  it("keeps a phone that shuts out the computer it came by, and refuses the next one of it", async () => {
    hear(await naming(fresh));
    pass(SILENCE_MS);
    shutOut.add(both(fresh, mac));
    hear(await naming(next, { counter: 2 }));
    pass(SILENCE_MS);
    expect(speaker()).toBe(fresh.identity);
    expect(whose(next).isShutOut).toBe(true);
  });

  it("does not listen to somebody else's no", async () => {
    const news = await naming(fresh);
    hear({ ...news, answers: [await answer(ben, { phone: fresh, says: "no" })] });
    pass(SILENCE_MS);
    expect(speaker()).toBe(fresh.identity);
  });

  it("does not listen to a computer that is not on the old phone's list, until it is", async () => {
    listed.delete(both(old, mac));
    hear(await naming(fresh));
    pass(SILENCE_MS);
    expect(whose(fresh).person).toBe(fresh.identity);
    listed.add(both(old, mac));
    settle();
    expect(speaker()).toBe(old.identity);
    pass(SILENCE_MS);
    expect(speaker()).toBe(fresh.identity);
  });

  it("takes the newest phone one computer named, and waits a new day for it", async () => {
    hear(await naming(fresh));
    pass(SILENCE_MS / 2);
    hear(await naming(next, { counter: 2 }));
    expect(whose(fresh).isShutOut).toBe(true);
    pass(SILENCE_MS / 2);
    expect(speaker()).toBe(old.identity);
    pass(SILENCE_MS / 2);
    expect(speaker()).toBe(next.identity);
  });

  it("goes back to the phone named before when that one says no to a later one", async () => {
    // Only heard now, so the first one was never followed here.
    hear(await naming(fresh));
    const later = await naming(next, { counter: 2 });
    hear(later);
    hear({ ...later, answers: [await answer(fresh, { phone: next, says: "no" })] });
    pass(SILENCE_MS);
    expect(speaker()).toBe(fresh.identity);
  });

  it("follows nobody by silence while two computers name different phones", async () => {
    hear(await naming(fresh));
    hear(await naming(next, { by: laptop }));
    pass(SILENCE_MS * 2);
    expect(speaker()).toBe(old.identity);
    expect([whose(fresh), whose(next)]).toEqual([isOld, isOld]);
    shutOut.add(both(old, laptop));
    settle();
    expect(speaker()).toBe(fresh.identity);
  });

  it("follows nobody by silence when one computer names two under one counter", async () => {
    hear(await naming(fresh));
    hear(await naming(next));
    pass(SILENCE_MS * 2);
    expect(speaker()).toBe(old.identity);
  });

  it("stays with the phone it follows when another computer names one", async () => {
    hear(await naming(fresh));
    pass(SILENCE_MS);
    hear(await naming(next, { by: laptop, counter: 9 }));
    pass(SILENCE_MS * 2);
    expect(speaker()).toBe(fresh.identity);
    expect(whose(next).isShutOut).toBe(true);
  });

  it("follows a chain, and one no of the first phone ends all of it", async () => {
    const first = await naming(fresh);
    hear(first);
    pass(SILENCE_MS);
    listed.add(both(fresh, mac));
    hear(await naming(next, { replaces: fresh, counter: 2 }));
    expect(whose(next)).toEqual(isOld);
    pass(SILENCE_MS);
    expect(speaker()).toBe(next.identity);
    expect(whose(next)).toEqual(isOld);
    expect(whose(fresh)).toEqual({ ...isOld, isShutOut: true });
    hear({ ...first, answers: [await answer(old, { phone: fresh, says: "no" })] });
    expect(speaker()).toBe(old.identity);
    expect(whose(next)).toEqual({ ...isOld, isShutOut: true });
  });

  it("does not go round in a circle", async () => {
    listed.add(both(fresh, mac));
    hear(await naming(fresh));
    hear(await naming(old, { replaces: fresh, counter: 2 }));
    pass(SILENCE_MS);
    expect([old.identity, fresh.identity]).toContain(speaker());
    expect(whose(old).person).toBeDefined();
  });

  it("asks the old phone, and the one before a later one, until they answered", async () => {
    const news = await naming(fresh);
    hear(news);
    expect(askedOf(old)).toEqual([fresh.identity]);
    pass(SILENCE_MS);
    // It can still say no after the others followed.
    expect(askedOf(old)).toEqual([fresh.identity]);
    hear(await naming(next, { counter: 2 }));
    expect(askedOf(fresh)).toEqual([next.identity]);
    hear({ ...news, answers: [await answer(old, { phone: fresh, says: "yes" })] });
    expect(askedOf(old)).toEqual([next.identity]);
  });

  it("takes nothing that only one of the two signed, or that names one device twice", async () => {
    const news = await naming(fresh);
    const other = await naming(next);
    hear({ ...news, byPhone: { ...news.byPhone, signature: other.byPhone.signature } });
    hear({ ...news, byPhone: other.byPhone });
    expect(phones).toEqual([]);
    const text = { v: 1, old: old.identity, phone: mac.identity, computer: mac.identity } as const;
    const sign = (message: Uint8Array) => mac.drives.signAsIdentity(message);
    const [error] = await writeNewPhone(sign, { ...text, counter: 1 });
    expect(error).not.toBeNull();
    expect(readNewPhone(news.byComputer, { verify, signer: "phone" })).toBeUndefined();
  });

  it("says nothing new when it hears the same again", async () => {
    const news = await naming(fresh);
    hear(news);
    const before = phones;
    hear(news);
    expect(phones).toBe(before);
  });

  it("keeps the newest namings, and always the one it follows", async () => {
    hear(await naming(fresh));
    pass(SILENCE_MS);
    for (let counter = 2; counter < 30; counter += 1) hear(await naming(next, { counter }));
    expect(phones.length).toBeLessThanOrEqual(17);
    expect(speaker()).toBe(fresh.identity);
    expect(nextNamingCounter(phones, { identity: mac.identity })).toBe(30);
  });

  it("reads its file back as it was", async () => {
    const news = await naming(fresh);
    hear({ ...news, answers: [await answer(ben, { phone: fresh, says: "no" })] });
    pass(SILENCE_MS);
    hear(await naming(next, { counter: 2 }));
    const file: unknown = JSON.parse(JSON.stringify(newPhonesToJson(phones)));
    expect(newPhonesFromJson(file, { verify })).toEqual(phones);
    expect(newPhonesFromJson({ version: 2 }, { verify })).toBeUndefined();
  });
});
