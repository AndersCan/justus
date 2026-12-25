import { CoreError, ErrorCode } from "@ekrooh/bare/core";
import { expect, test } from "vite-plus/test";
import { readSavedChoices } from "./read-saved-choices";

type Read = Parameters<typeof readSavedChoices>[0]["read"];
type Answer = Awaited<ReturnType<Read>>;

const saved: Answer = [null, { values: { "kid-mode": "on" } }];

function failed(code: string): Answer {
  return [new CoreError(code, "no answer"), null];
}

/** Reads from a phone that gives these answers, one per try. */
async function readFrom(answers: Answer[]) {
  const waits: number[] = [];
  const left = [...answers];
  const values = await readSavedChoices({
    read: async () => left.shift() ?? failed(ErrorCode.HOST_ERROR),
    wait: async (ms) => void waits.push(ms),
  });
  return { values, waits, left: left.length };
}

test("Kid mode is still found after a lost connection and a slow answer", async () => {
  const lost = Array.from({ length: 20 }, () => failed(ErrorCode.TRANSPORT_ERROR));
  const answers = [...lost, failed(ErrorCode.TIMEOUT), saved];
  const outcome = await readFrom(answers);
  expect(outcome.values).toEqual({ "kid-mode": "on" });
  expect(outcome.waits).toHaveLength(21);
  expect(Math.min(...outcome.waits)).toBeGreaterThan(0);
});

test("a phone that cannot read its choices is not asked again", async () => {
  const outcome = await readFrom([failed(ErrorCode.HOST_ERROR), saved]);
  expect(outcome).toEqual({ values: undefined, waits: [], left: 1 });
});
