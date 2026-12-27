import { describe, expect, it } from "vite-plus/test";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../../test/fakes/fake-world";
import type { DriveStore, OpenResult } from "../ports/drive-store";
import {
  type AskText,
  type CardText,
  isOlderLetter,
  type LetterText,
  readAsk,
  readCard,
  readLetter,
  writeAsk,
  writeCard,
  writeLetter,
} from "./letters";
import { MAX_SIGNED_BYTES, type Signed } from "./records";

const CODE = "c".repeat(64);
const HELPER = "9".repeat(64);
const YES: LetterText = {
  v: 1,
  to: "a".repeat(64),
  askedAt: 5000,
  answeredAt: 9000,
  key: "d".repeat(64),
  answer: { code: CODE, answer: "accepted", shareKey: "e".repeat(64), note: '{"version":1}' },
};

async function twoPhones() {
  const hub = createFakeHub();
  const admin = createFakeDriveStore({ hub, node: addFakeNode(hub) });
  const other = createFakeDriveStore({ hub, node: addFakeNode(hub) });
  const from = (await admin.openOwn()).key;
  const otherId = (await other.openOwn()).key;
  return { admin, other, from, otherId, verify: other.verifyIdentity.bind(other) };
}

function cardOf(from: string): CardText {
  return { v: 1, from, helper: HELPER, boxKey: "b".repeat(64) };
}

function askOf(from: string): AskText {
  return {
    v: 1,
    from,
    to: "a".repeat(64),
    code: CODE,
    askedAt: 5000,
    name: "Zoë",
    outboxVersion: 7,
    sealedKey: "0f".repeat(300),
    xwingKey: "1a".repeat(1216),
  };
}

function valueOf<T>(result: OpenResult<T>): T {
  const [error, value] = result;
  if (error) throw error;
  return value;
}

function signerOn(drives: DriveStore): DriveStore["signAsIdentity"] {
  return (message) => drives.signAsIdentity(message);
}

interface SignAsIsOptions {
  label: string;
  text: string;
}

/** Signs a text as it is, also one that is never written. */
async function signedAsIs(drives: DriveStore, options: SignAsIsOptions): Promise<Signed> {
  const { label, text } = options;
  return { text, ...valueOf(await drives.signAsIdentity(Buffer.from(`${label}${text}`))) };
}

/** The text of a letter, that many bytes long. Most of them are two-byte characters, so counting characters gives fewer. */
function paddedTo(bytes: number): string {
  const text = JSON.stringify({ ...YES, pad: "" });
  const left = bytes - Buffer.byteLength(text, "utf8");
  const pad = "é".repeat(Math.floor(left / 2)) + "x".repeat(left % 2);
  return JSON.stringify({ ...YES, pad });
}

const LABELS = { card: "justus-card/v1:", ask: "justus-ask/v1:", letter: "justus-letter/v1:" };

describe("a text read as another kind", () => {
  it("is refused under each label but its own", async () => {
    const { admin, from, verify } = await twoPhones();
    // Every field of all three kinds: only the label tells which one was signed.
    const text = JSON.stringify({ ...askOf(from), ...cardOf(from), ...YES });
    const readAs = {
      card: (signed: Signed) => readCard(signed, { from, helper: HELPER, verify }),
      ask: (signed: Signed) => readAsk(signed, { verify }),
      letter: (signed: Signed) => readLetter(signed, { from, verify }),
    };
    const accepted = await Promise.all(
      Object.entries(LABELS).map(async ([name, label]) => {
        const signed = await signedAsIs(admin, { label, text });
        return [
          name,
          Object.entries(readAs).flatMap(([kind, read]) => (read(signed) ? [kind] : [])),
        ];
      }),
    );
    expect(accepted).toEqual([
      ["card", ["card"]],
      ["ask", ["ask"]],
      ["letter", ["letter"]],
    ]);
  });

  it("is refused when it was signed without a label", async () => {
    const { admin, from, verify } = await twoPhones();
    const signed = await signedAsIs(admin, { label: "", text: JSON.stringify(cardOf(from)) });
    expect(readCard(signed, { from, helper: HELPER, verify })).toBeUndefined();
  });
});

describe("the Admin's card", () => {
  it("reads on another phone as it was written", async () => {
    const { admin, from, verify } = await twoPhones();
    const card = valueOf(await writeCard(signerOn(admin), cardOf(from)));
    expect(readCard(card, { from, helper: HELPER, verify })).toEqual(cardOf(from));
    expect(readCard(card, { from: from.toUpperCase(), helper: HELPER, verify })).toEqual(
      cardOf(from),
    );
  });

  it("does not read when the Admin the link named did not sign it", async () => {
    const { other, from, otherId, verify } = await twoPhones();
    const theirs = valueOf(await writeCard(signerOn(other), cardOf(otherId)));
    expect(readCard(theirs, { from, helper: HELPER, verify })).toBeUndefined();
    const posing = valueOf(await writeCard(signerOn(other), cardOf(from)));
    expect(readCard(posing, { from, helper: HELPER, verify })).toBeUndefined();
  });

  it("does not read when it names somebody else, or its key was swapped", async () => {
    const { admin, from, otherId, verify } = await twoPhones();
    const wrongName = valueOf(await writeCard(signerOn(admin), cardOf(otherId)));
    expect(readCard(wrongName, { from, helper: HELPER, verify })).toBeUndefined();
    const card = valueOf(await writeCard(signerOn(admin), cardOf(from)));
    const swapped = { ...card, text: card.text.replace("b".repeat(64), "f".repeat(64)) };
    expect(readCard(swapped, { from, helper: HELPER, verify })).toBeUndefined();
  });
});

describe("a card shown by another phone than the helper it was signed for", () => {
  it("does not read", async () => {
    const { admin, from, otherId, verify } = await twoPhones();
    const card = valueOf(await writeCard(signerOn(admin), cardOf(from)));
    expect(readCard(card, { from, helper: otherId, verify })).toBeUndefined();
    expect(readCard(card, { from, helper: HELPER.toUpperCase(), verify })).toEqual(cardOf(from));
  });

  it("does not read when it names no helper", async () => {
    const { admin, from, verify } = await twoPhones();
    const { helper: _helper, ...unnamed } = cardOf(from);
    const signed = await signedAsIs(admin, { label: LABELS.card, text: JSON.stringify(unnamed) });
    expect(readCard(signed, { from, helper: HELPER, verify })).toBeUndefined();
  });
});

describe("an ask", () => {
  it("reads as it was written, also one that is taken back", async () => {
    const { admin, from, verify } = await twoPhones();
    const ask = askOf(from);
    expect(readAsk(valueOf(await writeAsk(signerOn(admin), ask)), { verify })).toEqual(ask);
    const { sealedKey: _sealed, ...takenBack } = ask;
    const written = valueOf(await writeAsk(signerOn(admin), takenBack));
    expect(readAsk(written, { verify })).toEqual(takenBack);
  });

  it("does not read when the asker it names did not sign it, or it was changed", async () => {
    const { admin, other, from, verify } = await twoPhones();
    const posing = valueOf(await writeAsk(signerOn(other), askOf(from)));
    expect(readAsk(posing, { verify })).toBeUndefined();
    const ask = valueOf(await writeAsk(signerOn(admin), askOf(from)));
    const changed = { ...ask, text: ask.text.replace("5000", "5001") };
    expect(readAsk(changed, { verify })).toBeUndefined();
  });

  it.each([
    { to: "short" },
    { code: 7 },
    { askedAt: "now" },
    { outboxVersion: undefined },
    { outboxVersion: "7" },
    { outboxVersion: 0 },
    { outboxVersion: 7.5 },
    { xwingKey: "1a" },
    { sealedKey: "" },
    { sealedKey: "not hex" },
    { v: 2 },
  ])("does not read with a wrong field (%#)", async (change) => {
    const { admin, from, verify } = await twoPhones();
    const text = JSON.stringify({ ...askOf(from), ...change });
    const signed = await signedAsIs(admin, { label: LABELS.ask, text });
    expect(readAsk(signed, { verify })).toBeUndefined();
  });

  it("gives a name clipped as other names from phones are", async () => {
    const { admin, from, verify } = await twoPhones();
    const long = { ...askOf(from), name: "x".repeat(500) };
    const ask = valueOf(await writeAsk(signerOn(admin), long));
    expect(readAsk(ask, { verify })?.name).toHaveLength(80);
  });
});

describe("a letter from the Admin", () => {
  it.each<LetterText>([
    YES,
    { ...YES, helperNote: '{"version":1,"state":"in"}' },
    { ...YES, answer: { code: CODE, answer: "declined", askedAt: 5000 } },
    { ...YES, answer: { code: CODE, answer: "linkOff", askedAt: 5000, why: "turnedOff" } },
  ])("reads on another phone as it was written (%#)", async (text) => {
    const { admin, from, verify } = await twoPhones();
    const letter = valueOf(await writeLetter(signerOn(admin), text));
    expect(readLetter(letter, { from, verify })).toEqual(text);
  });

  it("does not read when somebody else signed it", async () => {
    const { other, from, verify } = await twoPhones();
    const letter = valueOf(await writeLetter(signerOn(other), YES));
    expect(readLetter(letter, { from, verify })).toBeUndefined();
  });

  it("does not read when its text was changed", async () => {
    const { admin, from, verify } = await twoPhones();
    const letter = valueOf(await writeLetter(signerOn(admin), YES));
    const changed = { ...letter, text: letter.text.replace("5000", "5001") };
    expect(readLetter(changed, { from, verify })).toBeUndefined();
  });

  it("does not read a text over the cap, counted in bytes", async () => {
    const { admin, from, verify } = await twoPhones();
    const { letter: label } = LABELS;
    const longest = await signedAsIs(admin, { label, text: paddedTo(MAX_SIGNED_BYTES) });
    expect(readLetter(longest, { from, verify })).toEqual(YES);
    const tooLong = await signedAsIs(admin, { label, text: paddedTo(MAX_SIGNED_BYTES + 1) });
    expect(readLetter(tooLong, { from, verify })).toBeUndefined();
  });

  it.each([
    { code: CODE, answer: "received", askedAt: 1, albumName: "Trip", ownerName: "Ann" },
    { code: CODE, answer: "somethingNew" },
  ])("does not read an answer that settles no ask (%#)", async (answer) => {
    const { admin, from, verify } = await twoPhones();
    const text = JSON.stringify({ ...YES, answer });
    const letter = await signedAsIs(admin, { label: LABELS.letter, text });
    expect(readLetter(letter, { from, verify })).toBeUndefined();
  });

  it("does not read a well-formed handover signed by the Admin", async () => {
    const { admin, from, verify } = await twoPhones();
    const signed = valueOf(await admin.signAsIdentity(Buffer.from("x")));
    const answer = { code: CODE, answer: "handedOver", chain: [{ from, to: YES.to, ...signed }] };
    const text = JSON.stringify({ ...YES, answer });
    const letter = await signedAsIs(admin, { label: LABELS.letter, text });
    expect(readLetter(letter, { from, verify })).toBeUndefined();
  });

  it.each([
    "not JSON",
    JSON.stringify({ ...YES, v: 2 }),
    JSON.stringify({ ...YES, to: "short" }),
    JSON.stringify({ ...YES, key: 7 }),
    JSON.stringify({ ...YES, askedAt: "now" }),
    JSON.stringify({ ...YES, answeredAt: undefined }),
    JSON.stringify({ ...YES, answeredAt: "now" }),
  ])("does not read a text with a wrong field (%#)", async (text) => {
    const { admin, from, verify } = await twoPhones();
    const letter = await signedAsIs(admin, { label: LABELS.letter, text });
    expect(readLetter(letter, { from, verify })).toBeUndefined();
  });

  it("is not written when no phone would read it", async () => {
    const { admin } = await twoPhones();
    const movedFrom = Array.from({ length: 200 }, () => CODE);
    const answer: LetterText["answer"] = { code: CODE, answer: "accepted", shareKey: CODE };
    const long = { ...YES, answer: { ...answer, movedFrom } };
    const refused = await Promise.all(
      [long, { ...YES, to: "short" }].map((text) => writeLetter(signerOn(admin), text)),
    );
    expect(refused.map(([error]) => error?.message)).toEqual([
      "letter is too large",
      "letter has a wrong field",
    ]);
  });
});

describe("isOlderLetter", () => {
  it.each([
    { askedAt: 5000, answeredAt: 8999, isOlder: true },
    { askedAt: 5000, answeredAt: 9000, isOlder: false },
    { askedAt: 5000, answeredAt: 9001, isOlder: false },
    { askedAt: 4999, answeredAt: 9001, isOlder: true },
    { askedAt: 5001, answeredAt: 8999, isOlder: false },
  ])("compares the ask first, then the answer (%#)", ({ isOlder, ...times }) => {
    expect(isOlderLetter(times, { than: YES })).toBe(isOlder);
  });
});
