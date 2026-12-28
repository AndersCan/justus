import { ErrorCode } from "@ekrooh/bare/core";
import { expect, test } from "vite-plus/test";
import { isAnswer } from "./is-answer";

test.each([
  [ErrorCode.TIMEOUT, false],
  [ErrorCode.TRANSPORT_ERROR, false],
  ["justus.computers/is-owned", true],
])("%s is an answer: %s", (code, expected) => {
  expect(isAnswer({ code })).toBe(expected);
});
