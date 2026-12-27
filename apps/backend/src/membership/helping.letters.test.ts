import { describe, expect, it } from "vite-plus/test";
import {
  type AlbumHere,
  ASK_KEPT_MS,
  askersFor,
  heldFor,
  type Helping,
  helpingFromJson,
  helpingToJson,
  keepCurrent,
  lettersFor,
  markHeld,
  MAX_ASKS_PER_ADMIN,
  MAX_ASKS_PER_CODE,
  NOT_HELPING,
  takeAsk,
  takeHelp,
  takeLetter,
  YES_KEPT_MS,
  yesLetters,
} from "./helping";
import type { LetterText } from "./letters";
import type { Signed } from "./records";

function key(seed: number): string {
  return seed.toString(16).padStart(64, "0");
}

const ANN = key(0xa1);
const EVE = key(0xe1);
const ZOE = key(0xd1);
const MAC = key(0xe7);
const TRIP = { album: key(0xb1), code: key(0xc1) };
const YES = { code: TRIP.code, answer: "accepted", shareKey: key(0xb7) } as const;
const HELD = { listsVersion: 4, keyringVersion: 2 };
const NO = { code: TRIP.code, answer: "declined", askedAt: 5000 } as const;

/** Everything counts as signed: letters.test.ts checks signatures. */
function verify(): boolean {
  return true;
}

let letters = 0;

function signed(text: object): Signed {
  letters += 1;
  const signature = letters.toString(16).padStart(128, "0");
  return { text: JSON.stringify(text), publicKey: key(1), signature };
}

function letterOf(change: Partial<LetterText> = {}): Signed {
  const letter = { v: 1, to: ZOE, askedAt: 5000, answeredAt: 7000, key: key(0xd7), answer: YES };
  return signed({ ...letter, ...change });
}

/** Zoe's ask through Ann's link is kept. */
function helping(): Helping {
  const card = signed({ v: 1, from: ANN, helper: MAC, boxKey: key(2) });
  const helped = takeHelp(NOT_HELPING, { owner: ANN, card, albums: [TRIP], helper: MAC, verify });
  const xwingKey = "1a".repeat(1216);
  const ask = { v: 1, from: ZOE, to: ANN, code: TRIP.code, askedAt: 5000, name: "Zoe", xwingKey };
  const kept = signed({ ...ask, outboxVersion: 1, sealedKey: "0f" });
  return takeAsk(helped, { ask: kept, sender: ZOE, now: 0, isIn: () => true, verify });
}

function take(state: Helping, letter: Signed): Helping {
  return takeLetter(state, { letter, sender: ANN, now: 0, verify });
}

/** A yes with the asker's "in" note that has this counter. */
function yesWith(counter: number): Signed {
  const note = { version: 1, album: TRIP.album, identity: ZOE, state: "in", counter, at: 1 };
  const signature = "f".repeat(128);
  const text = JSON.stringify({ ...note, publicKey: key(1), signature });
  return letterOf({ answer: { ...YES, note: text } });
}

function keptWord(state: Helping): string | undefined {
  return askersFor(state, { owner: ANN })[0]?.kept;
}

describe("takeLetter", () => {
  it("has a No at once, and a yes only once it is marked", () => {
    const no = letterOf({ answer: NO });
    expect(keptWord(take(helping(), no))).toBe(no.signature);
    const yes = letterOf();
    const taken = take(helping(), yes);
    expect(keptWord(taken)).toBeUndefined();
    expect(lettersFor(taken, { identity: ZOE })).toEqual([]);
    const marked = markHeld(taken, { signature: yes.signature, held: HELD });
    const word = { code: TRIP.code, identity: ZOE, kept: yes.signature, ...HELD };
    expect(askersFor(marked, { owner: ANN })).toEqual([word]);
    expect(lettersFor(marked, { identity: ZOE })).toEqual([{ code: TRIP.code, signed: yes }]);
    expect(lettersFor(marked, { identity: EVE })).toEqual([]);
    expect(markHeld(marked, { signature: yes.signature, held: { ...HELD } })).toBe(marked);
    expect(markHeld(marked, { signature: yes.signature, held: undefined })).toEqual(taken);
    const newer = markHeld(marked, {
      signature: yes.signature,
      held: { ...HELD, keyringVersion: 3 },
    });
    expect(askersFor(newer, { owner: ANN })).toEqual([{ ...word, keyringVersion: 3 }]);
  });

  it.each([
    { to: EVE },
    { askedAt: 4999 },
    { askedAt: 5001 },
    { answer: { ...YES, code: key(0xc9) } },
  ])("takes no letter for another ask (%#)", (change) => {
    const state = helping();
    expect(take(state, letterOf(change))).toBe(state);
  });

  it("takes none from somebody who is not the Admin of the ask", () => {
    const state = helping();
    expect(takeLetter(state, { letter: letterOf(), sender: EVE, now: 0, verify })).toBe(state);
  });

  it("keeps the newest letter, whichever came first", () => {
    const older = letterOf({ answeredAt: 7000 });
    const newer = letterOf({ answeredAt: 7001, answer: NO });
    const after = take(take(helping(), older), newer);
    expect(keptWord(after)).toBe(newer.signature);
    expect(take(after, older)).toBe(after);
    expect(markHeld(after, { signature: older.signature, held: HELD })).toBe(after);
  });

  it("goes with a newer ask of the same person", () => {
    const answered = take(helping(), letterOf());
    const newer = JSON.parse(answered.asks[0]?.ask.text ?? "{}") as object;
    const ask = signed({ ...newer, askedAt: 6000 });
    const after = takeAsk(answered, { ask, sender: ZOE, now: 0, isIn: () => true, verify });
    expect(yesLetters(after)).toEqual([]);
  });
});

const CARD = signed({ v: 1, from: ANN, helper: MAC, boxKey: key(2) });

interface ThroughOptions {
  code: string;
  sender: string;
}

function askThrough(state: Helping, options: ThroughOptions): Helping {
  const { code, sender } = options;
  const asked = { v: 1, from: sender, to: ANN, code, askedAt: 5000, name: "Eve" };
  const text = { ...asked, outboxVersion: 1, sealedKey: "0f", xwingKey: "1a".repeat(1216) };
  return takeAsk(state, { ask: signed(text), sender, now: 0, isIn: () => true, verify });
}

interface CrowdOptions {
  code: string;
}

function crowdOn(state: Helping, options: CrowdOptions): Helping {
  let after = state;
  for (let position = 0; position < MAX_ASKS_PER_CODE; position++) {
    after = askThrough(after, { ...options, sender: key(0x1000 + position) });
  }
  return after;
}

function naming(state: Helping, codes: readonly string[]): Helping {
  const albums = codes.map((code) => ({ ...TRIP, code }));
  return takeHelp(state, { owner: ANN, helper: MAC, card: CARD, albums, verify });
}

describe("a full list", () => {
  it("keeps a yes for its asker when newer links are flooded", () => {
    let state = take(helping(), letterOf());
    // Each link is flooded and turned off for the next.
    for (const code of [TRIP.code, key(0xc2), key(0xc3), key(0xc4)]) {
      state = crowdOn(naming(state, [code]), { code });
    }
    expect(state.asks).toHaveLength(MAX_ASKS_PER_ADMIN);
    expect(yesLetters(state).map(({ identity }) => identity)).toEqual([ZOE]);
    // The newest link has its whole share all the same.
    expect(state.asks.filter(({ code }) => code === key(0xc4))).toHaveLength(MAX_ASKS_PER_CODE);
  });

  it.each(["declined", "linkOff"] as const)("gives the place of a %s nobody took", (answer) => {
    const codes = [TRIP.code, key(0xc2), key(0xc3)];
    let state = naming(NOT_HELPING, codes);
    for (const code of codes.slice(0, 2)) state = crowdOn(state, { code });
    const real = { code: key(0xc3), sender: ZOE };
    expect(askThrough(state, real)).toBe(state);
    for (const { code, identity: to } of state.asks) {
      state = take(state, letterOf({ to, answer: { code, answer, askedAt: 5000 } }));
    }
    const before = state.asks;
    state = askThrough(state, real);
    expect(state.asks.slice(0, -1)).toEqual(before.slice(1));
    // Also when one code has all its places taken.
    const again = askThrough(state, { code: key(0xc2), sender: ZOE });
    const [gone] = state.asks.filter(({ code }) => code === key(0xc2));
    expect(again.asks.slice(0, -1)).toEqual(state.asks.filter((kept) => kept !== gone));
    expect(again.asks.slice(-2).map(({ identity }) => identity)).toEqual([ZOE, ZOE]);
  });
});

describe("keepCurrent", () => {
  const always = () => true;
  const never = () => undefined;

  interface CurrentOptions {
    out?: number;
    now?: number;
  }

  function current(state: Helping, options: CurrentOptions): Helping {
    const outCounterOf = options.out === undefined ? never : () => options.out;
    const now = options.now ?? 0;
    return keepCurrent(state, { now, isIn: always, hasAlbumOf: always, outCounterOf });
  }

  it("ends a yes to somebody the Admin took out since, and no other ask", () => {
    const waiting = helping();
    expect(current(waiting, { out: 3 })).toBe(waiting);
    const answered = take(waiting, letterOf());
    expect(current(answered, {})).toBe(answered);
    // Without a note nothing says that the yes came later.
    expect(current(answered, { out: 1 }).asks).toEqual([]);
    expect(current(take(waiting, yesWith(2)), { out: 3 }).asks).toEqual([]);
  });

  it("keeps a yes from after the Remove", () => {
    const letInAgain = take(helping(), yesWith(4));
    expect(current(letInAgain, { out: 3 })).toBe(letInAgain);
  });

  it("keeps a No 30 days from when it came, and not from the ask", () => {
    const [letter, now] = [letterOf({ answer: NO }), ASK_KEPT_MS - 1];
    const late = takeLetter(helping(), { letter, sender: ANN, now, verify });
    expect(current(helping(), { now: ASK_KEPT_MS }).asks).toEqual([]);
    expect(current(late, { now: now + ASK_KEPT_MS - 1 })).toBe(late);
    expect(current(late, { now: now + ASK_KEPT_MS }).asks).toEqual([]);
  });

  it("keeps a yes 2 days from when the Admin signed it, and not from when it came", () => {
    const [answeredAt, now] = [7000, YES_KEPT_MS];
    const late = takeLetter(helping(), {
      letter: letterOf({ answeredAt }),
      sender: ANN,
      now,
      verify,
    });
    expect(yesLetters(late)).toHaveLength(1);
    expect(current(late, { now: answeredAt + YES_KEPT_MS - 1 })).toBe(late);
    expect(current(late, { now: answeredAt + YES_KEPT_MS }).asks).toEqual([]);
  });

  it("keeps a yes that was signed later than it is now 2 days from when it came", () => {
    const now = 9000;
    const letter = letterOf({ answeredAt: now + ASK_KEPT_MS });
    const ahead = takeLetter(helping(), { letter, sender: ANN, now, verify });
    expect(current(ahead, { now: now + YES_KEPT_MS - 1 })).toBe(ahead);
    expect(current(ahead, { now: now + YES_KEPT_MS }).asks).toEqual([]);
    // This device's clock was ahead as well, and was put right.
    const back = current(ahead, { now: 100 });
    expect(current(back, { now: 100 + YES_KEPT_MS - 1 })).toBe(back);
    expect(current(back, { now: 100 + YES_KEPT_MS }).asks).toEqual([]);
  });

  it("takes in no yes that is 2 days old, and ends its ask", () => {
    const now = 7000 + YES_KEPT_MS;
    const options = { sender: ANN, now, verify };
    expect(takeLetter(helping(), { ...options, letter: letterOf() }).asks).toEqual([]);
    const refusal = letterOf({ answer: NO });
    expect(keptWord(takeLetter(helping(), { ...options, letter: refusal }))).toBe(
      refusal.signature,
    );
    // A newer answer is here already.
    const answered = take(helping(), letterOf({ answeredAt: 8000 }));
    expect(takeLetter(answered, { ...options, letter: letterOf() })).toBe(answered);
  });
});

describe("heldFor", () => {
  const RING = key(0xaa);
  const SHARE = YES.shareKey;
  const yes: LetterText = {
    v: 1,
    to: ZOE,
    askedAt: 5000,
    answeredAt: 7000,
    key: key(0xd7),
    answer: { ...YES, keyring: RING },
  };
  const keyring = { key: RING, identities: new Set([ZOE]), version: 2 };
  const here: AlbumHere = {
    shareKey: SHARE,
    listed: new Set([key(0xd7)]),
    listsVersion: 4,
    keyring,
  };

  it("names the versions once the lists and the keyring have the asker", () => {
    expect(heldFor(yes, here)).toEqual(HELD);
    const plain = { ...yes, answer: YES };
    expect(heldFor(plain, { ...here, keyring: undefined })).toEqual({ listsVersion: 4 });
  });

  it.each<Partial<AlbumHere>>([
    { shareKey: key(9) },
    { listed: new Set([ZOE]) },
    { keyring: undefined },
    { keyring: { ...keyring, key: key(9) } },
    { keyring: { ...keyring, identities: new Set([EVE]) } },
  ])("holds nothing while a part is not here (%#)", (change) => {
    expect(heldFor(yes, { ...here, ...change })).toBeUndefined();
  });

  it("holds no album for a No", () => {
    expect(heldFor({ ...yes, answer: NO }, here)).toBeUndefined();
  });
});

describe("the file", () => {
  it("keeps the letters over a restart", () => {
    const letter = yesWith(3);
    const state = markHeld(take(helping(), letter), { signature: letter.signature, held: HELD });
    expect(state.asks[0]?.letter).toMatchObject({ noteCounter: 3, held: HELD });
    expect(helpingFromJson(JSON.parse(JSON.stringify(helpingToJson(state))))).toEqual(state);
  });

  it("does not read with a damaged letter", () => {
    const state = take(helping(), letterOf());
    const damaged = state.asks.map((ask) => ({ ...ask, letter: { ...ask.letter, isYes: "yes" } }));
    expect(helpingFromJson({ version: 1, ...state, asks: damaged })).toBeUndefined();
  });
});
