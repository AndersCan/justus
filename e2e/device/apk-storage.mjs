import { join, relative, sep } from "node:path";
import { readdirSync, readFileSync } from "node:fs";
import { pipeline } from "node:stream";
import { spawn } from "node:child_process";

function filesUnder(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(path);
    return entry.isFile() ? [path] : [];
  });
}

function copyTar({ adb, serial, app, dir }) {
  return new Promise((resolve) => {
    const adbTar = spawn(
      adb,
      ["-s", serial, "exec-out", "tar", "-C", `/data/data/${app}`, "-cf", "-", "."],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    const unpack = spawn("tar", ["-xf", "-", "-C", dir], { stdio: ["pipe", "ignore", "ignore"] });
    let startError = "";
    adbTar.on("error", (error) => (startError = String(error)));
    unpack.on("error", (error) => (startError = String(error)));
    // Not .pipe(): if unpacking ends first, this closes adb's output too, so adb can still exit.
    pipeline(adbTar.stdout, unpack.stdin, () => {});
    const ended = [adbTar, unpack].map((child) => new Promise((done) => child.on("close", done)));
    void Promise.all(ended).then(() => resolve(startError));
  });
}

/**
 * Copies Ben's app storage off the emulator (adb root) into the empty folder `dir`. Never throws: files change
 * while copied, so `error` is set only when the state file or photo store is missing.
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
    (needle) => needle !== undefined,
  );
  if (raw.length === 0 || raw.some((needle) => needle.length < 16)) {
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
