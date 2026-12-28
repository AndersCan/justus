import { type EventSpec, invokeEvent } from "@ekrooh/bare/core";
import type { ComputerCode } from "../computers/types";
import type { NewPhoneSummary } from "./types";

/** The calls wait until the albums are open. */
const NEW_PHONE_TIMEOUT_MS = 30_000;

export const newPhoneSpecs = {
  read: {
    pluginId: "justus.newPhone",
    name: "newPhone.read",
    args: {} as Record<string, never>,
    result: {} as NewPhoneSummary,
  },
  showCode: {
    pluginId: "justus.newPhone",
    name: "newPhone.showCode",
    args: {} as Record<string, never>,
    result: {} as NewPhoneSummary,
  },
  hideCode: {
    pluginId: "justus.newPhone",
    name: "newPhone.hideCode",
    args: {} as Record<string, never>,
    result: {} as NewPhoneSummary,
  },
  bring: {
    pluginId: "justus.newPhone",
    name: "newPhone.bring",
    args: {} as ComputerCode,
    result: {} as NewPhoneSummary,
  },
  stopBringing: {
    pluginId: "justus.newPhone",
    name: "newPhone.stopBringing",
    args: {} as Record<string, never>,
    result: {} as NewPhoneSummary,
  },
  answer: {
    pluginId: "justus.newPhone",
    name: "newPhone.answer",
    args: {} as { phone: string; isMine: boolean },
    result: {} as NewPhoneSummary,
  },
  startOver: {
    pluginId: "justus.newPhone",
    name: "newPhone.startOver",
    args: {} as { isWanted: boolean },
    result: {} as NewPhoneSummary,
  },
} as const satisfies Record<string, EventSpec<any, any>>;

export const newPhoneEvents = {
  read() {
    return invokeEvent(newPhoneSpecs.read, {}, null, NEW_PHONE_TIMEOUT_MS);
  },
  /** On somebody's computer: a new code, which ends the one before. */
  showCode() {
    return invokeEvent(newPhoneSpecs.showCode, {}, null, NEW_PHONE_TIMEOUT_MS);
  },
  hideCode() {
    return invokeEvent(newPhoneSpecs.hideCode, {}, null, NEW_PHONE_TIMEOUT_MS);
  },
  /** On a new phone: brings the code to the computer that shows it. */
  bring(code: ComputerCode) {
    return invokeEvent(newPhoneSpecs.bring, code, null, NEW_PHONE_TIMEOUT_MS);
  },
  /** Stops looking for the computer, or puts away how it ended. */
  stopBringing() {
    return invokeEvent(newPhoneSpecs.stopBringing, {}, null, NEW_PHONE_TIMEOUT_MS);
  },
  /** On the old phone: whether the new one is this person's. A no also removes the computer that named it. */
  answer(phone: string, isMine: boolean) {
    return invokeEvent(newPhoneSpecs.answer, { phone, isMine }, null, NEW_PHONE_TIMEOUT_MS);
  },
  /** On a phone that was replaced or refused: whether the next start deletes everything Justus saved on it. */
  startOver(isWanted: boolean) {
    return invokeEvent(newPhoneSpecs.startOver, { isWanted }, null, NEW_PHONE_TIMEOUT_MS);
  },
};
