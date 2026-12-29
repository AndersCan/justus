import { beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../../test/fakes/fake-world";
import type { NewPhoneNews, Signed } from "../membership/records";
import type { DriveStore, OpenResult } from "../ports/drive-store";
import { readNewPhone, writeNewPhone, writePhoneAnswer } from "./new-phone-texts";
import {
  hearNewPhone,
  type NewPhones,
  newPhonesFromJson,
  newPhonesToJson,
  NO_NEW_PHONES,
} from "./namings";
import {
  isReplacedAgain,
  NO_DELETE_MS,
  nextNamingCounter,
  nextSilenceEnds,
  noDeleteUntil,
  type PhoneComputers,
  phoneNow,
  phonesReplacedBy,
  type PhonesView,
  questionsFor,
  refusedPhones,
  settledPhones,
  SILENCE_MS,
  standsFor,
  saidYes,
  viewOf,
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
/** Of those: the computer never gave that phone its word. */
let wordless: Set<string>;
let phones: NewPhones;
let now: number;
let isConnected: boolean;

const computers: PhoneComputers = {
  relationTo(options) {
    const pair = `${options.person} ${options.identity}`;
    if (wordless.has(pair)) return "none";
    if (shutOut.has(pair)) return "shutOut";
    return listed.has(pair) ? "computer" : "none";
  },
  hasList(phone) {
    return [...listed, ...shutOut].some((pair) => pair.startsWith(phone));
  },
  isOnList: (options) => listed.has(`${options.person} ${options.identity}`),
  isShutOutBy: (options) => shutOut.has(`${options.person} ${options.identity}`),
};

function both(person: Device, computer: Device): string {
  return `${person.identity} ${computer.identity}`;
}

beforeEach(() => {
  listed = new Set([both(old, mac), both(old, laptop)]);
  shutOut = new Set();
  wordless = new Set();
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
  phones = settledPhones(phones, { computers, now, isConnected, isClose: () => false });
}

function pass(ms: number): void {
  now += ms;
  settle();
}

function view(): PhonesView {
  return viewOf(phones, { computers });
}

function speaker(): string {
  return phoneNow(view(), { phone: old.identity });
}

function whose(who: Device) {
  const { identity } = who;
  const base = { person: identity, isShutOut: false };
  return standsFor(view(), { identity, base });
}

interface ComputerOptions {
  /** The phone it gave its word. */
  of: Device;
}

function isOut(computer: Device, options: ComputerOptions): boolean {
  const base = { person: options.of.identity, isShutOut: false };
  return standsFor(view(), { identity: computer.identity, base }).isShutOut;
}

function askedOf(who: Device): string[] {
  const open = questionsFor(view(), { phone: who.identity });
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
    expect(nextSilenceEnds(view())).toBe(now + SILENCE_MS);
    pass(SILENCE_MS - 1);
    expect(speaker()).toBe(old.identity);
    pass(1);
    expect(speaker()).toBe(fresh.identity);
    expect(whose(fresh)).toEqual(isOld);
    // The replaced phone gets nothing more, and is still known as the person's.
    expect(whose(old)).toEqual({ ...isOld, isShutOut: true });
    expect(nextSilenceEnds(view())).toBeUndefined();
  });

  it("knows the phones it replaced only once it took their place, and not after a no", async () => {
    const replacedBy = (who: Device) => [...phonesReplacedBy(view(), { phone: who.identity })];
    const news = await naming(fresh);
    hear(news);
    expect(replacedBy(fresh)).toEqual([]);
    pass(SILENCE_MS);
    expect(replacedBy(fresh)).toEqual([old.identity]);
    expect([old, ben, mac].map(replacedBy)).toEqual([[], [], []]);
    hear({ ...news, answers: [await answer(old, { phone: fresh, says: "no" })] });
    expect(replacedBy(fresh)).toEqual([]);
  });

  it("knows the phones before the one it replaced, and none through a phone nobody followed", async () => {
    const replacedByNext = () => [...phonesReplacedBy(view(), { phone: next.identity })];
    listed.add(both(fresh, mac));
    const first = await naming(fresh);
    const second = await naming(next, { replaces: fresh, counter: 2 });
    hear(first);
    pass(SILENCE_MS / 2);
    hear({ ...second, answers: [await answer(fresh, { phone: next, says: "yes" })] });
    expect(replacedByNext()).toEqual([fresh.identity]);
    pass(SILENCE_MS / 2);
    expect(replacedByNext()).toEqual([fresh.identity, old.identity]);
  });

  it("knows that the lost phone itself said yes, and not only its silence", async () => {
    const isAgreed = () => saidYes(view(), { phone: old.identity });
    const news = await naming(fresh);
    hear(news);
    pass(SILENCE_MS);
    expect(speaker()).toBe(fresh.identity);
    expect(isAgreed()).toBe(false);
    hear({ ...news, answers: [await answer(old, { phone: fresh, says: "yes" })] });
    expect(isAgreed()).toBe(true);
    expect(saidYes(view(), { phone: ben.identity })).toBe(false);
  });

  it("knows whose a computer was by the person's first phone, and by the one that listed it", async () => {
    hear(await naming(fresh));
    pass(SILENCE_MS);
    listed.add(both(fresh, mac));
    hear(await naming(next, { replaces: fresh, counter: 2 }));
    pass(SILENCE_MS);
    function formerlyOf(...before: Device[]) {
      const formerly = before.map(({ identity }) => identity);
      const base = { person: laptop.identity, isShutOut: false, formerly };
      return standsFor(view(), { identity: laptop.identity, base }).formerly;
    }
    expect(formerlyOf(next)).toEqual([next.identity, old.identity]);
    expect(formerlyOf(fresh, old)).toEqual([fresh.identity, old.identity]);
    expect(formerlyOf(ben)).toEqual([ben.identity]);
  });

  it("ends when phones are named for each other", async () => {
    listed.add(both(fresh, laptop));
    // Named first with the higher counter: else the second is no naming that counts.
    hear(await naming(fresh, { counter: 2 }));
    hear(await naming(old, { by: laptop, replaces: fresh }));
    expect(view().namingOf(old.identity)?.said.old).toBe(fresh.identity);
    expect(view().namingOf(fresh.identity)?.said.old).toBe(old.identity);
    const base = { person: mac.identity, isShutOut: false, formerly: [fresh.identity] };
    expect(standsFor(view(), { identity: mac.identity, base })).toEqual(base);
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
    expect(noDeleteUntil(view(), { phone: fresh.identity })).toBeUndefined();
  });

  it("deletes nothing for 30 days after a silence", async () => {
    hear(await naming(fresh));
    expect(noDeleteUntil(view(), { phone: old.identity })).toBeUndefined();
    expect(noDeleteUntil(view(), { phone: fresh.identity })).toBe(Infinity);
    pass(SILENCE_MS);
    const until = now + NO_DELETE_MS;
    expect(noDeleteUntil(view(), { phone: fresh.identity })).toBe(until);
    // A yes of the phone that silence let in is no yes of the person's.
    const later = await naming(next, { counter: 2 });
    hear({ ...later, answers: [await answer(fresh, { phone: next, says: "yes" })] });
    expect(speaker()).toBe(fresh.identity);
    expect(noDeleteUntil(view(), { phone: next.identity })).toBe(Infinity);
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

  it("goes back to the phone it followed when that one says no to a later one", async () => {
    hear(await naming(fresh));
    pass(SILENCE_MS);
    const later = await naming(next, { counter: 2 });
    hear(later);
    pass(SILENCE_MS);
    expect(speaker()).toBe(next.identity);
    hear({ ...later, answers: [await answer(fresh, { phone: next, says: "no" })] });
    expect(speaker()).toBe(fresh.identity);
    expect(whose(next).isShutOut).toBe(true);
  });

  it("follows neither by silence when the first one says no before anybody followed it", async () => {
    hear(await naming(fresh));
    const later = await naming(next, { counter: 2 });
    hear({ ...later, answers: [await answer(fresh, { phone: next, says: "no" })] });
    pass(SILENCE_MS * 2);
    expect(speaker()).toBe(old.identity);
    expect([whose(fresh), whose(next)]).toEqual([isOld, isOld]);
  });

  it("does not listen to a phone that says it was named before the one that took over", async () => {
    hear(await naming(fresh, { counter: 5 }));
    pass(SILENCE_MS);
    // The computer was stolen since, and signs an older counter.
    hear(await naming(next));
    const news = await naming(fresh, { counter: 5 });
    hear({ ...news, answers: [await answer(next, { phone: fresh, says: "no" })] });
    pass(SILENCE_MS * 2);
    expect(speaker()).toBe(fresh.identity);
  });

  it("replaces a new phone that broke before it signed anything", async () => {
    hear(await naming(fresh));
    pass(SILENCE_MS);
    hear(await naming(next, { replaces: fresh, counter: 2 }));
    pass(SILENCE_MS);
    expect(speaker()).toBe(next.identity);
    expect(whose(next)).toEqual(isOld);
  });

  it("does not let whoever found the lost phone make it somebody else's", async () => {
    hear(await naming(fresh, { counter: 5 }));
    pass(SILENCE_MS);
    listed.add(both(ben, laptop));
    const found = await naming(old, { by: laptop, replaces: ben, counter: 9 });
    hear({ ...found, answers: [await answer(ben, { phone: old, says: "yes" })] });
    expect(speaker()).toBe(fresh.identity);
    expect(whose(fresh)).toEqual(isOld);
  });

  it("hears a chain in any order", async () => {
    const [first, second] = await Promise.all([
      naming(fresh, { counter: 5 }),
      naming(next, { replaces: fresh, by: laptop, counter: 9 }),
    ]);
    listed.add(both(fresh, laptop));
    hear(second);
    hear(first);
    pass(SILENCE_MS);
    expect(speaker()).toBe(next.identity);
  });

  it("gives a home computer back when the phone the person has refuses a later one", async () => {
    hear(await naming(fresh));
    pass(SILENCE_MS);
    const later = await naming(next, { counter: 2 });
    hear(later);
    pass(SILENCE_MS);
    hear({ ...later, answers: [await answer(fresh, { phone: next, says: "no" })] });
    expect(refusedPhones(view())).toEqual(new Set([next.identity]));
  });

  it.each([
    { told: "takes a phone that the same computer replaced for hers", isSame: true },
    { told: "takes no phone for hers that another computer named", isSame: false },
  ])("$told", async ({ isSame }) => {
    hear(await naming(fresh));
    pass(SILENCE_MS);
    hear(await naming(next, { by: isSame ? mac : laptop, counter: 2 }));
    pass(SILENCE_MS);
    const [gone] = [fresh, next].filter(({ identity }) => identity !== speaker());
    expect(isReplacedAgain(view(), { phone: gone?.identity ?? "" })).toBe(isSame);
    expect(isReplacedAgain(view(), { phone: speaker() })).toBe(false);
    const earlier = isSame ? [old.identity, fresh.identity] : [old.identity];
    expect([...phonesReplacedBy(view(), { phone: speaker() })]).toEqual(earlier);
  });

  it("does not count a phone that broke as replaced once it was refused", async () => {
    const first = await naming(fresh);
    hear(first);
    pass(SILENCE_MS);
    hear(await naming(next, { by: mac, counter: 2 }));
    pass(SILENCE_MS);
    expect([...phonesReplacedBy(view(), { phone: speaker() })]).toEqual([
      old.identity,
      fresh.identity,
    ]);
    hear({ ...first, answers: [await answer(old, { phone: fresh, says: "no" })] });
    expect(refusedPhones(view())).toEqual(new Set([fresh.identity]));
    expect([...phonesReplacedBy(view(), { phone: speaker() })]).toEqual([old.identity]);
  });

  it("does not shut out the computer of a phone that broke", async () => {
    hear(await naming(fresh));
    pass(SILENCE_MS);
    hear(await naming(next, { counter: 2 }));
    pass(SILENCE_MS);
    const base = { person: fresh.identity, isShutOut: false };
    expect(whose(fresh).isShutOut).toBe(true);
    expect(standsFor(view(), { identity: laptop.identity, base })).toEqual(isOld);
  });

  it("follows neither when the first one's no comes after the day", async () => {
    // Both were heard at once, by a device that was off.
    const later = await naming(next, { counter: 2 });
    phones = hearNewPhone(phones, { news: await naming(fresh), verify });
    hear(later);
    pass(SILENCE_MS);
    expect(speaker()).toBe(next.identity);
    hear({ ...later, answers: [await answer(fresh, { phone: next, says: "no" })] });
    pass(SILENCE_MS * 2);
    expect(speaker()).toBe(old.identity);
  });

  it("follows the next phone also when its clock ran ahead before", async () => {
    pass(NO_DELETE_MS * 12);
    hear(await naming(fresh));
    pass(SILENCE_MS);
    pass(-NO_DELETE_MS * 12);
    hear(await naming(next, { counter: 2 }));
    pass(SILENCE_MS);
    expect(speaker()).toBe(next.identity);
  });

  it("listens to nobody who is named for two people", async () => {
    const news = await naming(next);
    hear(news);
    pass(SILENCE_MS);
    listed.add(both(ben, laptop));
    const bens = await naming(next, { by: laptop, replaces: ben, counter: 100 });
    hear({ ...bens, answers: [await answer(ben, { phone: next, says: "yes" })] });
    expect(speaker()).toBe(old.identity);
    expect(whose(next).isShutOut).toBe(true);
    expect(noDeleteUntil(view(), { phone: next.identity })).toBe(Infinity);
    expect(refusedPhones(view())).toEqual(new Set([next.identity]));
  });

  it("goes on listening to the computers list of a phone that was replaced, not of one that was refused", async () => {
    hear(await naming(fresh));
    pass(SILENCE_MS);
    listed.add(both(fresh, laptop));
    const second = await naming(next, { by: laptop, replaces: fresh, counter: 2 });
    hear(second);
    pass(SILENCE_MS);
    expect(refusedPhones(view())).toEqual(new Set());
    hear({ ...second, answers: [await answer(fresh, { phone: next, says: "no" })] });
    expect(refusedPhones(view())).toEqual(new Set([next.identity]));
  });

  it("counts no computer that the replaced phone adds, once the new one has a list of its own", async () => {
    hear(await naming(fresh));
    pass(SILENCE_MS);
    function isTheirs(computer: Device): boolean {
      const base = { person: old.identity, isShutOut: false };
      return !standsFor(view(), { identity: computer.identity, base }).isShutOut;
    }
    expect([isTheirs(mac), isTheirs(ben)]).toEqual([true, true]);
    listed.add(both(fresh, mac));
    listed.add(both(old, ben));
    expect([isTheirs(mac), isTheirs(ben)]).toEqual([true, false]);
  });

  it("keeps the home computers when the new phone broke with only one of its own on its list", async () => {
    listed.add(both(fresh, ben));
    hear(await naming(fresh));
    pass(SILENCE_MS);
    expect(speaker()).toBe(fresh.identity);
    expect([mac, laptop].map((each) => isOut(each, { of: old }))).toEqual([false, false]);
    hear(await naming(next, { replaces: fresh, counter: 2 }));
    pass(SILENCE_MS);
    expect(speaker()).toBe(next.identity);
  });

  it("counts no computer of a phone that did not come in, nor of one named after it", async () => {
    const [third, computer] = await Promise.all([device(), device()]);
    hear(await naming(fresh));
    hear(await naming(next, { counter: 2 }));
    pass(SILENCE_MS);
    expect(speaker()).toBe(next.identity);
    expect(isOut(mac, { of: fresh })).toBe(false);
    listed = new Set([...listed, both(next, mac), both(fresh, mac), both(fresh, ben)]);
    expect([mac, ben].map((each) => isOut(each, { of: fresh }))).toEqual([false, true]);
    hear(await naming(third, { by: ben, replaces: fresh, counter: 3 }));
    pass(SILENCE_MS);
    listed = new Set([...listed, both(third, ben), both(third, computer)]);
    expect(isOut(computer, { of: third })).toBe(true);
  });

  it("follows no later phone of a computer the new one shut out before it gave its word", async () => {
    hear(await naming(fresh));
    pass(SILENCE_MS);
    shutOut.add(both(fresh, mac));
    wordless.add(both(fresh, mac));
    hear(await naming(next, { counter: 2 }));
    pass(SILENCE_MS);
    expect(speaker()).toBe(fresh.identity);
  });

  it("lets silence decide nothing for a computer that names one phone after the other", async () => {
    const junk = await Promise.all(Array.from({ length: 20 }, () => device()));
    const counters = junk.map((phone, index) => naming(phone, { counter: index + 10 }));
    for (const news of [await naming(fresh), ...(await Promise.all(counters))]) hear(news);
    pass(SILENCE_MS * 2);
    expect(speaker()).toBe(old.identity);
    // What it named before it was stolen is still here.
    expect(phones.some(({ said }) => said.phone === fresh.identity)).toBe(true);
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
    // Its yes decided it.
    expect(askedOf(old)).toEqual([]);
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

  it("keeps the old phone's no, however many others answer", async () => {
    const others = await Promise.all(Array.from({ length: 40 }, () => device()));
    const news = await naming(fresh);
    hear({ ...news, answers: [await answer(old, { phone: fresh, says: "no" })] });
    const junk = others.map((each) => answer(each, { phone: fresh, says: "yes" }));
    hear({ ...news, answers: await Promise.all(junk) });
    pass(SILENCE_MS);
    expect(speaker()).toBe(old.identity);
  });

  it("keeps a no for the same phone when the computer names it again", async () => {
    const news = await naming(fresh);
    hear({ ...news, answers: [await answer(old, { phone: fresh, says: "no" })] });
    hear(await naming(fresh, { counter: 2 }));
    pass(SILENCE_MS * 2);
    expect(speaker()).toBe(old.identity);
    expect(askedOf(old)).toEqual([]);
  });

  it("goes over to the phone the old one says yes to, also after a silence", async () => {
    hear(await naming(next));
    pass(SILENCE_MS);
    const home = await naming(fresh, { by: laptop });
    hear({ ...home, answers: [await answer(old, { phone: fresh, says: "yes" })] });
    expect(speaker()).toBe(fresh.identity);
    expect(whose(next).isShutOut).toBe(true);
  });

  it("follows the same phone everywhere when the old one says yes to two", async () => {
    // By silence first: that must not matter either.
    const first = await naming(fresh);
    const second = await naming(next, { counter: 2 });
    const yes = await Promise.all(
      [fresh, next].map((phone) => answer(old, { phone, says: "yes" })),
    );
    hear(first);
    pass(SILENCE_MS);
    hear({ ...first, answers: yes.slice(0, 1) });
    hear({ ...second, answers: yes.slice(1) });
    expect(speaker()).toBe(next.identity);

    const news = await Promise.all([naming(fresh), naming(next, { by: laptop })]);
    const says = await Promise.all(
      [fresh, next].map((phone) => answer(old, { phone, says: "yes" })),
    );
    const heard = news.map((each, index) => ({ ...each, answers: says.slice(index, index + 1) }));
    const followed = [heard, heard.toReversed()].map((order) => {
      phones = NO_NEW_PHONES;
      for (const each of order) hear(each);
      return speaker();
    });
    expect(followed[0]).toBe(followed[1]);
  });

  it("lets two computers at home name the same phone", async () => {
    hear(await naming(fresh));
    hear(await naming(fresh, { by: laptop }));
    pass(SILENCE_MS);
    expect(speaker()).toBe(fresh.identity);
    expect(whose(fresh)).toEqual(isOld);
  });

  it("does not wait for a computer that the new phone shut out since", async () => {
    // Heard together, by somebody who joined later.
    hear(await naming(fresh));
    hear(await naming(next, { by: laptop }));
    shutOut.add(both(fresh, laptop));
    settle();
    pass(SILENCE_MS);
    expect(speaker()).toBe(fresh.identity);
  });

  it("is quick with somebody who names a phone again and again", async () => {
    const counters = Array.from({ length: 40 }, (_, index) => index + 1);
    const all = counters.map((counter) => naming(counter % 2 ? fresh : next, { counter }));
    for (const news of await Promise.all(all)) hear(news);
    const started = performance.now();
    for (let round = 0; round < 20; round += 1) settle();
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it("does not let phones below a refused one push out the next replacement", async () => {
    const news = await naming(ben);
    hear({ ...news, answers: [await answer(old, { phone: ben, says: "no" })] });
    const people = await Promise.all(Array.from({ length: 80 }, () => device()));
    const byFive = people.map((phone, index) => {
      const by = people[(index + 1) % 5] ?? ben;
      listed.add(both(ben, by));
      return naming(phone, { by, replaces: ben, counter: index + 1 });
    });
    for (const each of await Promise.all(byFive.slice(5))) hear(each);
    expect(phones.length).toBe(64);
    hear(await naming(fresh, { by: laptop }));
    pass(SILENCE_MS);
    expect(speaker()).toBe(fresh.identity);
  });

  it("says nothing new when it hears the same again", async () => {
    const news = await naming(fresh);
    hear(news);
    const before = phones;
    hear(news);
    expect(phones).toBe(before);
  });

  it("keeps what the computer at home named, however often another one names", async () => {
    hear(await naming(fresh));
    const counters = Array.from({ length: 28 }, (_, index) => index + 2);
    const all = counters.map((counter) => naming(next, { by: laptop, counter }));
    for (const news of await Promise.all(all)) hear(news);
    pass(SILENCE_MS * 2);
    expect(speaker()).toBe(old.identity);
  });

  it("keeps the newest namings, and always the one it follows", async () => {
    hear(await naming(fresh));
    pass(SILENCE_MS);
    for (let counter = 2; counter < 30; counter += 1) hear(await naming(next, { counter }));
    expect(phones.length).toBeLessThanOrEqual(17);
    expect(speaker()).toBe(fresh.identity);
    expect(nextNamingCounter(phones, { computer: mac.identity, old: old.identity })).toBe(30);
    const later = { computer: laptop.identity, old: next.identity };
    expect(nextNamingCounter(phones, later)).toBe(30);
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
