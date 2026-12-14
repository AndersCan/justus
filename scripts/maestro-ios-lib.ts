/**
 * Pure helpers for scripts/maestro-ios.ts: the flow, the Simulator and the invite-page file.
 * Callers pass in the data and the file check.
 */
import type { Server } from "node:http";
import path from "node:path";

interface FlowOptions {
  ipad: boolean;
  invite: boolean;
}

export function flowFor(options: FlowOptions): string {
  if (options.ipad) return ".maestro/ios/ipad-share.yaml";
  if (options.invite) return ".maestro/ios/invite-page.yaml";
  return ".maestro/flows/first-run.yaml";
}

interface SimulatorOptions {
  ipad: boolean;
}

export interface SimulatorDevice {
  name: string;
  state: string;
  udid: string;
}

interface SimulatorList<Device extends SimulatorDevice> {
  devices: Record<string, Device[]>;
}

/**
 * Picks from `simctl list devices available -j` output: the newest iOS runtime's first iPhone
 * (or iPad), a booted one first. iPhone SE models are skipped: they have Touch ID, not Face ID.
 * @param list
 * @param options
 * @returns
 */
export function chooseSimulator<Device extends SimulatorDevice>(
  list: SimulatorList<Device>,
  options: SimulatorOptions,
): (Device & { runtime: string }) | undefined {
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

interface PageOptions {
  pathname: string;
  isFile: (file: string) => boolean;
}

/**
 * The file under publicDir that a /justus/ path names (a directory means index.html), or
 * undefined. Paths that leave publicDir are refused.
 * @param publicDir
 * @param options
 * @returns
 */
export function pageFile(publicDir: string, options: PageOptions): string | undefined {
  const { pathname, isFile } = options;
  if (!pathname.startsWith(invitePrefix)) return undefined;
  const relative = pathname.slice(invitePrefix.length);
  if (relative === "") return undefined;
  const file = path.join(publicDir, relative.endsWith("/") ? `${relative}index.html` : relative);
  const inside = file.startsWith(`${publicDir}${path.sep}`);
  return inside && isFile(file) ? file : undefined;
}

interface ListeningServer {
  address(): ReturnType<Server["address"]>;
}

/**
 * The TCP port a server listens on, or undefined when it has none (a pipe path, or not listening).
 * @param server
 * @returns
 */
export function listeningPort(server: ListeningServer): number | undefined {
  const address = server.address();
  if (typeof address === "object" && address !== null) return address.port;
  return undefined;
}
