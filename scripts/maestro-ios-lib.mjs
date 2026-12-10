/**
 * Pure helpers for scripts/maestro-ios.mjs: the flow, the Simulator and the invite-page file.
 * Callers pass in the data and the file check.
 */
import path from "node:path";

/**
 * @typedef {object} FlowOptions
 * @property {boolean} ipad
 * @property {boolean} invite
 */

/**
 * @param {FlowOptions} options
 * @returns {string}
 */
export function flowFor(options) {
  if (options.ipad) return ".maestro/ios/ipad-share.yaml";
  if (options.invite) return ".maestro/ios/invite-page.yaml";
  return ".maestro/flows/first-run.yaml";
}

/**
 * @typedef {object} SimulatorOptions
 * @property {boolean} ipad
 */

/**
 * Picks from `simctl list devices available -j` output: the newest iOS runtime's first iPhone
 * (or iPad), a booted one first. iPhone SE models are skipped: they have Touch ID, not Face ID.
 * @param {{ devices: Record<string, Array<{ name: string, state: string, udid: string }>> }} list
 * @param {SimulatorOptions} options
 * @returns {{ name: string, state: string, udid: string, runtime: string } | undefined}
 */
export function chooseSimulator(list, options) {
  const runtimes = Object.keys(list.devices).filter((name) => name.includes("SimRuntime.iOS-"));
  runtimes.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  for (const runtime of runtimes) {
    const matches = list.devices[runtime].filter((device) =>
      options.ipad
        ? device.name.startsWith("iPad")
        : device.name.startsWith("iPhone") && !device.name.includes("SE"),
    );
    const booted = matches.find((device) => device.state === "Booted");
    const chosen = booted ?? matches[0];
    if (chosen) return { ...chosen, runtime };
  }
  return undefined;
}

const invitePrefix = "/justus/";

/**
 * @typedef {object} PageOptions
 * @property {string} pathname
 * @property {(file: string) => boolean} isFile
 */

/**
 * The file under publicDir that a /justus/ path names (a directory means index.html), or
 * undefined. Paths that leave publicDir are refused.
 * @param {string} publicDir
 * @param {PageOptions} options
 * @returns {string | undefined}
 */
export function pageFile(publicDir, options) {
  const { pathname, isFile } = options;
  if (!pathname.startsWith(invitePrefix)) return undefined;
  const relative = pathname.slice(invitePrefix.length);
  if (relative === "") return undefined;
  const file = path.join(publicDir, relative.endsWith("/") ? `${relative}index.html` : relative);
  const inside = file.startsWith(`${publicDir}${path.sep}`);
  return inside && isFile(file) ? file : undefined;
}
