import { describe, expect, it } from "vite-plus/test";
import {
  answersOnTheWay,
  choiceFromJson,
  choiceToJson,
  chooseHelper,
  confirmHelp,
  dropAnswers,
  endOldYeses,
  forgetPast,
  hearAskers,
  isReadyFor,
  MAX_PAST_HELPERS,
  NO_HELPER,
  oweAnswer,
  signedAnswer,
} from "./helper";
import { YES_KEPT_MS } from "./helping";

function key(seed: number): string {
  return seed.toString(16).padStart(64, "0");
}

const MAC = key(0xf0);
const PAD = key(0xf1);
const ZOE = key(0xd1);
const TRIP = { album: key(0xb1), code: key(0xc1) };
const ASK = {
  folderId: "trip",
  code: TRIP.code,
  identity: ZOE,
  askedAt: 5000,
  answer: "accepted",
} as const;
const NO = { ...ASK, answer: "declined" } as const;
const WORD = "ab".repeat(64);
const LETTER = {
  signed: { text: "{}", publicKey: key(1), signature: WORD },
  answeredAt: 7000,
};
const NOW = { listsVersion: 4, keyringVersion: 2 };
const THEIRS = { code: ASK.code, identity: ZOE };
const KEPT = { ...THEIRS, kept: WORD, ...NOW };

const named = chooseHelper(NO_HELPER, { helper: MAC });
const owed = signedAnswer(oweAnswer(named, ASK), { ask: ASK, letter: LETTER });

function waiting(state: Parameters<typeof answersOnTheWay>[0]): number {
  return answersOnTheWay(state, { folderId: "trip", versions: NOW });
}

describe("chooseHelper", () => {
  it("drops what went through the helper before, who is still to be told", () => {
    const state = confirmHelp(owed, { albums: [TRIP] });
    const next = chooseHelper(state, { helper: PAD });
    expect(next).toEqual({ ...NO_HELPER, answeredAt: 7000, helper: PAD, past: [MAC] });
    expect(chooseHelper(next, { helper: MAC })).toMatchObject({ helper: MAC, past: [PAD] });
    expect(chooseHelper(next, { helper: undefined })).toEqual({
      ...NO_HELPER,
      answeredAt: 7000,
      past: [MAC, PAD],
    });
  });

  it("changes nothing for the same helper", () => {
    expect(chooseHelper(owed, { helper: MAC })).toBe(owed);
    expect(chooseHelper(NO_HELPER, { helper: undefined })).toBe(NO_HELPER);
  });

  it("keeps only the newest helpers to tell", () => {
    const many = Array.from({ length: MAX_PAST_HELPERS + 2 }, (_, position) => key(position + 1));
    const last = many.reduce((state, helper) => chooseHelper(state, { helper }), NO_HELPER);
    expect(last.past).toEqual(many.slice(1, -1));
    expect(forgetPast(last, { helper: many[1] ?? "" }).past).toEqual(many.slice(2, -1));
    expect(forgetPast(last, { helper: ZOE })).toBe(last);
  });
});

describe("answersOnTheWay", () => {
  it("counts from the answer until the helper has the newest letter", () => {
    expect(waiting(named)).toBe(0);
    expect(waiting(oweAnswer(named, ASK))).toBe(1);
    expect(waiting(owed)).toBe(1);
    expect(answersOnTheWay(owed, { folderId: "home", versions: NOW })).toBe(0);
    const kept = hearAskers(owed, { askers: [KEPT] });
    expect(waiting(kept)).toBe(0);
    const newer = {
      ...LETTER,
      signed: { ...LETTER.signed, signature: "cd".repeat(64) },
      answeredAt: 7001,
    };
    const changed = signedAnswer(kept, { ask: ASK, letter: newer });
    expect(waiting(changed)).toBe(1);
    expect(waiting(hearAskers(changed, { askers: [KEPT] }))).toBe(1);
  });

  it("counts a yes until the helper has what this phone added since it looked", () => {
    const kept = hearAskers(owed, { askers: [KEPT] });
    const count = (versions: Parameters<typeof answersOnTheWay>[1]["versions"]) =>
      answersOnTheWay(kept, { folderId: "trip", versions });
    expect(count({ ...NOW, listsVersion: 5 })).toBe(1);
    expect(count({ ...NOW, keyringVersion: 3 })).toBe(1);
    // The keyring of this phone is not open yet.
    expect(count(undefined)).toBe(1);
    expect(count({ listsVersion: 3 })).toBe(0);
    const later = hearAskers(kept, { askers: [{ ...KEPT, listsVersion: 5 }] });
    expect(
      answersOnTheWay(later, { folderId: "trip", versions: { ...NOW, listsVersion: 5 } }),
    ).toBe(0);
    expect(hearAskers(later, { askers: [{ ...KEPT, listsVersion: 5 }] })).toBe(later);
    expect(waiting(hearAskers(owed, { askers: [{ ...THEIRS, kept: WORD }] }))).toBe(1);
  });

  it("counts a No until the helper has it, whatever the album is like", () => {
    const refused = signedAnswer(oweAnswer(named, NO), { ask: NO, letter: LETTER });
    expect(waiting(refused)).toBe(1);
    const kept = hearAskers(refused, { askers: [{ ...THEIRS, kept: WORD }] });
    expect(answersOnTheWay(kept, { folderId: "trip", versions: undefined })).toBe(0);
  });

  it("does not count that a link is off, which nobody answered", () => {
    const off = { ...ASK, answer: "linkOff" } as const;
    const state = oweAnswer(named, off);
    expect(waiting(state)).toBe(0);
    expect(waiting(signedAnswer(state, { ask: off, letter: LETTER }))).toBe(0);
  });

  it("counts again when the helper finds something missing", () => {
    const kept = hearAskers(owed, { askers: [KEPT] });
    expect(waiting(hearAskers(kept, { askers: [THEIRS] }))).toBe(1);
  });

  it("does not take a letter this phone has not signed for the word that one is kept", () => {
    const unsigned = oweAnswer(named, ASK);
    expect(hearAskers(unsigned, { askers: [KEPT] })).toBe(unsigned);
    expect(hearAskers(unsigned, { askers: [THEIRS] })).toBe(unsigned);
  });

  it("ends when the helper has the ask no more", () => {
    expect(hearAskers(owed, { askers: [{ ...THEIRS, identity: PAD }] }).answers).toEqual([]);
    expect(dropAnswers(owed, ({ identity }) => identity === ZOE).answers).toEqual([]);
    expect(dropAnswers(owed, () => false)).toBe(owed);
  });

  it("ends 2 days after the Admin signed a yes, and not for another answer", () => {
    const end = LETTER.answeredAt + YES_KEPT_MS;
    expect(endOldYeses(owed, { now: end - 1 })).toBe(owed);
    expect(endOldYeses(owed, { now: end }).answers).toEqual([]);
    const refused = signedAnswer(oweAnswer(named, NO), { ask: NO, letter: LETTER });
    expect(endOldYeses(refused, { now: end })).toBe(refused);
  });

  it("ends 2 days from the first look for a yes that is not signed", () => {
    const seen = endOldYeses(oweAnswer(named, ASK), { now: 100 });
    expect(endOldYeses(seen, { now: 99 + YES_KEPT_MS })).toBe(seen);
    expect(endOldYeses(seen, { now: 100 + YES_KEPT_MS }).answers).toEqual([]);
    const { answers } = signedAnswer(seen, { ask: ASK, letter: LETTER });
    expect(answers).toEqual(owed.answers);
  });

  it("ends 2 days from now for a yes signed before this phone's clock was put back", () => {
    const back = endOldYeses(owed, { now: 1 });
    expect(waiting(back)).toBe(1);
    const saved = choiceFromJson(JSON.parse(JSON.stringify(choiceToJson(back))));
    expect(saved).toEqual(back);
    expect(endOldYeses(back, { now: YES_KEPT_MS })).toBe(back);
    expect(endOldYeses(back, { now: 1 + YES_KEPT_MS }).answers).toEqual([]);
  });

  it("starts over for a newer ask of the same person", () => {
    const newer = oweAnswer(owed, { ...ASK, askedAt: 6000 });
    expect(newer.answers).toEqual([{ ...ASK, askedAt: 6000, isKept: false }]);
    expect(signedAnswer(newer, { ask: ASK, letter: LETTER })).toBe(newer);
    expect(oweAnswer(owed, ASK)).toBe(owed);
  });
});

it("starts over for another answer to the same ask, also when the helper has the one of before", () => {
  const kept = hearAskers(owed, { askers: [KEPT] });
  expect(waiting(kept)).toBe(0);
  const changed = oweAnswer(kept, NO);
  expect(changed.answers).toEqual([{ ...NO, isKept: false }]);
  expect(waiting(changed)).toBe(1);
  expect(oweAnswer(changed, NO)).toBe(changed);
  // The letter of the yes, signed meanwhile, is none for the No.
  expect(signedAnswer(changed, { ask: ASK, letter: LETTER })).toBe(changed);
});

it("is ready for an album once the helper answered to its link as it is now", () => {
  const state = confirmHelp(named, { albums: [TRIP] });
  expect(isReadyFor(named, TRIP)).toBe(false);
  expect(isReadyFor(state, TRIP)).toBe(true);
  expect(isReadyFor(state, { ...TRIP, code: key(0xc2) })).toBe(false);
  expect(confirmHelp(state, { albums: [TRIP] })).toBe(state);
});

describe("the saved choice", () => {
  it("reads as it was written", () => {
    const state = { ...confirmHelp(owed, { albums: [TRIP] }), past: [PAD] };
    const kept = hearAskers(state, { askers: [KEPT] });
    expect(kept.answers).toMatchObject([{ held: NOW }]);
    for (const each of [NO_HELPER, oweAnswer(named, ASK), state, kept]) {
      expect(choiceFromJson(JSON.parse(JSON.stringify(choiceToJson(each))))).toEqual(each);
    }
  });

  it.each([
    { version: 2 },
    { helper: "mac" },
    { past: ["mac"] },
    { answeredAt: "now" },
    { confirmed: [{ album: 1 }] },
    { answers: [{ ...ASK, isKept: "yes" }] },
    { answers: [{ ...ASK, isKept: true, answer: "received" }] },
    { answers: [{ ...ASK, isKept: true, letter: { answeredAt: 1 } }] },
  ])("does not read %j", (change) => {
    const written = JSON.parse(JSON.stringify(choiceToJson(owed))) as object;
    expect(choiceFromJson({ ...written, ...change })).toBeUndefined();
  });
});
