import { CoreError, ErrorCode } from "@ekrooh/bare/core";
import { expect, test } from "vite-plus/test";
import { askPhone } from "./ask-phone";

type Confirm = Parameters<typeof askPhone>[0]["confirm"];

function onPhone(confirm: Confirm) {
  return askPhone({ isPhoneApp: () => true, confirm });
}

test("only a confirmed unlock counts as unlocked", async () => {
  expect(await onPhone(async () => [null, { available: true, confirmed: true }])).toBe("unlocked");
  expect(await onPhone(async () => [null, { available: true, confirmed: false }])).toBe(
    "notUnlocked",
  );
});

test("without a screen lock, or a phone that cannot ask, the parent is not locked out", async () => {
  expect(await onPhone(async () => [null, { available: false, confirmed: false }])).toBe(
    "noScreenLock",
  );
  const noEvent = new CoreError(ErrorCode.UNSUPPORTED_EVENT, "no such event");
  expect(await onPhone(async () => [noEvent, null])).toBe("noScreenLock");
  const noHost = new CoreError(ErrorCode.UNSUPPORTED_CAPABILITY, "no host");
  expect(await onPhone(async () => [noHost, null])).toBe("noScreenLock");
});

test("an unlock that got no answer is no way round it", async () => {
  const codes = [
    ErrorCode.TIMEOUT,
    ErrorCode.TRANSPORT_ERROR,
    ErrorCode.HOST_ERROR,
    ErrorCode.INVALID_RESPONSE,
    "app.lock/anything",
  ];
  const answers = await Promise.all(
    codes.map((code) => onPhone(async () => [new CoreError(code, "no answer"), null])),
  );
  expect(answers).toEqual(codes.map(() => "notUnlocked"));
});

test("a browser or computer is not asked", async () => {
  const answer = await askPhone({
    isPhoneApp: () => false,
    confirm: () => Promise.reject(new Error("asked")),
  });
  expect(answer).toBe("noScreenLock");
});
