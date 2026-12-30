import { invokeEvent, type EventSpec, type InvokeEnvelope } from "@ekrooh/bare/core";
import type { SharedBatch } from "./inbox";

/** Folder under the worklet cacheDir with one folder of files per share. */
export const SHARED_OUT_DIR = "shared-out";

export type SendFilesArgs = { batch: string; names: string[] };

export type BlockScreenshotsArgs = { isBlocked: boolean };

export type StatusBarArgs = {
  /** What is behind the clock and battery now is dark: a dark page, or the photo viewer. */
  isDark: boolean;
  /** The choice in Settings, `system` being Auto. The app's own screens and its next start screen follow it. */
  theme: "system" | "light" | "dark";
};

/** The code of a failed `share.save_files` when the person does not let Justus add to their Photos. */
export const SAVE_NOT_ALLOWED = "SAVE_NOT_ALLOWED";
/** The code of a failed `share.save_files` when the phone is full. */
export const SAVE_NO_SPACE = "SAVE_NO_SPACE";
/** The code of a failed `share.save_files` when the iPhone's Photos takes none of the files. */
export const SAVE_WRONG_TYPE = "SAVE_WRONG_TYPE";

/** Copying and storing up to 200 files. */
const SAVE_FILES_TIMEOUT_MS = 30 * 60_000;

/**
 * `justus.share` — host-only system share sheet. The worklet registers a stub
 * (no handlers) so the router delegates the invoke to the native host. The host
 * answers `{ shown: true }` once the sheet is on screen and fails only when it
 * could not show it; closing the sheet is not reported.
 */
export const shareSpecs = {
  send: {
    pluginId: "justus.share",
    name: "share.send",
    args: {} as { text: string },
    result: {} as { shown: true },
  },
  sendLogs: {
    pluginId: "justus.share",
    name: "share.send_logs",
    // The name `logs.save` answered with. The host knows the folder.
    args: {} as { name: string },
    result: {} as { shown: true },
  },
  sendFiles: {
    pluginId: "justus.share",
    name: "share.send_files",
    // The share's folder and the names `photos.copyOut` answered with. The host knows where the folder is.
    args: {} as SendFilesArgs,
    result: {} as { shown: true },
  },
  saveFiles: {
    pluginId: "justus.share",
    name: "share.save_files",
    // Adds the files to the phone's Photos, byte for byte. All of them or none: a failed save leaves nothing behind.
    // A file of a type Photos does not take goes to Downloads (Android) or is left out (iPhone): `saved` is then lower
    // than the number of names. When all are of such a type the iPhone fails, before it asks for access.
    args: {} as SendFilesArgs,
    result: {} as { saved: number },
  },
  blockScreenshots: {
    pluginId: "justus.share",
    name: "share.block_screenshots",
    // Until the next call. `isBlocked` in the answer is false on a phone that cannot block them.
    args: {} as BlockScreenshotsArgs,
    result: {} as BlockScreenshotsArgs,
  },
  statusBar: {
    pluginId: "justus.share",
    name: "share.status_bar",
    // Until the next call. Android only: the iPhone app answers `UNSUPPORTED_CAPABILITY`.
    args: {} as StatusBarArgs,
    result: {} as StatusBarArgs,
  },
} as const satisfies Record<string, EventSpec<any, any>>;

export const justusShareEvents = {
  share: {
    send(text: string): InvokeEnvelope<"share.send", { text: string }, { shown: true }> {
      return invokeEvent(shareSpecs.send, { text });
    },
    sendLogs(name: string): InvokeEnvelope<"share.send_logs", { name: string }, { shown: true }> {
      return invokeEvent(shareSpecs.sendLogs, { name });
    },
    sendFiles(
      files: SendFilesArgs,
    ): InvokeEnvelope<"share.send_files", SendFilesArgs, { shown: true }> {
      return invokeEvent(shareSpecs.sendFiles, files);
    },
    saveFiles(
      files: SendFilesArgs,
    ): InvokeEnvelope<"share.save_files", SendFilesArgs, { saved: number }> {
      return invokeEvent(shareSpecs.saveFiles, files, null, SAVE_FILES_TIMEOUT_MS);
    },
    /** Screenshots and recordings show no photo while blocked. */
    blockScreenshots(
      args: BlockScreenshotsArgs,
    ): InvokeEnvelope<"share.block_screenshots", BlockScreenshotsArgs, BlockScreenshotsArgs> {
      return invokeEvent(shareSpecs.blockScreenshots, args);
    },
    /** The clock and battery get the colour that can be read on the page, and the app's own screens the chosen theme. */
    statusBar(
      args: StatusBarArgs,
    ): InvokeEnvelope<"share.status_bar", StatusBarArgs, StatusBarArgs> {
      return invokeEvent(shareSpecs.statusBar, args);
    },
  },
};

/** Local file listing: fast. */
const SHARED_IN_TIMEOUT_MS = 5_000;

/** `justus.sharedIn` — photos other apps shared to Justus, waiting in the inbox. Local, never replicated. */
export const sharedInSpecs = {
  list: {
    pluginId: "justus.sharedIn",
    name: "sharedIn.list",
    args: {} as Record<string, never>,
    result: {} as { batches: SharedBatch[] },
  },
  remove: {
    pluginId: "justus.sharedIn",
    name: "sharedIn.remove",
    args: {} as { ids: string[] },
    result: {} as { removed: number },
  },
} as const satisfies Record<string, EventSpec<any, any>>;

export const sharedInEvents = {
  list() {
    return invokeEvent(sharedInSpecs.list, {}, null, SHARED_IN_TIMEOUT_MS);
  },
  /** Removes batches from the inbox once their photos are in an album. Unknown ids are skipped. */
  remove(ids: string[]) {
    return invokeEvent(sharedInSpecs.remove, { ids }, null, SHARED_IN_TIMEOUT_MS);
  },
};
