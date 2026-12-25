import { ErrorCode, type WireMessage } from "@ekrooh/bare/core";

const LAST_RELOAD_KEY = "justus.reloadedAfterFailedStart";
/** A page that fails its start again this soon waits this long for its next reload, so it cannot reload in a loop. */
export const RELOAD_PAUSE_MS = 60_000;

interface ReloadOptions {
  storage: Pick<Storage, "getItem" | "setItem">;
  now: () => number;
  reload: () => void;
}

/** Whether the backend sent this answer; undefined for a message that answers no request. */
function cameFromBackend(message: WireMessage): boolean | undefined {
  const { header } = message;
  if (header.type !== "INVOKE_RESPONSE") return undefined;
  return header.error?.code !== ErrorCode.TRANSPORT_ERROR;
}

/**
 * Friends, blocks, settings and seen marks are read once, at start. When the page started without a
 * connection those reads failed, so the first answer that does come loads the page again; one that comes
 * too soon after the last reload is passed over for a later one. Returns the listener for the transport.
 * A connection lost after a good start is not its business.
 */
export function reloadAfterFailedStart(options: ReloadOptions): (message: WireMessage) => void {
  const { storage, now, reload } = options;
  let startFailed = false;
  let isSettled = false;
  return (message) => {
    if (isSettled) return;
    const fromBackend = cameFromBackend(message);
    if (fromBackend === undefined) return;
    if (!fromBackend) {
      startFailed = true;
      return;
    }
    if (!startFailed) {
      isSettled = true;
      return;
    }
    const reloadedAt = Number(storage.getItem(LAST_RELOAD_KEY) ?? 0);
    if (now() - reloadedAt < RELOAD_PAUSE_MS) return;
    isSettled = true;
    storage.setItem(LAST_RELOAD_KEY, String(now()));
    reload();
  };
}
