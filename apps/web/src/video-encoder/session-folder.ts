/** Every session keeps its files in its own folder, so two open tabs do not touch each other's. */
export const ROOT_FOLDER = "video-work";

/** Held for as long as the session lives. The browser frees it when the tab closes or crashes. */
export function sessionLockName(sessionId: string): string {
  return `${ROOT_FOLDER}-${sessionId}`;
}
