/**
 * Setup of every test file here: the console lines of a test show only when it fails. Vitest's own
 * `silent: "passed-only"` still sends each line to the runner, and a line on its way when a file ends
 * fails the whole run (`Closing rpc while "onUserConsoleLog" was pending`).
 */
import { afterEach, beforeEach } from "vite-plus/test";
import { keepConsole } from "./kept-console.ts";

const kept = keepConsole(console);

beforeEach(() => kept.forget());

// Registered before the hooks of the file, so it runs after them.
afterEach(({ task }) => {
  if (task.result?.state === "fail") kept.print();
});
