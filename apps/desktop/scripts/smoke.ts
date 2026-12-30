#!/usr/bin/env node
/**
 * Smoke test for the built desktop app (macOS .app or Linux tarball dir) (`npm run build` in apps/desktop first).
 *
 * Launches TWO host instances at the same moment with separate storage dirs
 * and asserts, for each:
 *   - the backend hands off over its pipe and serves the web app, on its own
 *     port (one on the fixed port 29417, the other on a fallback, although both
 *     may have seen that port as free),
 *   - the real webview connects and redeems the one-time bootstrap nonce
 *     (replaying it then answers 409, ADR 0003),
 *   - the backend is told that a computer has no mobile data, so it downloads
 *     with no album open,
 *   - the storage dir is user-only and holds no `handoff.json` (the session
 *     token never touches disk).
 * Then:
 *   - a second launch on a storage dir already in use is a no-op (exit 0,
 *     no second backend),
 *   - a host whose backend dies keeps its window (error page) instead of
 *     vanishing,
 *   - SIGKILLing a host takes its backend down too (stdin-EOF parent-death
 *     detection),
 *   - a restart on the same storage lands on the same origin,
 *   - `justus start` runs without a window and answers the other commands, makes
 *     way for a window, goes on when that is closed, and takes its backend down,
 *   - it answers too when its folder cannot hold a socket, and leaves a folder with
 *     other things in it as it is.
 *
 * The hosts copy the handoff they receive to a file through the
 * `JUSTUS_TEST_HANDOFF_COPY` test hook; nothing else exposes the nonce.
 *
 * Usage (from apps/desktop): node scripts/smoke.ts
 */
import { type ChildProcess, execFileSync, spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dist = path.join(appDir, "dist");
const layout =
  process.platform === "darwin"
    ? { dir: "Justus.app/Contents", host: "MacOS", res: "Resources" }
    : {
        dir: `justus-linux-${process.arch}`,
        host: "bin",
        res: "resources",
      };
const host = path.join(dist, layout.dir, layout.host, "justus");
const bare = path.join(dist, layout.dir, layout.res, "bare");

interface Exit {
  code: ChildProcess["exitCode"];
  signal: ChildProcess["signalCode"];
}

interface UntilOptions<T> {
  check: () => T;
  timeoutMs?: number;
}

interface LinesOptions {
  args: string[];
  run?: (cmd: string, options: UnsafeExecFileSyncOptions) => string;
}

/** Settled outcome of one check: `ok` with its value, or a throw / rejection. */
type Settled<T> = { ok: true; value: T } | { ok: false };

interface LaunchOptions {
  storage?: string;
  /** A command. Default: open the window. */
  words?: string[];
  /** Read the host's stdout (`child.stdout`) instead of passing it on. */
  piped?: boolean;
}

/** A launched host and its backend, as tracked by the test. */
interface Instance {
  name: string;
  storage: string;
  handoffCopy: string;
  child: ChildProcess;
  exited: Promise<Exit>;
  backend: number;
}

/** How long the page gets to log in once the webview has connected. */
const redeemGraceMs = 5_000;

/** Runs `work` and settles it into a value, so a throw or rejection is data, not control flow. */
function settle<T>(work: () => T | Promise<T>): Promise<Settled<T>> {
  return new Promise<T>((resolve) => resolve(work())).then(
    (value): Settled<T> => ({ ok: true, value }),
    (): Settled<T> => ({ ok: false }),
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
function fail(msg: string): never {
  throw new Error(msg);
}

/** Polls `options.check` until it returns a truthy value. `check` signals "not ready yet" by
 * returning falsy or throwing; use `fail` outside of it for hard failures. */
async function until<T>(label: string, options: UntilOptions<T>): Promise<T> {
  const deadline = Date.now() + (options.timeoutMs ?? 30_000);
  for (;;) {
    const probe = await settle(options.check);
    if (probe.ok && probe.value) return probe.value;
    if (Date.now() > deadline) fail(`timed out waiting for ${label}`);
    await sleep(200);
  }
}

interface UnsafeExecFileSyncOptions {
  args: string[];
}

function unsafeExecFileSync(cmd: string, options: UnsafeExecFileSyncOptions): string {
  return execFileSync(cmd, options.args, { encoding: "utf8" });
}

function lines(cmd: string, options: LinesOptions): string[] {
  const run = options.run ?? unsafeExecFileSync;
  try {
    return run(cmd, { args: options.args }).split("\n").filter(Boolean);
  } catch {
    return []; // pgrep / lsof exit 1 on no match
  }
}

function alive(pid: number | undefined): boolean {
  if (pid === undefined) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function backendsOf(hostPid: number | undefined): number[] {
  return lines("pgrep", { args: ["-P", String(hostPid), "-f", bare] }).map(Number);
}

/** Pids holding an established TCP connection to `port` (both ends). */
function connectedPids(port: number): number[] {
  const out = lines("lsof", { args: ["-nP", `-iTCP:${port}`, "-sTCP:ESTABLISHED", "-Fp"] });
  const owned = out.filter((l) => l.startsWith("p"));
  return owned.map((l) => Number(l.slice(1)));
}

interface Status {
  running: boolean;
  window?: boolean;
}

/** What `justus status --json` says. It ends with 1 when Justus does not run. */
function status(options: UnsafeExecFileSyncOptions): Status {
  const { stdout } = spawnSync(host, [...options.args, "status", "--json"], {
    encoding: "utf8",
    timeout: 10_000,
  });
  const said: Status = JSON.parse(stdout);
  return said;
}

const instances: Instance[] = [];
const tmp = mkdtempSync(path.join(tmpdir(), "justus-desktop-smoke-"));

function launch(name: string, options: LaunchOptions = {}) {
  const storage = options.storage ?? path.join(tmp, name);
  const handoffCopy = path.join(tmp, `${name}.handoff.json`);
  const child = spawn(host, ["--storage", storage, ...(options.words ?? [])], {
    stdio: options.piped ? ["ignore", "pipe", "inherit"] : "inherit",
    env: { ...process.env, JUSTUS_TEST_HANDOFF_COPY: handoffCopy },
  });
  const exited = new Promise<Exit>((resolve) =>
    child.on("exit", (code, signal) => resolve({ code, signal })),
  );
  const inst = { name, storage, handoffCopy, child, exited, backend: 0 };
  instances.push(inst);
  return inst;
}

/** The handoff line a host writes: where its page is served and the one-time login nonce. */
interface Handoff {
  origin: string;
  bootstrap: string;
}

function isHandoff(value: unknown): value is Handoff {
  return (
    typeof value === "object" &&
    value !== null &&
    "origin" in value &&
    typeof value.origin === "string" &&
    "bootstrap" in value &&
    typeof value.bootstrap === "string"
  );
}

/** Names the field that is not a string in a handoff of the wrong shape. */
function checkHandoff(value: unknown): { ok: true; value: Handoff } | { ok: false; error: string } {
  if (isHandoff(value)) return { ok: true, value };
  const originOk =
    typeof value === "object" &&
    value !== null &&
    "origin" in value &&
    typeof value.origin === "string";
  const field = originOk ? "bootstrap" : "origin";
  return { ok: false, error: `handoff has no string ${field}` };
}

async function handoff(inst: Instance) {
  const parsed: unknown = await until(`${inst.name} handoff`, {
    check: () => JSON.parse(readFileSync(inst.handoffCopy, "utf8")),
  });
  const shaped = checkHandoff(parsed);
  if (!shaped.ok) fail(shaped.error);
  const info = shaped.value;
  const pids = backendsOf(inst.child.pid);
  if (pids.length !== 1) {
    fail(`${inst.name}: expected one backend, got ${pids.length}`);
  }
  inst.backend = pids[0];
  const [args = ""] = lines("ps", { args: ["-ww", "-o", "args=", "-p", String(pids[0])] });
  if (!args.split(" ").includes("network=unmetered")) {
    fail(`${inst.name}: backend started without network=unmetered: ${args}`);
  }
  return info;
}

try {
  // Matches `preferred_port` in src/main.zig.
  const fixedOrigin = "http://127.0.0.1:29417";
  const one = launch("one");
  const two = launch("two");
  const infoOne = await handoff(one);
  const infoTwo = await handoff(two);
  // Either may win the fixed port: `a` is the one that did.
  const [a, infoA, b, infoB] =
    infoOne.origin === fixedOrigin ? [one, infoOne, two, infoTwo] : [two, infoTwo, one, infoOne];
  if (infoA.origin !== fixedOrigin) fail(`neither instance bound ${fixedOrigin}`);
  if (infoB.origin === fixedOrigin) fail(`b bound the taken port ${infoB.origin}`);
  if (infoA.origin === infoB.origin) fail(`both instances bound ${infoA.origin}`);
  console.log(`ok: ${a.name} on ${fixedOrigin}, ${b.name} fell back to ${infoB.origin}`);

  const pairs: [Instance, Handoff][] = [
    [a, infoA],
    [b, infoB],
  ];
  for (const [inst, info] of pairs) {
    const mode = statSync(inst.storage).mode & 0o777;
    if (mode & 0o077) fail(`${inst.name}: storage is mode ${mode.toString(8)}`);
    if (existsSync(path.join(inst.storage, "handoff.json"))) {
      fail(`${inst.name}: handoff.json written to disk`);
    }

    // Probing /login with the nonce would spend it if the page had not yet,
    // so first wait, without touching the server, for the webview's network
    // process to connect; then give the page a grace period and probe once.
    // A 409 can then only mean the page redeemed it; a 200 means it did not.
    const port = Number(new URL(info.origin).port);
    await until(`${inst.name} webview to connect`, {
      check: () => connectedPids(port).some((pid) => pid !== inst.backend && pid !== process.pid),
    });
    await sleep(redeemGraceMs);
    const response = await fetch(`${info.origin}/login`, {
      method: "POST",
      body: info.bootstrap,
    });
    if (response.status !== 409) {
      fail(
        `${inst.name}: replaying the nonce answered ${response.status}, not 409; the page did not redeem it within ${redeemGraceMs}ms`,
      );
    }

    const page = await fetch(`${info.origin}/`);
    if (!page.ok) fail(`${inst.name}: GET / -> ${page.status}`);
    console.log(`ok: ${inst.name} serving ${info.origin}, nonce redeemed by page`);
  }

  const dup = launch("again", { storage: a.storage });
  const dupExit = await Promise.race([dup.exited, sleep(10_000)]);
  if (!dupExit) fail("second launch on a busy storage dir did not exit");
  if (dupExit.code !== 0) fail(`second launch exited ${dupExit.code}, not 0`);
  if (backendsOf(a.child.pid).length !== 1) fail("a lost its backend");
  console.log("ok: second launch on the same storage is a no-op");

  process.kill(b.backend, "SIGKILL");
  await sleep(2_000);
  if (!alive(b.child.pid)) fail("b: host exited when its backend died");
  console.log("ok: host survives its backend dying (error page)");

  for (const inst of instances) inst.child.kill("SIGKILL");
  await until("backends to exit after host SIGKILL", {
    check: () => instances.every((inst) => !inst.backend || !alive(inst.backend)),
    timeoutMs: 10_000,
  });
  console.log("ok: no orphan backends after host SIGKILL");

  const restart = launch("restart", { storage: a.storage });
  const restarted = await handoff(restart);
  if (restarted.origin !== infoA.origin)
    fail(`restart bound ${restarted.origin}, not ${infoA.origin}`);
  console.log(`ok: a restart keeps ${infoA.origin}`);

  const folder = path.join(tmp, "no-window");
  const asked = { args: ["--storage", folder] };
  if (status(asked).running) fail("status says Justus runs before it was started");
  const start = launch("start", { storage: folder, words: ["start"] });
  await until("Justus to run without a window", { check: () => status(asked).window === false });
  start.backend = backendsOf(start.child.pid)[0] ?? 0;
  console.log("ok: runs without a window, and says so");

  const listed = spawnSync(host, ["--storage", folder, "albums", "--json"], {
    encoding: "utf8",
    timeout: 10_000,
  });
  const listedText = listed.stdout.trim();
  if (listed.status !== 0) fail(`albums --json exited ${listed.status}, not 0`);
  if (listedText !== "[]") fail(`albums --json said ${listedText}, not []`);
  console.log("ok: albums --json on a new folder is []");

  // `pair` shows a code and waits for a phone; SIGINT stops it, as Ctrl-C would.
  const pair = launch("pair", { storage: folder, words: ["pair", "--json"], piped: true });
  let printed = "";
  pair.child.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
    printed += chunk;
  });
  const first = await until("pair to print its link", {
    check: () => (printed.includes("\n") ? printed.split("\n")[0] : ""),
    timeoutMs: 10_000,
  });
  const said: { link?: unknown } = JSON.parse(first);
  if (typeof said.link !== "string" || !said.link.includes("#c=")) {
    fail(`pair said ${first}, not a link with #c=`);
  }
  pair.child.kill("SIGINT");
  const stopped = await Promise.race([pair.exited, sleep(10_000)]);
  if (!stopped) fail("pair did not exit after SIGINT");
  console.log("ok: pair prints a link with #c=, and exits on SIGINT");

  const opened = launch("opened", { storage: folder });
  await handoff(opened);
  await until("the window to be told of", { check: () => status(asked).window === true });
  if (!alive(start.child.pid)) fail("start ended when a window opened");
  opened.child.kill("SIGKILL");
  await until("Justus to go on without the window", {
    check: () => status(asked).window === false,
  });
  start.backend = backendsOf(start.child.pid)[0] ?? 0;
  console.log("ok: makes way for a window, and goes on when that is closed");

  start.child.kill("SIGINT");
  await until("the backend to end after start", {
    check: () => start.backend > 0 && !alive(start.backend),
    timeoutMs: 10_000,
  });
  console.log("ok: no orphan backend after start");

  // A socket's path has 103 bytes at most.
  const far = path.join(tmp, "far-".repeat(30));
  const farStart = launch("far", { storage: far, words: ["start"] });
  await until("a Justus in a long path to answer", {
    check: () => status({ args: ["--storage", far] }).window === false,
  });
  if (existsSync(path.join(far, "command.sock"))) fail("the long path holds a socket after all");
  farStart.child.kill("SIGINT");
  await farStart.exited;
  console.log("ok: answers when its folder cannot hold a socket");

  const pictures = path.join(tmp, "pictures");
  mkdirSync(pictures);
  writeFileSync(path.join(pictures, "holiday.txt"), "mine");
  chmodSync(pictures, 0o775);
  for (const storage of [pictures, ""]) {
    const refused = spawnSync(host, ["--storage", storage, "start"], {
      encoding: "utf8",
      timeout: 10_000,
      cwd: pictures,
    });
    if (refused.status !== 1) fail(`start in "${storage}" exited ${refused.status}, not 1`);
  }
  const mode = statSync(pictures).mode & 0o777;
  const names = readdirSync(pictures).join();
  if (mode !== 0o775 || names !== "holiday.txt") {
    fail(`a folder in use became mode ${mode.toString(8)} with ${names}`);
  }
  console.log("ok: a folder with other things in it is refused and stays as it was");
} catch (err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`FAIL: ${message}`);
  for (const inst of instances) {
    const log = path.join(inst.storage, "backend.log");
    if (existsSync(log)) {
      console.error(`--- ${inst.name} backend.log ---\n${readFileSync(log, "utf8")}`);
    }
  }
  process.exitCode = 1;
} finally {
  for (const inst of instances) {
    inst.child.kill("SIGKILL");
    if (inst.backend && alive(inst.backend)) process.kill(inst.backend, "SIGKILL");
  }
  rmSync(tmp, { recursive: true, force: true });
}
