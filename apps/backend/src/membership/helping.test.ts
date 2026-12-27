import { describe, expect, it } from "vite-plus/test";
import {
  type AlbumOfAdmin,
  ASK_KEPT_MS,
  askersFor,
  asksFor,
  cardsFor,
  codesServed,
  type Helping,
  helpingFromJson,
  helpingToJson,
  keepCurrent,
  MAX_ASKS_PER_ADMIN,
  MAX_ASKS_PER_CODE,
  NOT_HELPING,
  takeAsk,
  takeHelp,
} from "./helping";
import type { AskText } from "./letters";
import { MAX_ASKERS, MAX_SIGNED_BYTES, type Signed } from "./records";

function key(seed: number): string {
  return seed.toString(16).padStart(64, "0");
}

const ANN = key(0xa1);
const EVE = key(0xe1);
const TRIP = { album: key(0xb1), code: key(0xc1) };
const HOME = { album: key(0xb2), code: key(0xc2) };
const ZOE = key(0xd1);
const MAC = key(0xf0);

/** Everything counts as signed: letters.test.ts checks signatures. */
const verify = () => true;
/** This device is in every album, unless a test says otherwise. */
const isIn = () => true;
const hasAlbumOf = () => true;
const outCounterOf = () => undefined;

function signed(text: object): Signed {
  return { text: JSON.stringify(text), publicKey: key(1), signature: "f".repeat(128) };
}

function cardOf(from: string): Signed {
  return signed({ v: 1, from, helper: MAC, boxKey: key(2) });
}

function askOf(change: Partial<AskText> = {}): Signed {
  const xwingKey = "1a".repeat(1216);
  const ask = { v: 1, from: ZOE, to: ANN, code: TRIP.code, askedAt: 5000, name: "Zoe", xwingKey };
  return signed({ ...ask, outboxVersion: 1, sealedKey: "0f", ...change });
}

function takenBack(change: Partial<AskText> = {}): Signed {
  return askOf({ sealedKey: undefined, ...change });
}

function helpingAnn(albums = [TRIP, HOME]): Helping {
  return takeHelp(NOT_HELPING, { owner: ANN, helper: MAC, card: cardOf(ANN), albums, verify });
}

interface TakeOptions {
  sender?: string;
  now?: number;
  isIn?: (options: AlbumOfAdmin) => boolean;
}

function take(state: Helping, ask: Signed, options: TakeOptions = {}): Helping {
  return takeAsk(state, { ask, sender: ZOE, now: 0, verify, isIn, ...options });
}

interface CrowdOptions {
  to?: string;
  code: string;
  first: number;
  count: number;
}

/** `count` people ask through `code`. */
function crowd(state: Helping, options: CrowdOptions): Helping {
  const { to = ANN, code, first, count } = options;
  const people = Array.from({ length: count }, (_, position) => key(first + position));
  return people.reduce(
    (filled, sender) => take(filled, askOf({ from: sender, to, code }), { sender }),
    state,
  );
}

describe("takeHelp", () => {
  it("changes nothing for somebody who names no album and was not helped", () => {
    const none = { owner: ANN, helper: MAC, card: cardOf(ANN), albums: [], verify };
    expect(takeHelp(NOT_HELPING, none)).toBe(NOT_HELPING);
  });

  it("keeps the card and the albums of an Admin", () => {
    expect(helpingAnn()).toEqual({
      admins: { [ANN]: { card: cardOf(ANN), albums: [TRIP, HOME] } },
      asks: [],
    });
  });

  it("changes nothing for a card the sender did not sign as their own", () => {
    const state = helpingAnn();
    const others = { owner: EVE, helper: MAC, card: cardOf(ANN), albums: [TRIP], verify };
    expect(takeHelp(state, others)).toBe(state);
    const forged = { owner: ANN, helper: MAC, card: cardOf(ANN), albums: [], verify: () => false };
    expect(takeHelp(state, forged)).toBe(state);
    const forAnother = { owner: ANN, helper: ZOE, card: cardOf(ANN), albums: [], verify };
    expect(takeHelp(state, forAnother)).toBe(state);
  });

  it("drops the asks of an album that is not named any more, and keeps those of a code that changed", () => {
    const asked = take(take(helpingAnn(), askOf()), askOf({ from: EVE, code: HOME.code }), {
      sender: EVE,
    });
    const next = { album: TRIP.album, code: key(0xc9) };
    const after = takeHelp(asked, {
      owner: ANN,
      helper: MAC,
      card: cardOf(ANN),
      albums: [next],
      verify,
    });
    expect(askersFor(after, { owner: ANN })).toEqual([{ code: TRIP.code, identity: ZOE }]);
    expect(codesServed(after, { isIn })).toEqual(new Set([next.code, TRIP.code]));
  });

  it("ends with an empty set of albums, for that Admin only", () => {
    const both = takeHelp(helpingAnn([TRIP]), {
      owner: EVE,
      helper: MAC,
      card: cardOf(EVE),
      albums: [HOME],
      verify,
    });
    const asked = take(both, askOf());
    const after = takeHelp(asked, {
      owner: ANN,
      helper: MAC,
      card: cardOf(ANN),
      albums: [],
      verify,
    });
    expect(after).toEqual({ admins: { [EVE]: { card: cardOf(EVE), albums: [HOME] } }, asks: [] });
  });
});

describe("takeAsk", () => {
  it("keeps an ask for the Admin it names", () => {
    const state = take(helpingAnn(), askOf(), { now: 9 });
    expect(state.asks).toEqual([
      { owner: ANN, ...TRIP, identity: ZOE, askedAt: 5000, keptAt: 9, ask: askOf() },
    ]);
    expect(asksFor(state, { owner: ANN })).toEqual([askOf()]);
    expect(asksFor(state, { owner: EVE })).toEqual([]);
  });

  it.each([
    ["somebody else's connection brought it", askOf(), { sender: EVE }],
    ["it is for an Admin this device does not help", askOf({ to: EVE }), {}],
    ["its code is no link of that Admin", askOf({ code: key(9) }), {}],
    ["it is too large", askOf({ sealedKey: "0f".repeat(MAX_SIGNED_BYTES / 2) }), {}],
    ["it is no ask", cardOf(ZOE), {}],
  ])("changes nothing when %s", (_why, ask, options) => {
    const state = helpingAnn();
    expect(take(state, ask, options)).toBe(state);
  });

  it("changes nothing when the signature is wrong", () => {
    const state = helpingAnn();
    const options = { ask: askOf(), sender: ZOE, now: 0, verify: () => false, isIn };
    expect(takeAsk(state, options)).toBe(state);
  });

  it("changes nothing on a device that helps nobody", () => {
    expect(take(NOT_HELPING, askOf())).toBe(NOT_HELPING);
  });

  it("keeps one ask for each person and code: the newest", () => {
    const first = take(helpingAnn(), askOf());
    const newer = askOf({ askedAt: 6000 });
    const second = take(first, newer);
    expect(asksFor(second, { owner: ANN })).toEqual([newer]);
    expect(take(second, askOf())).toBe(second);
    expect(take(second, newer)).toBe(second);
  });

  it("takes no new ask through a code that was turned off", () => {
    const next = { album: TRIP.album, code: key(0xc9) };
    const asked = take(helpingAnn(), askOf());
    const after = takeHelp(asked, {
      owner: ANN,
      helper: MAC,
      card: cardOf(ANN),
      albums: [next],
      verify,
    });
    expect(take(after, askOf({ askedAt: 6000 }))).toBe(after);
  });

  it("drops an ask its asker takes back, but not a newer one", () => {
    const asked = take(helpingAnn(), askOf());
    expect(take(asked, takenBack()).asks).toEqual([]);
    expect(take(asked, takenBack({ askedAt: 4999 }))).toBe(asked);
    expect(take(asked, takenBack({ from: EVE }), { sender: EVE })).toBe(asked);
  });

  it("takes no more than the cap for one code, but still a newer ask of somebody on it", () => {
    const full = crowd(helpingAnn(), { code: TRIP.code, first: 0x1000, count: MAX_ASKS_PER_CODE });
    expect(full.asks).toHaveLength(MAX_ASKS_PER_CODE);
    expect(take(full, askOf())).toBe(full);
    expect(take(full, askOf({ code: HOME.code })).asks).toHaveLength(MAX_ASKS_PER_CODE + 1);
    const again = askOf({ from: key(0x1000), askedAt: 6000 });
    const renewed = take(full, again, { sender: key(0x1000) });
    expect(renewed.asks).toHaveLength(MAX_ASKS_PER_CODE);
    expect(asksFor(renewed, { owner: ANN })).toContain(again);
  });

  it("leaves room for another Admin's asks, whatever codes one Admin names", () => {
    const codes = [0xf1, 0xf2, 0xf3, 0xf4].map(key);
    const albums = codes.map((code) => ({ album: TRIP.album, code }));
    const eves = { owner: EVE, helper: MAC, card: cardOf(EVE), albums, verify };
    const full = codes.reduce(
      (state, code) => crowd(state, { to: EVE, code, first: 0x1000, count: MAX_ASKS_PER_CODE }),
      takeHelp(helpingAnn(), eves),
    );
    expect(full.asks).toHaveLength(MAX_ASKS_PER_ADMIN);
    expect(asksFor(take(full, askOf()), { owner: ANN })).toEqual([askOf()]);
  });

  it("counts the asks for one code for each Admin that names it", () => {
    const eves = { owner: EVE, helper: MAC, card: cardOf(EVE), albums: [TRIP], verify };
    const full = crowd(takeHelp(helpingAnn(), eves), {
      to: EVE,
      code: TRIP.code,
      first: 0x1000,
      count: MAX_ASKS_PER_CODE,
    });
    expect(full.asks).toHaveLength(MAX_ASKS_PER_CODE);
    expect(asksFor(take(full, askOf()), { owner: ANN })).toEqual([askOf()]);
  });

  it("drops the oldest ask through a link that is off for one through a new link, when full", () => {
    const links = [0xf1, 0xf2, 0xf3].map((seed) => ({ album: TRIP.album, code: key(seed) }));
    const [first, second, next] = links;
    const flooded = [first, second].reduce(
      (state, link) =>
        crowd(state, { code: link?.code ?? "", first: 0x1000, count: MAX_ASKS_PER_CODE }),
      helpingAnn(links),
    );
    const ask = askOf({ code: next?.code });
    expect(flooded.asks).toHaveLength(MAX_ASKS_PER_ADMIN);
    expect(take(flooded, ask)).toBe(flooded);
    const albums = links.slice(1);
    const help = { owner: ANN, helper: MAC, card: cardOf(ANN), albums, verify };
    const after = take(takeHelp(flooded, help), ask);
    expect(asksFor(after, { owner: ANN })).toEqual([
      ...asksFor(flooded, { owner: ANN }).slice(1),
      ask,
    ]);
  });

  it("takes no more than the cap in all", () => {
    const owners = [0xe1, 0xe2, 0xe3].map(key);
    const codes = [TRIP.code, HOME.code];
    const helping = owners.reduce((state, owner) => {
      const albums = [TRIP, HOME];
      return takeHelp(state, { owner, helper: MAC, card: cardOf(owner), albums, verify });
    }, helpingAnn());
    const full = owners.reduce((state, to) => {
      return codes.reduce((filled, code) => {
        return crowd(filled, { to, code, first: 0x1000, count: MAX_ASKS_PER_CODE });
      }, state);
    }, helping);
    expect(full.asks).toHaveLength(MAX_ASKERS);
    expect(take(full, askOf())).toBe(full);
  });

  it("takes no ask for an album this device is not in yet, and takes it once it is", () => {
    const state = helpingAnn();
    expect(take(state, askOf(), { isIn: () => false })).toBe(state);
    expect(take(state, askOf()).asks).toHaveLength(1);
  });
});

describe("keepCurrent", () => {
  it("gives back the same when nothing ends", () => {
    const state = take(helpingAnn(), askOf());
    expect(keepCurrent(state, { now: ASK_KEPT_MS - 1, isIn, outCounterOf, hasAlbumOf })).toBe(
      state,
    );
  });

  it("drops an ask that waited too long, by when it came", () => {
    const state = take(helpingAnn(), askOf({ askedAt: Number.MAX_SAFE_INTEGER }), { now: 10 });
    const after = keepCurrent(state, { now: 10 + ASK_KEPT_MS, isIn, outCounterOf, hasAlbumOf });
    expect(after).toEqual(helpingAnn());
  });

  it("drops the asks for an album this device is out of, and keeps every album the Admin named", () => {
    const state = take(helpingAnn(), askOf());
    const isInHome = ({ album }: AlbumOfAdmin) => album === HOME.album;
    expect(keepCurrent(state, { now: 0, isIn: isInHome, outCounterOf, hasAlbumOf })).toEqual(
      helpingAnn(),
    );
  });

  it("drops an Admin this device shares no album with", () => {
    const state = take(helpingAnn(), askOf());
    const isNowhere = { now: 0, isIn: () => false, outCounterOf, hasAlbumOf: () => false };
    expect(keepCurrent(state, isNowhere)).toEqual(NOT_HELPING);
  });
});

describe("cardsFor", () => {
  it("gives the card for the code of a link that is on, and for no other", () => {
    const state = take(helpingAnn(), askOf());
    const next = { album: TRIP.album, code: key(0xc9) };
    const help = { owner: ANN, helper: MAC, card: cardOf(ANN), albums: [next], verify };
    const after = takeHelp(state, help);
    const shown = [TRIP.code, next.code, key(9)].map((code) =>
      cardsFor(after, { isWanted: (each) => each === code, isIn }),
    );
    expect(shown).toEqual([[], [cardOf(ANN)], []]);
  });

  it("gives the card of every Admin that names the code", () => {
    const eves = { owner: EVE, helper: MAC, card: cardOf(EVE), albums: [TRIP], verify };
    const both = takeHelp(takeHelp(NOT_HELPING, eves), {
      owner: ANN,
      helper: MAC,
      card: cardOf(ANN),
      albums: [TRIP],
      verify,
    });
    const isWanted = (code: string) => code === TRIP.code;
    expect(cardsFor(both, { isWanted, isIn })).toEqual([cardOf(EVE), cardOf(ANN)]);
  });
});

it("shows and serves no album this device is not in yet", () => {
  const isInHome = ({ album }: AlbumOfAdmin) => album === HOME.album;
  const isWanted = (code: string) => code === TRIP.code;
  expect(cardsFor(helpingAnn(), { isWanted, isIn: isInHome })).toEqual([]);
  expect(codesServed(helpingAnn(), { isIn: isInHome })).toEqual(new Set([HOME.code]));
});

describe("the file", () => {
  it("reads as it was written", () => {
    const state = take(helpingAnn(), askOf());
    expect(helpingFromJson(JSON.parse(JSON.stringify(helpingToJson(state))))).toEqual(state);
  });

  it.each([
    7,
    { version: 2, admins: {}, asks: [] },
    { version: 1, admins: {} },
    { version: 1, admins: { ann: {} }, asks: [] },
    { version: 1, admins: { [ANN]: { card: cardOf(ANN), albums: [{}] } }, asks: [] },
    { version: 1, admins: {}, asks: [{ owner: ANN }] },
  ])("does not read in another shape (%#)", (parsed) => {
    expect(helpingFromJson(parsed)).toBeUndefined();
  });
});
