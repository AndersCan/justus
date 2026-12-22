/// <reference lib="dom.asynciterable" />
import { ROOT_FOLDER, sessionLockName } from "./session-folder";

export interface LeftoverOptions {
  getRoot(): Promise<FileSystemDirectoryHandle>;
  locks: Pick<LockManager, "request">;
}

/**
 * Removes what a closed or crashed session left behind. Call it when the app starts: it does not
 * download the encoder.
 */
export async function removeVideoLeftovers({ getRoot, locks }: LeftoverOptions): Promise<void> {
  // Storage is closed in some private windows; then there is nothing to remove either.
  const root = await getRoot().catch(() => undefined);
  const folder = await root?.getDirectoryHandle(ROOT_FOLDER).catch(() => undefined);
  if (!folder) {
    return;
  }
  const sessions: string[] = [];
  for await (const name of folder.keys()) {
    sessions.push(name);
  }
  for (const session of sessions) {
    await locks.request(sessionLockName(session), { ifAvailable: true }, async (lock) => {
      if (lock) {
        // One folder that cannot go yet must not keep the others; the next start tries again.
        await folder.removeEntry(session, { recursive: true }).catch(() => undefined);
      }
    });
  }
}
