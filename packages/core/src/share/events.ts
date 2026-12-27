import { invokeEvent, type EventSpec, type InvokeEnvelope } from "@ekrooh/bare/core";
import type { SharedBatch } from "./inbox";

/** Folder under the worklet cacheDir with one folder of files per share. */
export const SHARED_OUT_DIR = "shared-out";

export type SendFilesArgs = { batch: string; names: string[] };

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
