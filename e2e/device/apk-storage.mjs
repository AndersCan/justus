import { join, relative, sep } from "node:path";
import { readdirSync, readFileSync } from "node:fs";
import { execFile } from "node:child_process";

function filesUnder(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)));
}

/**
 * Copies Ben's app storage off the emulator (adb root) into the empty folder `dir`. Never throws: files change
 * while copied, so `error` is set only when the state file or photo store is missing.
 * @param {{ adb: string, serial: string, app: string, dir: string }} opts
 * @returns {Promise<{ files: number, error: string }>}
 */
export async function copyApkStorage({ adb, serial, app, dir }) {
  // exec-out sends the device's stderr down the same stream as the archive: one tar warning loses every later file.
  const tar = `tar -C /data/data/${app} -cf - . 2>/dev/null`;
  const script = `"$0" -s "$1" exec-out "$2" | tar -xf - -C "$3"`;
  await new Promise((done) => execFile("sh", ["-c", script, adb, serial, tar, dir], done));
  let paths;
  try {
    paths = filesUnder(dir).map((path) => path.split(sep));
  } catch (error) {
    return { files: 0, error: `Ben's app storage was not read: ${String(error)}` };
  }
  const missing = !paths.some((parts) => parts.at(-1) === "justus.json")
    ? "no justus.json"
    : !paths.some((parts) => parts.slice(0, -1).includes("corestore")) &&
      "no file under corestore/";
  return {
    files: paths.length,
    error: missing ? `Ben's app storage was not read: ${missing}` : "",
  };
}

/** The byte strings to search for. A search for nothing, or next to nothing, must not pass. */
function needlesOf({ label, hex, bytes }) {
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
 * as lower-case text and as raw bytes. Throws on a secret under 16 bytes.
 * @param {string} dir
 * @param {Array<{ label: string, hex?: string, bytes?: Buffer }>} secrets
 * @returns {string[]}
 */
export function secretsIn(dir, secrets) {
  const wanted = secrets.map((secret) => ({ label: secret.label, needles: needlesOf(secret) }));
  return filesUnder(dir).flatMap((path) => {
    const content = readFileSync(join(dir, path));
    return wanted
      .filter(({ needles }) => needles.some((needle) => content.includes(needle)))
      .map(({ label }) => `${label}: ${path}`);
  });
}
