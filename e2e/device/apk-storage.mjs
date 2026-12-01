import { spawn } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";

function filesUnder(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(path);
    return entry.isFile() ? [path] : [];
  });
}

function copyTar({ adb, serial, app, dir }) {
  return new Promise((resolve) => {
    const from = spawn(
      adb,
      ["-s", serial, "exec-out", "tar", "-C", `/data/data/${app}`, "-cf", "-", "."],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    const to = spawn("tar", ["-xf", "-", "-C", dir], { stdio: ["pipe", "ignore", "ignore"] });
    let startError = "";
    from.on("error", (error) => (startError = String(error)));
    to.on("error", (error) => (startError = String(error)));
    // The unpacking tar can end first: drop what it did not take, so adb can still exit.
    to.stdin.on("error", () => {});
    to.on("close", () => from.stdout.resume());
    from.stdout.pipe(to.stdin);
    const ended = [from, to].map((child) => new Promise((done) => child.on("close", done)));
    Promise.all(ended).then(() => resolve(startError));
  });
}

/**
 * Copies everything Ben's app stored off the emulator (adb root) into `dir`, an empty folder. Never throws; a
 * failure comes back in `error`. Files change while they are copied, so a failing tar is an error only when the
 * app's state file or its photo store did not arrive.
 * @param {{ adb: string, serial: string, app: string, dir: string }} opts
 * @returns {Promise<{ files: number, error: string }>}
 */
export async function copyApkStorage({ adb, serial, app, dir }) {
  function notRead(files, why) {
    return { files, error: `Ben's app storage was not read: ${why}` };
  }
  const startError = await copyTar({ adb, serial, app, dir });
  if (startError) return notRead(0, startError);
  let paths;
  try {
    paths = filesUnder(dir).map((path) => relative(dir, path).split(sep));
  } catch (error) {
    return notRead(0, String(error));
  }
  if (!paths.some((parts) => parts.at(-1) === "justus.json")) {
    return notRead(paths.length, "no justus.json");
  }
  if (!paths.some((parts) => parts.slice(0, -1).includes("corestore"))) {
    return notRead(paths.length, "no file under corestore/");
  }
  return { files: paths.length, error: "" };
}

/** The byte strings to search for. A search for nothing, or next to nothing, must not pass. */
function needlesOf({ label, hex, bytes }) {
  if (hex !== undefined && !/^(?:[0-9a-f]{2})*$/i.test(hex)) {
    throw new Error(`secret ${label} is not hex`);
  }
  const raw = [hex === undefined ? undefined : Buffer.from(hex, "hex"), bytes].filter(
    (value) => value !== undefined,
  );
  if (raw.length === 0 || raw.some((value) => value.length < 16)) {
    throw new Error(`secret ${label} is too short to look for`);
  }
  return hex === undefined ? raw : [...raw, Buffer.from(hex.toLowerCase())];
}

/**
 * Where each secret shows up in the files under `dir`: "<label>: <path under dir>". A `hex` secret is looked for
 * as lower-case text and as raw bytes. Throws on a secret under 16 bytes or on `hex` that is not hex.
 * @param {string} dir
 * @param {Array<{ label: string, hex?: string, bytes?: Buffer }>} secrets
 * @returns {string[]}
 */
export function secretsIn(dir, secrets) {
  const wanted = secrets.map((secret) => ({ label: secret.label, needles: needlesOf(secret) }));
  return filesUnder(dir).flatMap((path) => {
    const content = readFileSync(path);
    return wanted
      .filter(({ needles }) => needles.some((needle) => content.includes(needle)))
      .map(({ label }) => `${label}: ${relative(dir, path)}`);
  });
}
