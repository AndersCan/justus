/**
 * The phone gives its person's computers every album, and they say how many photos they lack. A computer lets an
 * album go only on the phone's word: one it does not name is kept, or a phone that just starts would empty the
 * only copy. It also gives them the names of the person and their friends, for a new phone. Decision in docs/adr/0009-a-person-has-devices.md.
 */
import type { ComputerAlbumCount, ComputerProgress } from "@justus/core";
import { keepWhenFull } from "../keep-when-full";
import type { KeptJsonFile } from "../kept-json-file";
import type { FriendMessage, GivenAlbum, NamedPerson } from "../membership/records";
import { type P2pLog, short } from "../p2p-log";
import type { DeviceMessages } from "./device-messages";
import { lastWordOf } from "./known-devices";
import {
  type GivenAlbums,
  withCount,
  withFriendGone,
  withFriends,
  withFriendsBack,
  withGiven,
  withBack,
  withGone,
  withGoneHeard,
  withoutGiven,
} from "./given-albums";

/** A burst of changes ends in one round. */
export const ROUND_SETTLE_MS = 500;
/** An album that could not be opened is tried again after this, also when nobody connects. */
export const TAKE_AGAIN_MS = 60_000;
/**
 * How long after a photo was added here a count can still be without it. The computer lists its albums one after
 * another, and a count does not say which photos it is with: that is a guess by time, see #2192.
 * LIMITATION(#2192): a computer that needs longer to list them is trusted too early.
 */
export const COUNT_LAG_MS = 60_000;
/** Albums a computer opens at the same time. */
const MAX_TAKING = 4;

export type ComputerAlbumMessage = Extract<
  FriendMessage,
  { kind: "yourAlbum" | "yourAlbumGone" | "yourPeople" | "albumKept" | "albumGoneHeard" }
>;

export function isComputerAlbumMessage(message: FriendMessage): message is ComputerAlbumMessage {
  const { kind } = message;
  const isPhones = kind === "yourAlbum" || kind === "yourAlbumGone" || kind === "yourPeople";
  return isPhones || kind === "albumKept" || kind === "albumGoneHeard";
}

interface Connected {
  conn: number;
  identity: string;
}

interface AlbumOptions {
  id: string;
  shareKey: string;
}

export interface ComputerAlbumPorts {
  ownIdentity(): string;
  devices: Pick<DeviceMessages, "trusted" | "whose">;
  /** The person's computers, on their phone. */
  computers(): readonly string[];
  connections(): Connected[];
  provenIdentity(conn: number): Promise<string | undefined>;
  send(conn: number, message: ComputerAlbumMessage): boolean;
  kept: KeptJsonFile<GivenAlbums>;
  /** Phone: every album the person is in, or was removed from. */
  albums(): GivenAlbum[];
  /** Phone: what the person calls themselves, and their friends. */
  people(): { name: string; friends: readonly NamedPerson[] };
  /** Computer: what its person calls themselves now. */
  personNamed(person: NamedPerson): void;
  /** Computer: opens the album or brings it up to date. False when it could not yet. */
  take(album: GivenAlbum): Promise<boolean>;
  /** Computer: the person left or deleted the album. False when it could not be marked yet. */
  letGo(album: AlbumOptions): Promise<boolean>;
  /** How a new phone gets the albums back. Unset where nobody lost a phone. */
  newPhone?: NewPhonePorts;
  /** Phone: how far a computer is changed, or how far its counts can be trusted. */
  changed(): void;
  now(): number;
  log: P2pLog;
}

/** A new phone that stands for a lost one, and the computers that give it the albums. */
export interface NewPhonePorts {
  /** Whether this device is such a phone, and was not refused. */
  isHere(): boolean;
  /** New phone: whether that computer may give it albums. */
  isGiver(identity: string): boolean;
  /** Computer: whether that is a new phone of its person, which was not refused. */
  isTheirs(identity: string): boolean;
  /** Computer: whether nothing that phone says may make it delete anything yet. */
  mayNotDelete(identity: string): boolean;
  /** Computer: what its person calls themselves. */
  personName(): string;
  /** New phone: the friends of the lost one. */
  friendsCame(friends: readonly NamedPerson[]): Promise<void>;
}

interface CountedOptions {
  photosLeft: number;
  /** Originals it does not fetch again. Unset for none. */
  notKept?: number | undefined;
}

interface AlbumCountOptions extends CountedOptions {
  /** How many photos of the album it knows of, those it does not keep too. The phone is told again when this changes. */
  photosKnown: number;
  /** The album was just listed with every drive heard, and not only one photo of it saved. */
  isListed?: boolean;
}

/** Phone: how far the count of one album by a computer can be trusted. */
interface Trust {
  /** The count is with every photo that this phone finished to write before (ms). Unset while that is not known. */
  coversUntil: number | undefined;
  /** The connection on which that was found out. */
  conn: number | undefined;
  /** The newest count, until no newer one can be on its way. */
  waiting: { heardAt: number; settlesAt: number; conn: number | undefined } | undefined;
}

interface AddedOptions {
  addedAt: number;
}

/** No count from before a photo was written is with it, also when that photo has an earlier time: a long video, or a clock that was set back. */
function withoutAdd(count: Trust, options: AddedOptions): Trust {
  const last = options.addedAt - 1;
  const { coversUntil, waiting } = count;
  return {
    ...count,
    coversUntil: coversUntil === undefined ? undefined : Math.min(coversUntil, last),
    waiting: waiting && { ...waiting, heardAt: Math.min(waiting.heardAt, last) },
  };
}

interface HearOptions {
  /** Who proved to have sent it. */
  sender: string;
  /** On which connection. */
  conn: number;
}

export interface ComputerAlbums {
  start(): void;
  /** Somebody connected, or an album or somebody's devices changed. Never throws. */
  mayTellMore(): void;
  /** Computer: a new phone hears on that connection that it was named. What it was told before, it did not take. */
  tellAgain(conn: number): void;
  /** Phone: the person left or deleted the album. */
  albumGone(album: AlbumOptions): void;
  /** Phone: the person took a friend off their list. */
  friendGone(friend: Pick<NamedPerson, "identity">): void;
  /** Computer: how many of the album's photos it lacks now, by the album's id on the phone. */
  counted(id: string, options: AlbumCountOptions): void;
  /** Phone: a photo or video of its own is written. */
  added(id: string, options: AddedOptions): void;
  progressOf(computer: string): ComputerProgress;
  /** Phone: what the computer said last, for each album the phone gives. */
  albumsOf(computer: string): ComputerAlbumCount[];
  /** Computer: the albums its person's phone gave it, also those that are not open yet. */
  given(): readonly GivenAlbum[];
  /** Computer: whether its person's phone said since the start which albums there are. */
  isToldAll(): boolean;
  hear(message: ComputerAlbumMessage, options: HearOptions): Promise<void>;
  close(): void;
}

type PhoneMessage = Extract<
  ComputerAlbumMessage,
  { kind: "yourAlbum" | "yourAlbumGone" | "yourPeople" }
>;

/** No album has such an id. */
const PEOPLE = ":people";
/** Before the id of an album that is told to a new phone. */
const BACK = ":back/";

interface EarlyMessage {
  sender: string;
  message: PhoneMessage;
}

export function createComputerAlbums(ports: ComputerAlbumPorts): ComputerAlbums {
  const { devices } = ports;
  const kept = keepWhenFull(ports.kept, {
    onRefused: (error) => ports.log("error", { where: "computer.albums.save", err: String(error) }),
  });
  const known = kept.load;
  /** What was sent last, by connection and then by album. */
  const told = new Map<number, Map<string, string>>();
  /** Computer: the word about each album that is done, as text. */
  const taken = new Map<string, string>();
  const taking = new Set<string>();
  /** Computer: the word about each album that could not be opened, until it is tried again. */
  const failed = new Map<string, string>();
  const counts = new Map<string, AlbumCountOptions>();
  /** Phone: by computer and then by album. */
  const trust = new Map<string, Map<string, Trust>>();
  /** Phone: by album, the first time given to a photo of its own since this start. */
  const firstAdds = new Map<string, number>();
  /** Computer: the connections since whose start an album was listed. */
  const listedOn = new Map<string, Set<number>>();
  let isToldAll = false;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  /** Computer: what its person's phone said about albums before the list that has this computer on it was here. */
  let early: EarlyMessage[] = [];
  let hearingEarly: Promise<void> = Promise.resolve();
  let isStarted = false;
  let roundTimer: ReturnType<typeof setTimeout> | undefined;
  let againTimer: ReturnType<typeof setTimeout> | undefined;

  /** The person of this computer; undefined on a phone, and on a computer that was shut out. */
  function owner(): string | undefined {
    const own = ports.ownIdentity();
    const { person, isShutOut } = devices.whose(own);
    return person === own || isShutOut ? undefined : person;
  }

  /** Whether this computer gave its word to that person, and only waits for their list. */
  function isPromisedTo(person: string): boolean {
    const own = ports.ownIdentity();
    const word = lastWordOf(devices.trusted(), { identity: own });
    return word?.person === person && !devices.whose(own).isShutOut;
  }

  function isOwnComputer(identity: string): boolean {
    const own = ports.ownIdentity();
    const { person, isShutOut } = devices.whose(identity);
    return identity !== own && person === own && !isShutOut;
  }

  interface TellOptions {
    message: ComputerAlbumMessage;
    /** The id of the album it is about: the last message about it counts. */
    about: string;
  }

  function tell(conn: number, options: TellOptions): void {
    const { message, about } = options;
    const before = told.get(conn) ?? new Map<string, string>();
    const text = JSON.stringify(message);
    if (before.get(about) === text) return;
    if (ports.send(conn, message)) told.set(conn, before.set(about, text));
  }

  async function tellComputer(peer: Connected): Promise<void> {
    const { conn, identity } = peer;
    if ((await ports.provenIdentity(conn)) !== identity) return;
    // The proof can take seconds: it can be shut out by now.
    if (!isStarted || !isOwnComputer(identity)) return;
    const albums = ports.albums();
    // One that came back is not gone. Left again, it goes by the id it has now.
    kept.keep(withBack(known(), { albums }));
    for (const { id, shareKey, heardBy } of known().gone) {
      if (heardBy.includes(identity)) continue;
      tell(conn, { message: { kind: "yourAlbumGone", id, shareKey }, about: id });
    }
    for (const album of albums) {
      tell(conn, { message: { kind: "yourAlbum", album }, about: album.id });
    }
    const { name, friends } = ports.people();
    kept.keep(withFriendsBack(known(), { friends }));
    const removed = [...known().friendsGone];
    const message = { kind: "yourPeople" as const, name, friends: [...friends], removed };
    tell(conn, { message, about: PEOPLE });
  }

  /** Computer: the new phone gets what this computer was given by the lost one. */
  async function tellNewPhone(peer: Connected): Promise<void> {
    const { conn, identity } = peer;
    if (!ports.newPhone?.isTheirs(identity)) return;
    if ((await ports.provenIdentity(conn)) !== identity) return;
    const { newPhone } = ports;
    if (!isStarted || !newPhone?.isTheirs(identity)) return;
    for (const album of known().given) {
      tell(conn, { message: { kind: "yourAlbum", album }, about: `${BACK}${album.id}` });
    }
    const friends = [...known().friends];
    const name = newPhone.personName();
    tell(conn, { message: { kind: "yourPeople", name, friends, removed: [] }, about: PEOPLE });
  }

  async function tellPhone(peer: Connected): Promise<void> {
    const { conn, identity } = peer;
    if ((await ports.provenIdentity(conn)) !== identity) return;
    if (!isStarted || owner() !== identity) return;
    for (const [id, { photosLeft, notKept }] of counts) {
      // One from before this connection can be without what the phone added since.
      if (!listedOn.get(id)?.has(conn)) continue;
      const message = { kind: "albumKept", id, photosLeft, ...(notKept && { notKept }) } as const;
      tell(conn, { message, about: id });
    }
  }

  function takeAgainLater(): void {
    if (!isStarted) return;
    againTimer ??= setTimeout(() => {
      againTimer = undefined;
      failed.clear();
      takeAll();
    }, TAKE_AGAIN_MS);
  }

  async function take(album: GivenAlbum): Promise<void> {
    const { id, shareKey } = album;
    const text = JSON.stringify(album);
    taking.add(id);
    const isTaken = await ports.take(album).catch((error: unknown) => {
      ports.log("error", { where: "computer.album", folder: short(id), err: String(error) });
      return false;
    });
    taking.delete(id);
    const isStillGiven = known().given.some((each) => each.shareKey === shareKey);
    if (!isStillGiven) {
      // The word that it is gone came while it was opened.
      await ports.letGo({ id, shareKey });
      return;
    }
    if (isTaken) {
      taken.set(id, text);
      return;
    }
    failed.set(id, text);
    takeAgainLater();
  }

  /** Computer: opens what it was given and does not have yet, a few at a time. */
  function takeAll(): void {
    const isKeeping = owner() !== undefined || ports.newPhone?.isHere();
    if (!isStarted || !isKeeping) return;
    for (const album of known().given) {
      if (taking.size >= MAX_TAKING) return;
      const text = JSON.stringify(album);
      // One that failed waits for the timer, and the others go on.
      const isDone = taken.get(album.id) === text || failed.get(album.id) === text;
      if (isDone || taking.has(album.id)) continue;
      void take(album).then(takeAll).catch(noteFailure);
    }
  }

  function noteFailure(error: unknown): void {
    ports.log("error", { where: "computer.album", err: String(error) });
  }

  async function hearPhone(
    message: PhoneMessage,
    options: Pick<HearOptions, "sender">,
  ): Promise<void> {
    if (message.kind === "yourAlbumGone") {
      // It says so again, and by then the old phone had its time to say no.
      if (ports.newPhone?.mayNotDelete(options.sender)) return;
      const { id, shareKey } = message;
      await letGo({ id, shareKey, phone: options.sender });
      return;
    }
    if (message.kind === "yourPeople") {
      const { name, friends, removed } = message;
      // It comes after the albums.
      isToldAll = true;
      kept.keep(withFriends(known(), { friends, removed }));
      if (ports.newPhone?.isHere()) {
        // Those the person took off their list since do not come back.
        const { friendsGone } = known();
        return ports.newPhone.friendsCame(
          friends.filter(({ identity }) => !friendsGone.includes(identity)),
        );
      }
      if (name !== "") ports.personNamed({ identity: options.sender, name });
      return;
    }
    const { album } = message;
    // New phone: its person left or deleted it, and the computer has not heard so.
    if (known().gone.some(({ shareKey }) => shareKey === album.shareKey)) return;
    kept.keep(withGiven(known(), { album }));
    mayTellMore();
  }

  /** The list is here now: what the phone said before counts, in the order it came, and before what it says next. */
  function hearEarly(): Promise<void> {
    hearingEarly = hearingEarly.then(hearWaiting).catch(noteFailure);
    return hearingEarly;
  }

  async function hearWaiting(): Promise<void> {
    const person = owner();
    if (person === undefined || early.length === 0) return;
    const waited = early;
    early = [];
    for (const { sender, message } of waited) {
      if (sender === person) await hearPhone(message, { sender });
    }
  }

  function round(): void {
    roundTimer = undefined;
    void hearEarly();
    const connected = ports.connections();
    const open = new Set(connected.map(({ conn }) => conn));
    for (const conn of told.keys()) if (!open.has(conn)) told.delete(conn);
    const person = owner();
    for (const peer of connected) {
      const { identity } = peer;
      let run: Promise<void>;
      if (isOwnComputer(identity)) run = tellComputer(peer);
      else if (identity === person) run = tellPhone(peer).then(() => tellNewPhone(peer));
      else run = tellNewPhone(peer);
      void run.catch((error: unknown) => {
        ports.log("error", { where: "computer.tell", err: String(error) });
      });
    }
    takeAll();
  }

  function mayTellMore(): void {
    if (isStarted) roundTimer ??= setTimeout(round, ROUND_SETTLE_MS);
  }

  interface OpenOptions {
    conn: number | undefined;
  }

  function isOpen(computer: string, options: OpenOptions): boolean {
    return ports
      .connections()
      .some(({ conn, identity }) => conn === options.conn && identity === computer);
  }

  interface CountHeardOptions {
    id: string;
    conn: number;
  }

  /** Phone: a computer said how much of the album it lacks. It is trusted once it settles, as it can be read long after it came. */
  function noteCount(computer: string, options: CountHeardOptions): void {
    const { id, conn } = options;
    const heardAt = ports.now();
    const byAlbum = trust.get(computer) ?? new Map<string, Trust>();
    trust.set(computer, byAlbum);
    const { coversUntil, conn: settledOn } = byAlbum.get(id) ?? {};
    const waiting = { heardAt, settlesAt: heardAt + COUNT_LAG_MS, conn };
    byAlbum.set(id, { coversUntil, conn: settledOn, waiting });
    settleTimer ??= setTimeout(settleCounts, COUNT_LAG_MS);
  }

  /** No newer count came in time: the last one is with everything this phone added until then. */
  function settleCounts(): void {
    settleTimer = undefined;
    const now = ports.now();
    const next: number[] = [];
    let isAnySettled = false;
    for (const [computer, byAlbum] of trust) {
      for (const [id, { waiting, ...rest }] of byAlbum) {
        if (waiting === undefined) continue;
        const { conn, heardAt } = waiting;
        if (!isOpen(computer, { conn })) {
          byAlbum.set(id, { ...rest, waiting: undefined });
        } else if (now - waiting.settlesAt > COUNT_LAG_MS) {
          // The app was asleep: a newer count can be here and not read yet.
          byAlbum.set(id, { ...rest, waiting: { conn, heardAt, settlesAt: now + COUNT_LAG_MS } });
          next.push(COUNT_LAG_MS);
        } else if (waiting.settlesAt > now) {
          next.push(waiting.settlesAt - now);
        } else {
          byAlbum.set(id, { coversUntil: heardAt, conn, waiting: undefined });
          isAnySettled = true;
        }
      }
    }
    if (next.length > 0) settleTimer = setTimeout(settleCounts, Math.min(...next));
    if (isAnySettled) ports.changed();
  }

  interface LetGoOptions extends AlbumOptions {
    phone: string;
  }

  async function letGo(options: LetGoOptions): Promise<void> {
    const { id, shareKey, phone } = options;
    kept.keep(withoutGiven(known(), { id }));
    taken.delete(id);
    failed.delete(id);
    counts.delete(id);
    listedOn.delete(id);
    if (!(await ports.letGo({ id, shareKey }))) return;
    for (const { conn, identity } of ports.connections()) {
      if (identity === phone) ports.send(conn, { kind: "albumGoneHeard", id });
    }
  }

  return {
    start() {
      isStarted = true;
      mayTellMore();
    },
    mayTellMore,
    tellAgain(conn) {
      told.delete(conn);
      mayTellMore();
    },
    albumGone(album) {
      if (ports.computers().length === 0 && !ports.newPhone?.isHere()) return;
      const { given, gone } = known();
      // New phone: a computer gave it the album, and knows it by the id the lost phone had for it.
      const { id } = [...given, ...gone].find((each) => each.shareKey === album.shareKey) ?? album;
      kept.keep(withGone(withoutGiven(known(), { id }), { id, shareKey: album.shareKey }));
      mayTellMore();
    },
    friendGone(friend) {
      if (ports.computers().length === 0 && !ports.newPhone?.isHere()) return;
      kept.keep(withFriendGone(known(), friend));
      mayTellMore();
    },
    counted(id, options: AlbumCountOptions) {
      const before = counts.get(id);
      const isSame =
        before?.photosLeft === options.photosLeft &&
        before.notKept === options.notKept &&
        before.photosKnown === options.photosKnown;
      if (options.isListed) {
        listedOn.set(id, new Set(ports.connections().map(({ conn }) => conn)));
        mayTellMore();
      }
      if (isSame) return;
      counts.set(id, options);
      // A new photo can be saved before the phone heard that it was lacking: the same count then says that it is here.
      for (const about of told.values()) about.delete(id);
      mayTellMore();
    },
    added(id, { addedAt }) {
      if (ports.computers().length === 0) return;
      firstAdds.set(id, Math.min(firstAdds.get(id) ?? Infinity, addedAt));
      for (const byAlbum of trust.values()) {
        const count = byAlbum.get(id);
        if (count !== undefined) byAlbum.set(id, withoutAdd(count, { addedAt }));
      }
    },
    progressOf(computer) {
      const { [computer]: byAlbum = {} } = known().photosLeft;
      const { [computer]: notKeptBy = {} } = known().notKept;
      const albums = ports.albums();
      const left = albums.map(({ id }) => byAlbum[id]);
      const notKept = albums.reduce((sum, { id }) => sum + (notKeptBy[id] ?? 0), 0);
      return {
        photosLeft: left.reduce<number>((sum, each) => sum + (each ?? 0), 0),
        albumsLeft: left.filter((each) => each === undefined).length,
        ...(notKept > 0 && { notKept }),
      };
    },
    albumsOf(computer) {
      const { [computer]: byAlbum = {} } = known().photosLeft;
      const { [computer]: notKeptBy = {} } = known().notKept;
      return ports.albums().map(({ id }) => {
        const { [id]: photosLeft } = byAlbum;
        const { [id]: notKept = 0 } = notKeptBy;
        const { coversUntil: until, conn } = trust.get(computer)?.get(id) ?? {};
        const uncountedFrom = until === undefined ? firstAdds.get(id) : undefined;
        return {
          id,
          ...(photosLeft !== undefined && { photosLeft }),
          ...(notKept > 0 && { notKept }),
          ...(uncountedFrom !== undefined && { uncountedFrom }),
          ...(until !== undefined && { coversUntil: until }),
          ...(until !== undefined && isOpen(computer, { conn }) && { isNow: true }),
        };
      });
    },
    given: () => known().given,
    isToldAll: () => isToldAll,
    async hear(message, options: HearOptions) {
      const { sender, conn } = options;
      const { kind } = message;
      if (message.kind !== "albumKept" && message.kind !== "albumGoneHeard") {
        if (!isStarted) return;
        const isBack = ports.newPhone?.isGiver(sender) && kind !== "yourAlbumGone";
        if (isBack) return hearPhone(message, { sender });
        // Only the phone that speaks for the person gives and takes albums.
        if (sender === owner()) {
          await hearEarly();
          return hearPhone(message, { sender });
        }
        // It says each thing once per connection, and its list can come after that.
        if (isPromisedTo(sender)) early.push({ sender, message });
        return;
      }
      if (!isStarted || !isOwnComputer(sender)) return;
      const { id } = message;
      const before = known();
      const after =
        kind === "albumKept"
          ? withCount(before, { ...message, computer: sender })
          : withGoneHeard(before, { id, by: sender, computers: ports.computers() });
      const isCount = kind === "albumKept" && ports.albums().some((album) => album.id === id);
      if (isCount) noteCount(sender, { id, conn });
      if (after === before) return;
      kept.keep(after);
      ports.changed();
    },
    close() {
      isStarted = false;
      early = [];
      clearTimeout(roundTimer);
      clearTimeout(againTimer);
      clearTimeout(settleTimer);
    },
  };
}
