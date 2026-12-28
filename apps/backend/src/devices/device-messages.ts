/**
 * Tells phones and computers whose computers are whose: every device shows what it knows about a person to
 * those who share an album or a friendship with them, and passes on what is newer. Rules in known-devices.ts;
 * photo-store keeps the connections and albums. Decision in docs/adr/0009-a-person-has-devices.md.
 */
import type { KeptJsonFile } from "../kept-json-file";
import type { DeviceBundle, FriendMessage } from "../membership/records";
import { type P2pLog, short } from "../p2p-log";
import type { DriveStore } from "../ports/drive-store";
import {
  bundleOf,
  hearDevices,
  type KnownDevices,
  settledList,
  type Whose,
  whoseDevice,
} from "./known-devices";
import { type DeviceListText, writeDeviceList } from "./device-texts";

/** A burst of changes ends in one round of telling. */
export const TELL_SETTLE_MS = 300;
/** Bundles about people this device does not know yet: it can learn who they are a moment later. */
const MAX_EARLY = 50;

export type DevicesMessage = Extract<FriendMessage, { kind: "devices" }>;

interface Connected {
  conn: number;
  identity: string;
}

export interface DeviceMessagePorts {
  ownIdentity(): string;
  verify: DriveStore["verifyIdentity"];
  sign: DriveStore["signAsIdentity"];
  /** Every open connection of a peer this version talks with, and who they say they are. */
  connections(): Connected[];
  /** Who the other end of the connection proved to be. */
  provenIdentity(conn: number): Promise<string | undefined>;
  send(conn: number, message: DevicesMessage): boolean;
  kept: KeptJsonFile<KnownDevices>;
  /** Whether this device has anything to do with the person: an album, a friendship, or it is theirs. */
  isKnown(person: string): boolean;
  /** Whether the device at the other end may hear about the person. */
  mayHearAbout(identity: string, options: { person: string }): boolean;
  /** Somebody's computers changed. */
  changed(person: string): void;
  log: P2pLog;
}

interface HearOptions {
  /** Who passed it on. */
  sender: string;
}

export interface DeviceMessages {
  known(): KnownDevices;
  whose(identity: string): Whose;
  /** Takes in what this device signed itself, and tells the others. */
  put(bundle: DeviceBundle): void;
  hear(message: DevicesMessage, options: HearOptions): void;
  /** Somebody connected, or who shares what with whom may have changed. Never throws. */
  mayTellMore(): void;
  close(): void;
}

function versionOf(bundle: DeviceBundle): string {
  const signatures = [...bundle.lists, ...bundle.words].map(({ signature }) => signature);
  return signatures.join();
}

export function createDeviceMessages(ports: DeviceMessagePorts): DeviceMessages {
  /** By connection and person, what was sent last. */
  const told = new Map<number, Map<string, string>>();
  const early = new Map<string, DeviceBundle>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let isClosed = false;

  function hearEarly(): void {
    for (const [person, bundle] of early) {
      if (!ports.isKnown(person)) continue;
      early.delete(person);
      take(bundle);
    }
  }

  async function tell(peer: Connected): Promise<void> {
    const { conn, identity } = peer;
    const known = ports.kept.load();
    const people = Object.keys(known).filter((person) => ports.mayHearAbout(identity, { person }));
    if (people.length === 0 || (await ports.provenIdentity(conn)) !== identity) return;
    for (const person of people) {
      if (isClosed) return;
      const bundle = bundleOf(ports.kept.load(), { person });
      if (bundle === undefined) continue;
      const before = told.get(conn) ?? new Map<string, string>();
      const version = versionOf(bundle);
      if (before.get(person) === version) continue;
      if (ports.send(conn, { kind: "devices", ...bundle })) {
        told.set(conn, before.set(person, version));
      }
    }
  }

  function tellAll(): void {
    timer = undefined;
    hearEarly();
    const connected = ports.connections();
    const open = new Set(connected.map(({ conn }) => conn));
    for (const conn of told.keys()) if (!open.has(conn)) told.delete(conn);
    for (const peer of connected) {
      if (peer.identity === ports.ownIdentity()) continue;
      void tell(peer).catch((error: unknown) => {
        ports.log("error", { where: "devices.tell", err: String(error) });
      });
    }
  }

  function mayTellMore(): void {
    if (!isClosed) timer ??= setTimeout(tellAll, TELL_SETTLE_MS);
  }

  function take(bundle: DeviceBundle): void {
    const before = ports.kept.load();
    const { verify } = ports;
    const after = hearDevices(before, { bundle, verify, self: ports.ownIdentity() });
    if (after === before) return;
    ports.kept.save(after);
    ports.log("devices.changed", { person: short(bundle.person) });
    ports.changed(bundle.person);
    settle();
    mayTellMore();
  }

  async function signSettled(text: DeviceListText): Promise<void> {
    const [error, list] = await writeDeviceList(ports.sign, text);
    if (error) return ports.log("error", { where: "devices.settle", err: String(error) });
    if (!isClosed) take({ person: text.person, lists: [list], words: [] });
  }

  /** This phone signed two lists under one counter, as it was put back from an old copy: a newer one ends that. */
  function settle(): void {
    const text = settledList(ports.kept.load(), { person: ports.ownIdentity() });
    if (text) void signSettled(text);
  }

  return {
    known: () => ports.kept.load(),
    whose: (identity) => whoseDevice(ports.kept.load(), { identity }),
    put: take,
    hear(message, options) {
      const { person, lists, words } = message;
      const bundle = { person, lists, words };
      if (ports.isKnown(person)) return take(bundle);
      ports.log("devices.early", { person: short(person), sender: short(options.sender) });
      early.delete(person);
      if (early.size >= MAX_EARLY) early.delete([...early.keys()][0] ?? "");
      early.set(person, bundle);
    },
    mayTellMore,
    close() {
      isClosed = true;
      clearTimeout(timer);
    },
  };
}
