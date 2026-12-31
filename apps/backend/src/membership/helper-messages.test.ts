import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { REPLACE_EVERY_MS } from "./ask-pace";
import { ASK_AGAIN_MS, createHelperMessages, type WaitingAsk } from "./helper-messages";
import {
  type AlbumHere,
  type AlbumOfAdmin,
  type Helping,
  MAX_ASKS_PER_CODE,
  NOT_HELPING,
  YES_KEPT_MS,
} from "./helping";
import type { AskText } from "./letters";
import type { FriendMessage, Signed } from "./records";

function key(seed: number): string {
  return seed.toString(16).padStart(64, "0");
}

const ANN = key(0xa1);
const EVE = key(0xe1);
const MAC = key(0xf0);
const ZOE = key(0xd1);
const SAM = key(0xd2);
const TRIP = { album: key(0xb1), code: key(0xc1) };
const HOME = { album: key(0xb2), code: key(0xc2) };

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
});

afterEach(() => {
  vi.useRealTimers();
});

function signed(text: object): Signed {
  return { text: JSON.stringify(text), publicKey: key(1), signature: "f".repeat(128) };
}

function askText(change: Partial<AskText> = {}): AskText {
  const xwingKey = "1a".repeat(1216);
  const ask = { v: 1, from: ZOE, to: ANN, code: TRIP.code, askedAt: 5000, name: "Zoe" } as const;
  return { ...ask, outboxVersion: 1, xwingKey, sealedKey: "0f", ...change };
}

function cardOf(from: string): Signed {
  return signed({ v: 1, from, helper: MAC, boxKey: key(2) });
}

interface AlbumOfPhone extends AlbumOfAdmin {
  /** As a Collaborator. */
  isIn: boolean;
}

interface PhoneOptions {
  own: string;
  /** Everybody connected; the connection is the position. */
  peers: readonly string[];
  asks?: readonly WaitingAsk[];
}

/** One phone on ports that hold everything in memory. Everything counts as signed: letters.test.ts checks signatures. */
function phoneOf(options: PhoneOptions) {
  const { own, peers, asks = [] } = options;
  const sent: { to: string; message: FriendMessage }[] = [];
  const saves: Helping[] = [];
  const albums: AlbumOfPhone[] = [];
  const reads: string[] = [];
  const phone: { here?: AlbumHere; unsure?: { code: string; identity: string }[] } = {};
  const notesHeard: string[] = [];
  /** What reading the album, hearing the notes of a letter, and the proof of who somebody is wait for. */
  const wait = { album: Promise.resolve(), notes: Promise.resolve(), proof: Promise.resolve() };
  const disk = { isFull: false };
  const whileAway: unknown[] = [];
  const topics = new Set<string>();
  const messages = createHelperMessages({
    ownIdentity: () => own,
    async sign() {
      return [null, { publicKey: key(1), signature: "f".repeat(128) }];
    },
    verify: () => true,
    connections: () => peers.map((identity, conn) => ({ conn, identity })),
    async provenIdentity(conn) {
      await wait.proof;
      return peers[conn];
    },
    send(conn, message) {
      sent.push({ to: peers[conn] ?? "", message });
      return true;
    },
    kept: {
      load: () => saves.at(-1) ?? NOT_HELPING,
      save(next) {
        if (disk.isFull) throw new Error("ENOSPC");
        saves.push(next);
      },
    },
    topicOf: (code) => code,
    serveTopic: (code) => void topics.add(code),
    leaveTopic: (code) => void topics.delete(code),
    isCollaborator: ({ owner, album }) => {
      return albums.some((each) => each.isIn && each.owner === owner && each.album === album);
    },
    hasAlbumOf: (owner) => albums.some((each) => each.owner === owner),
    waitingAsks: () => [...asks],
    fileSealed: async ({ code, askedAt }) => askText({ from: own, code, askedAt }),
    answerableAsks: () => [...asks],
    takeAnswer: async () => false,
    xwingKey: async () => undefined,
    async albumHere(album) {
      reads.push(album);
      await wait.album;
      return phone.here;
    },
    async hearNotes({ to }) {
      notesHeard.push(to);
      await wait.notes;
      return true;
    },
    outCounterOf: () => undefined,
    isMyHelper: () => true,
    heardAskers: () => phone.unsure ?? [],
    mayRelay: () => true,
    keptWhileAway: (ask) => whileAway.push(ask),
    relayedChanged() {},
    now: () => Date.now(),
    log() {},
  });
  messages.start();
  function hear(sender: string, message: Parameters<typeof messages.hear>[0]): Promise<void> {
    return messages.hear(message, { conn: peers.indexOf(sender), sender });
  }
  const kindsTo = (identity: string) =>
    sent.flatMap(({ to, message }) => (to === identity ? [message.kind] : []));
  return {
    messages,
    hear,
    sent,
    saves,
    albums,
    topics,
    kindsTo,
    reads,
    notesHeard,
    wait,
    disk,
    phone,
    whileAway,
  };
}

/** Something that takes until `end`. */
function longWait() {
  let end = () => {};
  const done = new Promise<void>((resolve) => (end = resolve));
  return { done, end };
}

/** Mac, in the album of Ann, who named it. */
async function helperOfAnn(peers: readonly string[]) {
  const mac = phoneOf({ own: MAC, peers: [ANN, ...peers] });
  mac.albums.push({ owner: ANN, album: TRIP.album, isIn: true });
  await mac.hear(ANN, { kind: "help", card: cardOf(ANN), albums: [TRIP] });
  return mac;
}

const WAITING: WaitingAsk = { code: TRIP.code, owner: ANN, askedAt: 5000 };

it("gives an ask to the helper the card names, and not to who passes the card on", async () => {
  const zoe = phoneOf({ own: ZOE, peers: [SAM, MAC], asks: [WAITING] });
  zoe.messages.wantCards();
  await zoe.hear(SAM, { kind: "card", ...cardOf(ANN) });
  await zoe.hear(MAC, { kind: "card", ...cardOf(ANN) });
  expect(zoe.kindsTo(SAM)).toEqual(["cardWanted"]);
  expect(zoe.kindsTo(MAC)).toEqual(["cardWanted", "ask"]);
});

it("asks the same connection again while the ask waits, also after it gave the ask", async () => {
  const zoe = phoneOf({ own: ZOE, peers: [MAC], asks: [WAITING] });
  zoe.messages.wantCards();
  zoe.messages.wantCards();
  await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS - 1);
  expect(zoe.kindsTo(MAC)).toEqual(["cardWanted"]);
  await vi.advanceTimersByTimeAsync(1);
  await zoe.hear(MAC, { kind: "card", ...cardOf(ANN) });
  expect(zoe.kindsTo(MAC)).toEqual(["cardWanted", "cardWanted", "ask"]);
  await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS);
  await zoe.hear(MAC, { kind: "card", ...cardOf(ANN) });
  expect(zoe.kindsTo(MAC)).toEqual(["cardWanted", "cardWanted", "ask", "cardWanted", "ask"]);
});

it("stops asking once the ask is over", async () => {
  const asks = [WAITING];
  const zoe = phoneOf({ own: ZOE, peers: [MAC], asks });
  zoe.messages.wantCards();
  asks.pop();
  await vi.advanceTimersByTimeAsync(5 * ASK_AGAIN_MS);
  expect(zoe.kindsTo(MAC)).toEqual(["cardWanted"]);
  expect(vi.getTimerCount()).toBe(0);
});

it("asks nobody once it is closed", async () => {
  const zoe = phoneOf({ own: ZOE, peers: [MAC], asks: [WAITING] });
  zoe.messages.close();
  zoe.messages.wantCards();
  expect(zoe.sent).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
});

it("takes an ask again that had no place before", async () => {
  const mac = await helperOfAnn([ZOE]);
  const crowd = Array.from({ length: MAX_ASKS_PER_CODE }, (_, position) => key(0x1000 + position));
  for (const from of crowd) await mac.hear(from, { kind: "ask", ...signed(askText({ from })) });
  await mac.hear(ZOE, { kind: "ask", ...signed(askText()) });
  expect(mac.saves.at(-1)?.asks.map(({ identity }) => identity)).toEqual(crowd);
  const [first = ""] = crowd;
  const over = askText({ from: first, sealedKey: undefined });
  await mac.hear(first, { kind: "ask", ...signed(over) });
  await mac.hear(ZOE, { kind: "ask", ...signed(askText()) });
  expect(mac.saves.at(-1)?.asks.map(({ identity }) => identity)).toEqual([...crowd.slice(1), ZOE]);
});

it("tells once of an ask that came while the Admin was not connected, and not of one they hear at once", async () => {
  const peers = [ANN, ZOE, SAM];
  const mac = phoneOf({ own: MAC, peers });
  mac.albums.push({ owner: ANN, album: TRIP.album, isIn: true });
  await mac.hear(ANN, { kind: "help", card: cardOf(ANN), albums: [TRIP] });
  await mac.hear(SAM, { kind: "ask", ...signed(askText({ from: SAM })) });
  expect(mac.whileAway).toEqual([]);
  peers.shift();
  await mac.hear(ZOE, { kind: "ask", ...signed(askText()) });
  await vi.advanceTimersByTimeAsync(REPLACE_EVERY_MS);
  await mac.hear(ZOE, { kind: "ask", ...signed(askText({ askedAt: 6000 })) });
  await mac.hear(ZOE, { kind: "ask", ...signed(askText({ askedAt: 6000, sealedKey: undefined })) });
  expect(mac.whileAway).toEqual([{ owner: ANN, album: TRIP.album, identity: ZOE, name: "Zoe" }]);
});

it("has a place for every guest of one link who came in, also when none says that the ask is over", async () => {
  const guests = Array.from({ length: 2 * MAX_ASKS_PER_CODE + 1 }, (_, at) => key(0x1000 + at));
  const mac = await helperOfAnn(guests);
  for (const from of guests) {
    await mac.hear(from, { kind: "ask", ...signed(askText({ from })) });
    expect(mac.saves.at(-1)?.asks.map(({ identity }) => identity)).toEqual([from]);
    await mac.messages.cameIn({ album: HOME.album, identity: from });
    expect(mac.saves.at(-1)?.asks).toHaveLength(1);
    await mac.messages.cameIn({ album: TRIP.album, identity: from });
  }
  expect(mac.saves.at(-1)?.asks).toEqual([]);
  expect(mac.sent.at(-1)).toEqual({ to: ANN, message: { kind: "askers", askers: [] } });
});

it("shows the card of every Admin that names the code, so none can hide another's", async () => {
  const mac = phoneOf({ own: MAC, peers: [EVE, ANN, ZOE] });
  mac.albums.push(
    { owner: EVE, album: HOME.album, isIn: true },
    { owner: ANN, album: TRIP.album, isIn: true },
  );
  const eves = [{ album: HOME.album, code: TRIP.code }];
  await mac.hear(EVE, { kind: "help", card: cardOf(EVE), albums: eves });
  await mac.hear(ANN, { kind: "help", card: cardOf(ANN), albums: [TRIP] });
  await mac.hear(ZOE, { kind: "cardWanted", topic: TRIP.code });
  const shown = mac.sent.flatMap(({ to, message }) => (to === ZOE ? [message] : []));
  expect(shown).toEqual([
    { kind: "card", ...cardOf(EVE) },
    { kind: "card", ...cardOf(ANN) },
  ]);
});

it("saves one replacement of an ask a minute, also with the old one taken back between", async () => {
  const mac = await helperOfAnn([ZOE]);
  await mac.hear(ZOE, { kind: "ask", ...signed(askText()) });
  const before = mac.saves.length;
  for (let askedAt = 5001; askedAt <= 5300; askedAt++) {
    await mac.hear(ZOE, { kind: "ask", ...signed(askText({ askedAt })) });
  }
  expect(mac.saves).toHaveLength(before + 1);
  for (let askedAt = 5301; askedAt <= 5600; askedAt++) {
    await mac.hear(ZOE, { kind: "ask", ...signed(askText({ askedAt, sealedKey: undefined })) });
    await mac.hear(ZOE, { kind: "ask", ...signed(askText({ askedAt })) });
  }
  // The one taken back.
  expect(mac.saves).toHaveLength(before + 2);
  expect(mac.saves.at(-1)?.asks).toEqual([]);
  await vi.advanceTimersByTimeAsync(REPLACE_EVERY_MS);
  await mac.hear(ZOE, { kind: "ask", ...signed(askText({ askedAt: 5601 })) });
  expect(mac.saves.at(-1)?.asks.map(({ askedAt }) => askedAt)).toEqual([5601]);
});

it("does not hold back an ask through another link", async () => {
  const mac = phoneOf({ own: MAC, peers: [ANN, ZOE] });
  mac.albums.push(
    { owner: ANN, album: TRIP.album, isIn: true },
    { owner: ANN, album: HOME.album, isIn: true },
  );
  await mac.hear(ANN, { kind: "help", card: cardOf(ANN), albums: [TRIP, HOME] });
  for (const change of [{}, { askedAt: 5001 }, { code: HOME.code }]) {
    await mac.hear(ZOE, { kind: "ask", ...signed(askText(change)) });
  }
  const codes = mac.saves.at(-1)?.asks.map(({ code, askedAt }) => [code, askedAt]);
  expect(codes).toEqual([
    [TRIP.code, 5001],
    [HOME.code, 5000],
  ]);
});

it("helps with an album the Admin named before this device was in it, once it is", async () => {
  const mac = phoneOf({ own: MAC, peers: [ANN, ZOE] });
  mac.albums.push({ owner: ANN, album: HOME.album, isIn: true });
  await mac.hear(ANN, { kind: "help", card: cardOf(ANN), albums: [TRIP] });
  await mac.hear(ZOE, { kind: "cardWanted", topic: TRIP.code });
  expect([mac.topics, mac.kindsTo(ZOE)]).toEqual([new Set(), []]);
  // The album moved: this device is in the new one a moment before the lists there name it.
  for (const isIn of [false, true]) {
    mac.albums.splice(0, 1, { owner: ANN, album: TRIP.album, isIn });
    mac.messages.albumsMayHaveChanged();
  }
  await mac.hear(ZOE, { kind: "cardWanted", topic: TRIP.code });
  expect([mac.topics, mac.kindsTo(ZOE)]).toEqual([new Set([TRIP.code]), ["card"]]);
});

it("keeps nothing for somebody it shares no album with", async () => {
  const mac = phoneOf({ own: MAC, peers: [EVE] });
  await mac.hear(EVE, { kind: "help", card: cardOf(EVE), albums: [TRIP] });
  expect([mac.saves, mac.sent]).toEqual([[], []]);
});

it("shows the card beside an older answer, so somebody can ask again after a No", async () => {
  const mac = await helperOfAnn([ZOE]);
  await mac.hear(ZOE, { kind: "ask", ...signed(askText()) });
  const answer = { code: TRIP.code, answer: "declined", askedAt: 5000 } as const;
  const no = { v: 1, to: ZOE, askedAt: 5000, answeredAt: 7000, key: key(0xd7), answer };
  await mac.hear(ANN, { kind: "letter", ...signed(no) });
  const before = mac.kindsTo(ZOE).length;
  await mac.hear(ZOE, { kind: "cardWanted", topic: TRIP.code });
  expect(mac.kindsTo(ZOE).slice(before)).toEqual(["letter", "card"]);
});

it("keeps an ask that a list lacks while the helper may not have had it", async () => {
  const ann = phoneOf({ own: ANN, peers: [MAC] });
  await ann.hear(MAC, { kind: "ask", ...signed(askText()) });
  const asks = () => ann.messages.relayed().map(({ ask }) => ask.from);
  ann.phone.unsure = [{ code: TRIP.code, identity: ZOE }];
  await ann.hear(MAC, { kind: "askers", askers: [] });
  expect(asks()).toEqual([ZOE]);
  ann.phone.unsure = [];
  await ann.hear(MAC, { kind: "askers", askers: [] });
  expect(asks()).toEqual([]);
});

it("takes an ask again that this phone said is over, when the helper brings it once more", async () => {
  const ann = phoneOf({ own: ANN, peers: [MAC] });
  const relay = () => ann.hear(MAC, { kind: "ask", ...signed(askText()) });
  await relay();
  const [before] = ann.messages.relayed();
  ann.messages.endRelayed([{ code: TRIP.code, identity: ZOE, askedAt: 4999 }]);
  expect(ann.messages.relayed()).toEqual([before]);
  ann.messages.endRelayed([{ code: TRIP.code, identity: ZOE, askedAt: 5000 }]);
  expect(ann.messages.relayed()).toEqual([]);
  await relay();
  expect(ann.messages.relayed()).toEqual([before]);
});

interface YesesOptions {
  shareKey: string;
}

/** Mac with an ask of Zoe and one of Sam, and Ann's yes to each. */
async function helperWithYeses({ shareKey }: YesesOptions) {
  const mac = await helperOfAnn([ZOE, SAM]);
  const answer = { code: TRIP.code, answer: "accepted", shareKey } as const;
  for (const from of [ZOE, SAM]) {
    await mac.hear(from, { kind: "ask", ...signed(askText({ from })) });
    const yes = { v: 1, to: from, askedAt: 5000, answeredAt: 7000, key: key(0xd7), answer };
    const signature = from.repeat(2);
    await mac.hear(ANN, { kind: "letter", ...signed(yes), signature });
  }
  return mac;
}

it("looks once for all the letters about an album, and tells the Admin of each newer version", async () => {
  const shareKey = key(0xb7);
  const mac = await helperWithYeses({ shareKey });
  const here = { shareKey, listed: new Set([key(0xd7)]), listsVersion: 4 };
  mac.phone.here = here;
  await vi.advanceTimersByTimeAsync(1_000);
  expect(mac.reads).toEqual([TRIP.album]);
  const letters = () => mac.sent.filter(({ message }) => message.kind === "letter").length;
  expect(letters()).toBe(2);
  // The Admin added something: the letters are with their askers already.
  mac.phone.here = { ...here, listsVersion: 5 };
  mac.messages.albumsMayHaveChanged();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(mac.reads).toHaveLength(2);
  expect(letters()).toBe(2);
  const word = { code: TRIP.code, listsVersion: 5 };
  expect(mac.sent.at(-1)).toEqual({
    to: ANN,
    message: {
      kind: "askers",
      askers: [ZOE, SAM].map((identity) => ({ ...word, identity, kept: identity.repeat(2) })),
    },
  });
});

it.each([
  { during: "album", heard: [] },
  { during: "notes", heard: [ZOE] },
] as const)(
  "takes in no more notes of letters once it is closed while it waits for the $during",
  async ({ during, heard }) => {
    const mac = await helperWithYeses({ shareKey: key(0xb7) });
    const { done, end } = longWait();
    mac.wait[during] = done;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(mac.reads).toHaveLength(1);
    mac.messages.close();
    end();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(mac.notesHeard).toEqual(heard);
  },
);

it("hands on a yes until 2 days after the Admin signed it", async () => {
  const shareKey = key(0xb7);
  const mac = await helperWithYeses({ shareKey });
  mac.phone.here = { shareKey, listed: new Set([key(0xd7)]), listsVersion: 4 };
  await vi.advanceTimersByTimeAsync(1_000);
  function letters(): number {
    return mac.sent.filter(({ message }) => message.kind === "letter").length;
  }
  expect(letters()).toBe(2);
  vi.setSystemTime(7000 + YES_KEPT_MS - 1);
  await mac.hear(ZOE, { kind: "cardWanted", topic: TRIP.code });
  expect(letters()).toBe(3);
  vi.setSystemTime(7000 + YES_KEPT_MS);
  await mac.hear(ZOE, { kind: "cardWanted", topic: TRIP.code });
  expect(letters()).toBe(3);
  expect(mac.saves.at(-1)?.asks).toEqual([]);
});

it("takes the same ask no more after two yeses that were too old when they came", async () => {
  const mac = await helperOfAnn([ZOE]);
  vi.setSystemTime(20 * YES_KEPT_MS);
  const answer = { code: TRIP.code, answer: "accepted", shareKey: key(0xb7) } as const;
  const yes = { v: 1, to: ZOE, key: key(0xd7), answer };
  async function round(askedAt: number) {
    const { length } = mac.sent;
    await mac.hear(ZOE, { kind: "ask", ...signed(askText({ askedAt })) });
    await mac.hear(ANN, { kind: "letter", ...signed({ ...yes, askedAt, answeredAt: 7000 }) });
    expect(mac.saves.at(-1)?.asks).toEqual([]);
    vi.advanceTimersByTime(ASK_AGAIN_MS);
    const sentNow = mac.sent.slice(length);
    return sentNow.map(({ message }) => message.kind);
  }
  // Ann hears of the ask, and after her letter that it is over.
  const full = ["askers", "ask", "askers"];
  expect(await round(5000)).toEqual(full);
  expect(await round(5000)).toEqual(full);
  // The last one is for the letter.
  expect(await round(5000)).toEqual(["askers"]);
  expect(await round(6000)).toEqual(full);
});

it("neither names nor hands on a yes that got too old while it looked for what the asker needs", async () => {
  const shareKey = key(0xb7);
  const mac = await helperWithYeses({ shareKey });
  mac.phone.here = { shareKey, listed: new Set([key(0xd7)]), listsVersion: 4 };
  const { done, end } = longWait();
  mac.wait.notes = done;
  await vi.advanceTimersByTimeAsync(1_000);
  const { length } = mac.sent;
  vi.setSystemTime(7000 + YES_KEPT_MS);
  end();
  await vi.advanceTimersByTimeAsync(0);
  expect(mac.sent.slice(length)).toEqual([{ to: ANN, message: { kind: "askers", askers: [] } }]);
});

it("hands on no yes that got too old while the asker proved who they are", async () => {
  const shareKey = key(0xb7);
  const mac = await helperWithYeses({ shareKey });
  mac.phone.here = { shareKey, listed: new Set([key(0xd7)]), listsVersion: 4 };
  const { done, end } = longWait();
  mac.wait.proof = done;
  await vi.advanceTimersByTimeAsync(1_000);
  vi.setSystemTime(7000 + YES_KEPT_MS);
  end();
  await vi.advanceTimersByTimeAsync(0);
  expect(mac.sent.some(({ message }) => message.kind === "letter")).toBe(false);
});

it("looks no longer for what the asker of a yes needs once that is too old", async () => {
  const mac = await helperWithYeses({ shareKey: key(0xb7) });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(mac.reads.length).toBeGreaterThan(1);
  vi.setSystemTime(7000 + YES_KEPT_MS);
  await vi.advanceTimersByTimeAsync(10_000);
  const { length } = mac.reads;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(mac.reads).toHaveLength(length);
  expect(vi.getTimerCount()).toBe(0);
});

it("names no yes that got too old before it tells the Admin of another ask or letter", async () => {
  const mac = await helperOfAnn([ZOE, SAM, EVE]);
  const answer = { code: TRIP.code, answer: "accepted", shareKey: key(0xb7) } as const;
  async function askAndYes(from: string): Promise<void> {
    await mac.hear(from, { kind: "ask", ...signed(askText({ from })) });
    const yes = { v: 1, to: from, askedAt: 5000, answeredAt: 7000, key: key(0xd7), answer };
    await mac.hear(ANN, { kind: "letter", ...signed(yes) });
  }
  function named(): string[] {
    const last = mac.sent.findLast(({ message }) => message.kind === "askers")?.message;
    return last?.kind === "askers" ? last.askers.map(({ identity }) => identity) : [];
  }
  await askAndYes(ZOE);
  const { done, end } = longWait();
  mac.wait.proof = done;
  const asked = mac.hear(SAM, { kind: "ask", ...signed(askText({ from: SAM })) });
  vi.setSystemTime(7000 + YES_KEPT_MS);
  end();
  await asked;
  expect(named()).toEqual([SAM]);

  vi.setSystemTime(1_000_000);
  await askAndYes(EVE);
  expect(named()).toEqual([SAM, EVE]);
  vi.setSystemTime(7000 + YES_KEPT_MS);
  const refusal = { code: TRIP.code, answer: "declined", askedAt: 5000 } as const;
  const letter = {
    v: 1,
    to: SAM,
    askedAt: 5000,
    answeredAt: 8000,
    key: key(0xd7),
    answer: refusal,
  };
  await mac.hear(ANN, { kind: "letter", ...signed(letter) });
  expect(named()).toEqual([SAM]);
});

it.each(["2 days are over", "the lists have the asker no more"])(
  "hands on no yes once %s, also while the disk refuses to save that",
  async (what) => {
    const shareKey = key(0xb7);
    const mac = await helperWithYeses({ shareKey });
    const here = { shareKey, listed: new Set([key(0xd7)]), listsVersion: 4 };
    mac.phone.here = here;
    await vi.advanceTimersByTimeAsync(1_000);
    const { length } = mac.sent;
    mac.disk.isFull = true;
    if (what === "2 days are over") vi.setSystemTime(7000 + YES_KEPT_MS);
    mac.phone.here = { ...here, listed: new Set() };
    mac.messages.albumsMayHaveChanged();
    await vi.advanceTimersByTimeAsync(1_000);
    await mac.hear(ZOE, { kind: "cardWanted", topic: TRIP.code });
    await mac.hear(ANN, { kind: "help", card: cardOf(ANN), albums: [TRIP] });
    const later = mac.sent.slice(length).map(({ message }) => message);
    expect(later.filter(({ kind }) => kind === "letter")).toEqual([]);
    const lists = later.flatMap((message) => (message.kind === "askers" ? message.askers : []));
    expect(lists.filter(({ kept }) => kept !== undefined)).toEqual([]);
    // Saved with the next look, once there is room.
    expect(mac.saves.at(-1)?.asks.every(({ letter }) => letter?.held)).toBe(true);
    mac.disk.isFull = false;
    mac.messages.albumsMayHaveChanged();
    expect(mac.saves.at(-1)?.asks.some(({ letter }) => letter?.held)).toBe(false);
  },
);

it("ends the ask of a yes that was too old when it came, also while the disk is full", async () => {
  const mac = await helperOfAnn([ZOE]);
  await mac.hear(ZOE, { kind: "ask", ...signed(askText()) });
  mac.disk.isFull = true;
  vi.setSystemTime(7000 + YES_KEPT_MS);
  const answer = { code: TRIP.code, answer: "accepted", shareKey: key(0xb7) } as const;
  const yes = { v: 1, to: ZOE, askedAt: 5000, answeredAt: 7000, key: key(0xd7), answer };
  await mac.hear(ANN, { kind: "letter", ...signed(yes) });
  expect(mac.sent.at(-1)).toEqual({ to: ANN, message: { kind: "askers", askers: [] } });
});
