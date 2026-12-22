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
  const root = await getRoot();
  const folder = await root.getDirectoryHandle(ROOT_FOLDER).catch(() => undefined);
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
        await folder.removeEntry(session, { recursive: true });
      }
    });
  }
}
