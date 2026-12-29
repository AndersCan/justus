import { expect, it } from "vite-plus/test";
import { addWaiting, MAX_WAITING, noneWaiting, overWaitingLimit } from "./before-proof";

const FRIEND = "f".repeat(64);
const ME = 1_000_000;

interface SayingOptions {
  messages: number;
  chars?: number;
  signedAs?: string;
}

function saying(options: SayingOptions) {
  const { messages, chars = 0, signedAs } = options;
  const waiting = noneWaiting();
  for (let sent = 0; sent < messages; sent += 1) addWaiting(waiting, "x".repeat(chars));
  return { waiting, signedAs };
}

/** Which connection closes, by its place in `all`. */
function closes(all: ReturnType<typeof saying>[]): number | undefined {
  return overWaitingLimit(all.entries(), { isKnown: (identity) => identity === FRIEND });
}

it("very many strangers with little each do not push out a friend with more", () => {
  const strangers = Array.from({ length: 204 }, (_, at) => {
    return saying({ messages: 156, signedAs: String(at).padStart(64, "0") });
  });
  const friend = saying({ messages: 400, signedAs: FRIEND });
  expect(closes([friend, ...strangers])).toBe(1);
  expect(closes([friend, saying({ messages: 200 }), ...strangers])).toBe(1);
  expect(closes([friend, ...strangers.slice(0, 100)])).toBeUndefined();
});

it("one connection over its own limit closes whoever it is", () => {
  const friend = saying({ messages: MAX_WAITING / ME, chars: ME, signedAs: FRIEND });
  expect(closes([saying({ messages: 1 }), friend])).toBe(1);
});

it("with only people this phone knows, the fullest closes", () => {
  const [some, most] = [10, 14].map((messages) => {
    return saying({ messages, chars: ME, signedAs: FRIEND });
  });
  expect(closes([some, most, some])).toBe(1);
});
