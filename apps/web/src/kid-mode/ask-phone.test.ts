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
  const failure = new CoreError(ErrorCode.UNSUPPORTED_EVENT, "no such event");
  expect(await onPhone(async () => [failure, null])).toBe("noScreenLock");
});

test("an unlock nobody answered is no way round it", async () => {
  const failure = new CoreError(ErrorCode.TIMEOUT, "too late");
  expect(await onPhone(async () => [failure, null])).toBe("notUnlocked");
});

test("a browser or computer is not asked", async () => {
  const answer = await askPhone({
    isPhoneApp: () => false,
    confirm: () => Promise.reject(new Error("asked")),
  });
  expect(answer).toBe("noScreenLock");
});
