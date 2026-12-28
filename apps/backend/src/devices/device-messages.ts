/**
 * Tells phones and computers whose computers are whose: every device shows what it knows about a person to
 * those who share an album or a friendship with them, and passes on what is newer. Rules in known-devices.ts;
 * photo-store keeps the connections and albums. Decision in docs/adr/0009-a-person-has-devices.md.
 */
import type { KeptJsonFile } from "../kept-json-file";
import type { DeviceBundle, FriendMessage, Signed } from "../membership/records";
import { type P2pLog, short } from "../p2p-log";
import type { DriveStore } from "../ports/drive-store";
import {
  bundleOf,
  hearDevices,
  type KnownDevices,
  settledList,
  type Whose,
  whoseDevice,
  withoutPeople,
  withoutStrangers,
} from "./known-devices";
import { type DeviceListText, writeDeviceList } from "./device-texts";
import { type Connected, createNewsTeller, type News } from "./news-teller";

/** People this device does not know yet, but may a moment later: what it heard of them waits. The oldest goes first. */
const MAX_EARLY = 200;
/** Of them, those one device may tell about. */
const MAX_EARLY_PER_SENDER = 50;

export type DevicesMessage = Extract<FriendMessage, { kind: "devices" }>;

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
  /** Whether the person is a friend or whose device this is: they stay known when there are too many. */
  isClose(person: string): boolean;
  /** Whether the device at the other end may hear about the person. */
  mayHearAbout(identity: string, options: { person: string }): boolean;
  /** Phones that were named for a lost one, and refused: whom they shut out is not shut out. The same set while nothing changed. */
  refusedPhones?(): ReadonlySet<string>;
  /** Somebody's computers changed. */
  changed(person: string): void;
  /** Something was heard about somebody this device does not know yet. */
  heardEarly?(): void;
  log: P2pLog;
}

interface HearOptions {
  /** Who passed it on. */
  sender: string;
}

interface PutOptions {
  /** Without it, what a full disk did not take counts until the app ends. With it, it does not count. */
  mustSave?: boolean;
}

interface SignListOptions extends PutOptions {
  /** Words of computers that the list goes with. */
  words?: readonly Signed[];
  /** Asked again once the list is signed: false throws it away. */
  isWanted?: () => boolean;
}

export interface DeviceMessages {
  start(): void;
  /** All that was said, also by phones nobody listens to. */
  known(): KnownDevices;
  /** Without what a refused phone said. */
  trusted(): KnownDevices;
  whose(identity: string): Whose;
  /** Whose device it says it is, with their word for it, also when this device does not know that person yet. */
  personOf(identity: string): string;
  /** Takes in what this device signed itself, and tells the others. False when it is not on the disk. */
  put(bundle: DeviceBundle, options?: PutOptions): boolean;
  /**
   * Phone: signs the person's next list and takes it in. `next` sees the newest list, or answers why there
   * is none to sign. All lists go through here, one after the other: each takes the next counter.
   */
  signList<Refused extends string>(
    next: () => DeviceListText | Refused,
    options?: SignListOptions,
  ): Promise<Refused | "notSaved" | "unwanted" | undefined>;
  hear(message: DevicesMessage, options: HearOptions): void;
  /** Somebody connected, or who shares what with whom may have changed. Never throws. */
  mayTellMore(): void;
  close(): void;
}

function versionOf(bundle: DeviceBundle): string {
  const signatures = [...bundle.lists, ...bundle.words].map(({ signature }) => signature);
  return signatures.join();
}

/** What was heard about a person this device does not know yet. */
type Early = { sender: string; devices: KnownDevices };

export function createDeviceMessages(ports: DeviceMessagePorts): DeviceMessages {
  const teller = createNewsTeller<DevicesMessage>({
    ownIdentity: () => ports.ownIdentity(),
    connections: () => ports.connections(),
    provenIdentity: (conn) => ports.provenIdentity(conn),
    send: (conn, message) => ports.send(conn, message),
    newsFor: ({ identity }) => newsFor(identity),
    beforeRound: hearEarly,
    log: ports.log,
  });
  const early = new Map<string, Early>();
  /** What could not be saved, as the disk was full: it counts all the same, and is saved with the next change. */
  let unsaved: KnownDevices | undefined;
  let isClosed = false;
  let signing: Promise<unknown> = Promise.resolve();

  function known(): KnownDevices {
    return unsaved ?? ports.kept.load();
  }

  let lastTrusted:
    | { from: KnownDevices; people: ReadonlySet<string>; devices: KnownDevices }
    | undefined;

  function trusted(): KnownDevices {
    const from = known();
    const people = ports.refusedPhones?.() ?? new Set<string>();
    if (people.size === 0) return from;
    const isSame = lastTrusted?.from === from && lastTrusted.people === people;
    // One value for one state: whose device is whose is worked out once for each.
    if (lastTrusted === undefined || !isSame) {
      lastTrusted = { from, people, devices: withoutPeople(from, { people }) };
    }
    return lastTrusted.devices;
  }

  /** False when the disk was full. */
  function save(devices: KnownDevices, options: PutOptions): boolean {
    try {
      ports.kept.save(devices);
      unsaved = undefined;
      return true;
    } catch (error: unknown) {
      if (!options.mustSave) unsaved = devices;
      ports.log("error", { where: "devices.save", err: String(error) });
      return false;
    }
  }

  function hearEarly(): void {
    for (const [person, { devices }] of early) {
      if (!ports.isKnown(person)) continue;
      early.delete(person);
      const bundle = bundleOf(devices, { person });
      if (bundle) take(bundle);
    }
  }

  interface KeepEarlyOptions {
    sender: string;
  }

  /** Newest news wins here too, whoever brings it: an older bundle takes nothing away. */
  function keepEarly(bundle: DeviceBundle, options: KeepEarlyOptions): void {
    const { person } = bundle;
    const { sender } = options;
    const before = early.get(person);
    const { verify } = ports;
    const devices = hearDevices(before?.devices ?? {}, { bundle, verify, self: "" });
    if (devices[person] === undefined || devices === before?.devices) return;
    if (before === undefined) {
      const theirs = [...early].filter(([, each]) => each.sender === sender);
      if (theirs.length >= MAX_EARLY_PER_SENDER) early.delete(theirs[0]?.[0] ?? "");
      if (early.size >= MAX_EARLY) early.delete([...early.keys()][0] ?? "");
    }
    early.set(person, { sender: before?.sender ?? sender, devices });
    ports.heardEarly?.();
  }

  function personOf(identity: string): string {
    const { person, isShutOut } = whoseDevice(trusted(), { identity });
    if (person !== identity || isShutOut) return person;
    for (const { devices } of early.values()) {
      const claimed = whoseDevice(devices, { identity });
      if (claimed.person !== identity && !claimed.isShutOut) return claimed.person;
    }
    return identity;
  }

  function newsFor(identity: string): News<DevicesMessage>[] {
    const people = Object.keys(known()).filter((person) =>
      ports.mayHearAbout(identity, { person }),
    );
    return people.flatMap((person) => {
      const bundle = bundleOf(known(), { person });
      if (bundle === undefined) return [];
      const message = { kind: "devices" as const, ...bundle };
      return [{ about: person, version: versionOf(bundle), message }];
    });
  }

  /** False when it is not on the disk. */
  function take(bundle: DeviceBundle, options: PutOptions = {}): boolean {
    if (isClosed) return false;
    const before = known();
    const { verify } = ports;
    const after = hearDevices(before, { bundle, verify, self: ports.ownIdentity() });
    if (after === before) return unsaved === undefined;
    const kept = withoutStrangers(after, { isKept: ports.isKnown, isClose: ports.isClose });
    // There was no room for them: writing the file again would change nothing.
    if (kept[bundle.person] === before[bundle.person]) return unsaved === undefined;
    const isSaved = save(kept, options);
    if (!isSaved && options.mustSave) return false;
    ports.log("devices.changed", { person: short(bundle.person) });
    ports.changed(bundle.person);
    settle();
    teller.mayTellMore();
    return isSaved;
  }

  function signList<Refused extends string>(
    next: () => DeviceListText | Refused,
    options: SignListOptions = {},
  ): Promise<Refused | "notSaved" | "unwanted" | undefined> {
    const { words = [], isWanted = () => true, mustSave } = options;
    const run = signing.then(async () => {
      const text = next();
      if (typeof text === "string") return text;
      const [error, list] = await writeDeviceList(ports.sign, text);
      if (error) {
        ports.log("error", { where: "devices.sign", err: String(error) });
        return "notSaved";
      }
      if (isClosed || !isWanted()) return "unwanted";
      const isSaved = take({ person: text.person, lists: [list], words }, { mustSave });
      return isSaved ? undefined : "notSaved";
    });
    signing = run.catch(() => undefined);
    return run;
  }

  function listToSettle(): DeviceListText | undefined {
    return settledList(known(), { person: ports.ownIdentity() });
  }

  /** This phone was put back from an old copy, and its lists do not agree: a newer one ends that. */
  function settle(): void {
    if (listToSettle() === undefined) return;
    void signList(() => listToSettle() ?? "settled").catch((error: unknown) => {
      ports.log("error", { where: "devices.settle", err: String(error) });
    });
  }

  return {
    start() {
      settle();
      teller.mayTellMore();
    },
    known,
    trusted,
    whose: (identity) => whoseDevice(trusted(), { identity }),
    personOf,
    put: take,
    signList,
    hear(message, options) {
      const { person, lists, words } = message;
      const bundle = { person, lists, words };
      if (ports.isKnown(person)) {
        take(bundle);
        return;
      }
      ports.log("devices.early", { person: short(person), sender: short(options.sender) });
      keepEarly(bundle, options);
    },
    mayTellMore: () => teller.mayTellMore(),
    close() {
      isClosed = true;
      teller.close();
    },
  };
}
