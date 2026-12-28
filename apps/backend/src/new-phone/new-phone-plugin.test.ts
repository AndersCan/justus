import { NewPhoneError, type NewPhoneSummary } from "@justus/core";
import { expect, test } from "vite-plus/test";
import type { NewPhoneCodes, NewPhoneRefusal } from "./new-phone-code";
import { createNewPhonePlugin } from "./new-phone-plugin";

const MAC = "a".repeat(64);
const SECRET = "b".repeat(64);
const PHONE = "c".repeat(64);

/** Codes that note what they are asked, and answer everything with `refusal`. */
function setUp(refusal?: NewPhoneRefusal) {
  const summary: NewPhoneSummary = { questions: [] };
  const asked: unknown[] = [];
  function answer(what: unknown) {
    asked.push(what);
    return refusal;
  }
  const codes: NewPhoneCodes = {
    start() {},
    read: () => summary,
    showCode: () => answer("showCode"),
    hideCode: () => void asked.push("hideCode"),
    bring: (code) => answer({ bring: code }),
    stopBringing: () => void asked.push("stopBringing"),
    answer: (options) => Promise.resolve(answer({ answer: options })),
    startOver: (choice) => answer({ startOver: choice }),
    mayGoOn() {},
    hear: () => Promise.resolve(),
    close() {},
  };
  const adapter = createNewPhonePlugin({ codes: () => Promise.resolve(codes) }).runtimes.bare;
  function invoke(event: string, args: Record<string, unknown> = {}) {
    if (!adapter?.invoke) throw new Error("no invoke adapter");
    const context = { runtime: "bare", payload: new Uint8Array() } as const;
    return adapter.invoke(`newPhone.${event}`, args, context);
  }
  return { asked, invoke, summary };
}

test("every call answers with the new phones as they are now", async () => {
  const { asked, invoke, summary } = setUp();
  const calls: [string, Record<string, unknown>][] = [
    ["read", {}],
    ["showCode", {}],
    ["hideCode", {}],
    ["bring", { secret: SECRET, computer: MAC, name: "Mac" }],
    ["stopBringing", {}],
    ["answer", { phone: PHONE.toUpperCase(), isMine: true }],
    ["startOver", { isWanted: true }],
  ];
  const answers = await Promise.all(calls.map(([event, args]) => invoke(event, args)));
  expect(answers).toEqual(calls.map(() => [null, summary]));
  expect(asked).toEqual([
    "showCode",
    "hideCode",
    { bring: { secret: SECRET, computer: MAC, name: "Mac" } },
    "stopBringing",
    { answer: { phone: PHONE, isMine: true } },
    { startOver: { isWanted: true } },
  ]);
});

test.each([
  { secret: "b".repeat(63), computer: MAC },
  { secret: SECRET, computer: "not a key" },
  { secret: SECRET },
  {},
])("a code that is none is refused, and nobody is looked for: %o", async (code) => {
  const { asked, invoke } = setUp();
  expect(await invoke("bring", code)).toMatchObject([{ code: NewPhoneError.INVALID_CODE }, null]);
  expect(asked).toEqual([]);
});

test("a code is read in either case, and one without a name still has one", async () => {
  const { asked, invoke } = setUp();
  await invoke("bring", { secret: SECRET.toUpperCase(), computer: MAC.toUpperCase() });
  expect(asked).toEqual([{ bring: { secret: SECRET, computer: MAC, name: "Computer" } }]);
});

test("only a plain yes is one, for the phone and for starting over", async () => {
  const { asked, invoke } = setUp();
  await invoke("answer", { phone: PHONE, isMine: "no" });
  await invoke("startOver", { isWanted: 1 });
  expect(asked).toEqual([
    { answer: { phone: PHONE, isMine: false } },
    { startOver: { isWanted: false } },
  ]);
});

test.each([
  ["notOwned", NewPhoneError.NOT_OWNED],
  ["used", NewPhoneError.NOT_NEW],
  ["notFound", NewPhoneError.NOT_FOUND],
  ["notReplaced", NewPhoneError.NOT_REPLACED],
  ["notSaved", NewPhoneError.WRITE_FAILED],
] as const)("%s reaches the page as an error it knows", async (refusal, code) => {
  const { invoke } = setUp(refusal);
  expect(await invoke("showCode")).toMatchObject([{ code }, null]);
});
