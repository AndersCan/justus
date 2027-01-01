/** The real worklet under Bare, asked over its real socket as `justus` asks it. */
import { build } from "esbuild";
import { type ChildProcess, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test, vi } from "vite-plus/test";
import { workletBuildOptions } from "../scripts/build.ts";
import { checkCode } from "../src/membership/check-code.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const bare: string = createRequire(import.meta.url)("bare-runtime")();
/** Inside the package, so that Bare finds the modules left out of the bundle. */
const worklet = join(root, "dist/command-line.gen.js");
const WAIT = { timeout: 30_000, interval: 100 };

let folder: string;
let child: ChildProcess;

function socketPath(): string {
  return join(folder, "storage", "command.sock");
}

/** Asks as the command does. `out` grows while the answer comes. */
function ask(...args: string[]) {
  const socket = connect(socketPath());
  let text = "";
  socket.on("data", (chunk) => (text += chunk));
  socket.on("error", () => {});
  socket.write(`${JSON.stringify({ args, isTerminal: false, program: "justus" })}\n`);
  function answers(): { out?: string; code?: number }[] {
    const lines = text.split("\n").slice(0, -1);
    return lines.map((line) => JSON.parse(line));
  }
  return {
    leave: () => socket.destroy(),
    out: () => answers().flatMap(({ out }) => out ?? []),
    code: () => answers().find((answer) => answer.code !== undefined)?.code,
  };
}

beforeAll(async () => {
  const options = workletBuildOptions(undefined, { outfile: worklet });
  await build({ ...options, absWorkingDir: root, logLevel: "warning" });
  folder = mkdtempSync(join(tmpdir(), "justus-cmd-"));
  // The desktop app makes it before it starts the worklet.
  mkdirSync(join(folder, "storage"));
  const args = [
    worklet,
    "auth=on",
    "port=0",
    "window=off",
    // Nobody listens there: the test stays off the public network.
    "bootstrap=127.0.0.1:1",
    `storage=${join(folder, "storage")}`,
    `cache=${join(folder, "cache")}`,
    "handoff=3",
  ];
  child = spawn(bare, args, { stdio: ["pipe", "pipe", "pipe", "pipe"] });
  // Read, or the worklet waits for room to print.
  child.stdout?.resume();
  child.stderr?.resume();
  await vi.waitFor(() => statSync(socketPath()), WAIT);
}, 60_000);

afterAll(() => {
  child?.kill("SIGKILL");
  rmSync(folder, { recursive: true, force: true });
  rmSync(worklet, { force: true });
});

test("only its user can open the socket", () => {
  const { mode } = statSync(socketPath());
  expect({ isSocket: statSync(socketPath()).isSocket(), others: mode & 0o077 }).toEqual({
    isSocket: true,
    others: 0,
  });
});

test("albums answers, for a person and as JSON", { timeout: 60_000 }, async () => {
  const forPerson = ask("albums");
  const asJson = ask("albums", "--json");
  await expect.poll(() => [forPerson.code(), asJson.code()], WAIT).toEqual([0, 0]);
  expect(forPerson.out().join("\n")).toContain("album");
  expect(JSON.parse(asJson.out().join(""))).toEqual([]);
});

test("pair shows a code, and waits until it ends", { timeout: 60_000 }, async () => {
  const first = ask("pair", "--json");
  await expect.poll(() => first.out().length, WAIT).toBe(1);
  const { link, id, endsAt } = JSON.parse(first.out()[0] ?? "{}");
  expect(link).toMatch(/^https:\/\//);
  // Whoever opens the link reads the ID of the key in it, and `status` says the same one.
  const computer = new URLSearchParams(new URL(link).hash.slice(1)).get("m") ?? "";
  expect(id).toBe(checkCode(computer, { createHash } as unknown as typeof import("bare-crypto")));
  const status = ask("status", "--json");
  await expect.poll(() => status.code(), WAIT).toBe(0);
  expect(JSON.parse(status.out().join("")).id).toBe(id);
  expect(Date.parse(endsAt)).toBeGreaterThan(Date.now());
  expect(first.code()).toBeUndefined();

  // The next code takes its place, and the command that waited hears so.
  const next = ask("pair", "--json");
  await expect.poll(() => first.code(), WAIT).toBe(1);
  expect(JSON.parse(first.out()[1] ?? "{}")).toEqual({ added: false });
  expect(JSON.parse(next.out()[0] ?? "{}").link).not.toBe(link);
  expect(next.code()).toBeUndefined();
  next.leave();
});
