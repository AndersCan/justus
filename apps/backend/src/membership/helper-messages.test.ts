import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { REPLACE_EVERY_MS } from "./ask-pace";
import { ASK_AGAIN_MS, createHelperMessages, type WaitingAsk } from "./helper-messages";
import { type AlbumOfAdmin, type Helping, MAX_ASKS_PER_CODE, NOT_HELPING } from "./helping";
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

interface AlbumHere extends AlbumOfAdmin {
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
  const albums: AlbumHere[] = [];
  const topics = new Set<string>();
  const messages = createHelperMessages({
    ownIdentity: () => own,
    async sign() {
      return [null, { publicKey: key(1), signature: "f".repeat(128) }];
    },
    verify: () => true,
    connections: () => peers.map((identity, conn) => ({ conn, identity })),
    provenIdentity: async (conn) => peers[conn],
    send(conn, message) {
      sent.push({ to: peers[conn] ?? "", message });
      return true;
    },
    kept: { load: () => saves.at(-1) ?? NOT_HELPING, save: (next) => void saves.push(next) },
    topicOf: (code) => code,
    serveTopic: (code) => void topics.add(code),
    leaveTopic: (code) => void topics.delete(code),
    isCollaborator: ({ owner, album }) => {
      return albums.some((each) => each.isIn && each.owner === owner && each.album === album);
    },
    hasAlbumOf: (owner) => albums.some((each) => each.owner === owner),
    waitingAsks: () => [...asks],
    fileSealed: async ({ code, askedAt }) => askText({ from: own, code, askedAt }),
    mayRelay: () => true,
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
  return { messages, hear, sent, saves, albums, topics, kindsTo };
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
