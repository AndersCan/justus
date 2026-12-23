import { spawn } from "node:child_process";
import { once } from "node:events";
import { expect, test } from "vite-plus/test";
import { endApp } from "./end-app.ts";

/** An app with a helper that would run for a minute, as the web view's helpers outlive the app. */
const APP = `
const { spawn } = require("node:child_process");
const helper = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60_000)"]);
helper.on("spawn", () => console.log(String(helper.pid)));
`;

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test("a helper of the app has ended too once the app is said to have ended", async () => {
  const app = spawn(process.execPath, ["-e", APP], { detached: true });
  const [said] = await once(app.stdout, "data");
  const helper = Number(String(said));
  expect(isAlive(helper)).toBe(true);
  await endApp(app);
  expect(isAlive(helper)).toBe(false);
});
