import { invokeEvent, type EventSpec } from "@ekrooh/bare/core";
import type { ComputerActivity } from "./activity";
import type { ComputerCode, ComputersSummary, DeletedPhotoKept, SavedPhotos } from "./types";

/** The calls wait until the albums are open. */
const COMPUTERS_TIMEOUT_MS = 30_000;
/** Videos are copied whole. */
const SAVE_TIMEOUT_MS = 10 * 60_000;

export const computerSpecs = {
  read: {
    pluginId: "justus.computers",
    name: "computers.read",
    args: {} as Record<string, never>,
    result: {} as ComputersSummary,
  },
  showCode: {
    pluginId: "justus.computers",
    name: "computers.showCode",
    args: {} as Record<string, never>,
    result: {} as ComputersSummary,
  },
  hideCode: {
    pluginId: "justus.computers",
    name: "computers.hideCode",
    args: {} as Record<string, never>,
    result: {} as ComputersSummary,
  },
  add: {
    pluginId: "justus.computers",
    name: "computers.add",
    args: {} as ComputerCode,
    result: {} as ComputersSummary,
  },
  stopAdding: {
    pluginId: "justus.computers",
    name: "computers.stopAdding",
    args: {} as Record<string, never>,
    result: {} as ComputersSummary,
  },
  rename: {
    pluginId: "justus.computers",
    name: "computers.rename",
    args: {} as { identity: string; name: string },
    result: {} as ComputersSummary,
  },
  shutOut: {
    pluginId: "justus.computers",
    name: "computers.shutOut",
    args: {} as { identity: string },
    result: {} as ComputersSummary,
  },
  startOver: {
    pluginId: "justus.computers",
    name: "computers.startOver",
    args: {} as { isWanted: boolean },
    result: {} as ComputersSummary,
  },
  activity: {
    pluginId: "justus.computers",
    name: "computers.activity",
    args: {} as Record<string, never>,
    result: {} as { activity?: ComputerActivity },
  },
  deletedPhotos: {
    pluginId: "justus.computers",
    name: "computers.deletedPhotos",
    args: {} as Record<string, never>,
    result: {} as { photos: readonly DeletedPhotoKept[] },
  },
  saveDeleted: {
    pluginId: "justus.computers",
    name: "computers.saveDeleted",
    args: {} as { ids?: string[] },
    result: {} as SavedPhotos,
  },
} as const satisfies Record<string, EventSpec<any, any>>;

export const computerEvents = {
  read() {
    return invokeEvent(computerSpecs.read, {}, null, COMPUTERS_TIMEOUT_MS);
  },
  /** On a computer that is nobody's: a new code, which ends the one before. */
  showCode() {
    return invokeEvent(computerSpecs.showCode, {}, null, COMPUTERS_TIMEOUT_MS);
  },
  hideCode() {
    return invokeEvent(computerSpecs.hideCode, {}, null, COMPUTERS_TIMEOUT_MS);
  },
  /** On the phone: brings the code to the computer that shows it. */
  add(code: ComputerCode) {
    return invokeEvent(computerSpecs.add, code, null, COMPUTERS_TIMEOUT_MS);
  },
  /** Stops looking for the computer, or puts away how it ended. */
  stopAdding() {
    return invokeEvent(computerSpecs.stopAdding, {}, null, COMPUTERS_TIMEOUT_MS);
  },
  rename(identity: string, name: string) {
    return invokeEvent(computerSpecs.rename, { identity, name }, null, COMPUTERS_TIMEOUT_MS);
  },
  /** The computer gets nothing more. It cannot come back until it is started over. */
  shutOut(identity: string) {
    return invokeEvent(computerSpecs.shutOut, { identity }, null, COMPUTERS_TIMEOUT_MS);
  },
  /**
   * On somebody's computer: the next start deletes everything saved here, and a phone can add it as new. Until
   * then `isWanted: false` takes that back.
   */
  startOver(isWanted: boolean) {
    return invokeEvent(computerSpecs.startOver, { isWanted }, null, COMPUTERS_TIMEOUT_MS);
  },
  /** On somebody's computer: what it did for them. Without `activity` on any other device. */
  activity() {
    return invokeEvent(computerSpecs.activity, {}, null, COMPUTERS_TIMEOUT_MS);
  },
  /** On somebody's computer: the newest of the photos they deleted that it still keeps. */
  deletedPhotos() {
    return invokeEvent(computerSpecs.deletedPhotos, {}, null, COMPUTERS_TIMEOUT_MS);
  },
  /** Copies these to the Downloads folder, or all of them. */
  saveDeleted(ids?: string[]) {
    return invokeEvent(computerSpecs.saveDeleted, ids ? { ids } : {}, null, SAVE_TIMEOUT_MS);
  },
};
