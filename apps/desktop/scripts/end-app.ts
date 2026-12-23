import type { ChildProcess } from "node:child_process";

const LIMIT_MS = 10_000;

/** Whether a process of this group is left. */
function isGroupRunning(group: number): boolean {
  try {
    process.kill(-group, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Ends an app started with `detached: true` and all its helpers, and waits until they are gone. The
 * web view's helpers outlive the app for a moment, and one file they write then makes `rmSync` fail:
 * it looks into a folder once and only tries the folder itself again.
 */
export async function endApp(app: ChildProcess): Promise<void> {
  const { pid } = app;
  if (pid === undefined) return;
  const deadline = Date.now() + LIMIT_MS;
  while (isGroupRunning(pid)) {
    if (Date.now() > deadline) throw new Error(`the app's processes did not end: group ${pid}`);
    process.kill(-pid, "SIGKILL");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
