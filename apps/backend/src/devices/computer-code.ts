/**
 * Adding a computer, or a phone that saves as one: it shows a secret that works once, both meet on a topic made from it, the phone proves
 * first that it knows the secret, and the computer answers with its word that it belongs to that phone's
 * person. The phone then signs a list with the computer on it. photo-store keeps the connections and topics.
 * Decision in docs/adr/0009-a-person-has-devices.md.
 */
import type {
  AddingComputer,
  AddingState,
  ComputerAlbumCount,
  ComputerCode,
  ComputerProgress,
  ComputerSaving,
  ComputersSummary,
  ShownComputerCode,
} from "@justus/core";
import type { KeptJsonFile } from "../kept-json-file";
import type { FriendMessage, Signed } from "../membership/records";
import { type P2pLog, short } from "../p2p-log";
import type { DriveStore } from "../ports/drive-store";
import { createServedTopics, type TopicPorts } from "../served-topics";
import type { StartOver } from "../start-over/start-over";
import type { DeviceMessages } from "./device-messages";
import { type ListedComputer, readMyPerson, writeMyPerson } from "./device-texts";
import type { Meeting, Meetings } from "./meetings";
import {
  isOnList,
  lastWordOf,
  listedComputers,
  listWith,
  listWithout,
  nextWordCounter,
  relationTo,
} from "./known-devices";

/** How long a code works. */
export const COMPUTER_CODE_MS = 15 * 60_000;
/** How often the phone asks again while the computer gave no answer. */
export const CLAIM_AGAIN_MS = 5_000;

/** How long a phone counts as found after it came with the code: it comes again each {@link CLAIM_AGAIN_MS}, until it stops. */
export const PHONE_AWAY_MS = CLAIM_AGAIN_MS * 2 + 2_000;

/** How many codes that ended this computer still answers. */
const MAX_ENDED_CODES = 5;

export type ComputerCodeMessage = Extract<
  FriendMessage,
  { kind: "computerClaim" | "computerIsYours" | "computerCodeOff" }
>;

export function isComputerCodeMessage(message: FriendMessage): message is ComputerCodeMessage {
  const { kind } = message;
  return kind === "computerClaim" || kind === "computerIsYours" || kind === "computerCodeOff";
}

interface Connected {
  conn: number;
  identity: string;
  isProven: boolean;
}

interface IdentityOptions {
  identity: string;
}

interface ProvenSender {
  conn: number;
  sender: string;
}

export interface ComputerCodePorts extends TopicPorts {
  ownIdentity(): string;
  /** What this computer calls itself. */
  ownName(): string;
  /** What the person of this phone calls themselves. */
  personName(): string;
  /** Whether Justus runs on a computer here. A phone says with its word that it is one. */
  isComputer: boolean;
  /** Whether somebody may still add this device: a computer always, a phone while nobody uses it. */
  mayShowCode(): boolean;
  digest(text: string): string;
  random(): string;
  sign: DriveStore["signAsIdentity"];
  verify: DriveStore["verifyIdentity"];
  devices: Pick<DeviceMessages, "known" | "trusted" | "whose" | "put" | "signList">;
  /** Phone: how far a computer is with the person's albums. */
  progressOf?(computer: string): ComputerProgress;
  /** On the phone: what a computer said last about each album. */
  albumsOf?(computer: string): ComputerAlbumCount[];
  /** What this device sent somebody over the connections open now; undefined without one. */
  sentTo?(identity: string): number | undefined;
  /** Computer: how far it is with its person's albums; undefined until their phone said which there are. */
  saving?(): ComputerSaving | undefined;
  startOver: Pick<StartOver, "isAsked" | "ask" | "cancel">;
  /** Computer: how many photos it keeps that its person deleted. */
  deletedPhotos?(): number;
  /** Whether the two meet as a new phone and the computer that named it. */
  isMetByNaming?(identity: string): boolean;
  /** Computer: its person's new phone took over without it. It is nobody's then, and can be added again. */
  isLeftOut?(): boolean;
  /** Whether a start over that waits is that of a computer, and not that of a phone. */
  startsOverAsComputer?(): boolean;
  /** New phone: computers of the lost one that come over to it later. */
  toCome?(): readonly ListedComputer[];
  /** The topics the person's devices meet on. */
  meetings: KeptJsonFile<Meetings>;
  connections(): Connected[];
  provenIdentity(conn: number): Promise<string | undefined>;
  send(conn: number, message: ComputerCodeMessage): boolean;
  /** The code, the computers or how adding one goes changed. */
  changed(): void;
  now(): number;
  log: P2pLog;
}

/** Why something was not done. */
export type ComputerRefusal = "owned" | "notOwned" | "notFound" | "notSaved";

interface StartOverChoice {
  isWanted: boolean;
}

export interface ComputerCodes {
  start(): void;
  read(): ComputersSummary;
  showCode(): ComputerRefusal | undefined;
  hideCode(): void;
  add(code: ComputerCode): ComputerRefusal | undefined;
  stopAdding(): void;
  rename(computer: ListedComputer): Promise<ComputerRefusal | undefined>;
  shutOut(options: IdentityOptions): Promise<ComputerRefusal | undefined>;
  /** Computer: the next start deletes everything saved here, or no longer. */
  startOver(options: StartOverChoice): ComputerRefusal | undefined;
  /** Somebody connected, or somebody's computers changed. */
  devicesChanged(): void;
  /** Where this device and the other meet from now on. False when the disk was full. */
  keepMeeting(identity: string, meeting: Meeting): boolean;
  /** Computer: its person has a new phone, which put it on its list. */
  followPhone(person: string): Promise<void>;
  /** Computer: what its person calls themselves now. */
  personNamed(person: { identity: string; name: string }): void;
  /** Somebody proved who they are, or went away. */
  presenceChanged(identity: string): void;
  hear(message: ComputerCodeMessage, options: ProvenSender): Promise<void>;
  close(): void;
}

/**
 * A code of this computer. `usedBy`: the person who came with it first; it works for nobody else then. `seenAt` (ms):
 * when their phone last came with it.
 */
type OwnCode = ShownComputerCode & { usedBy?: string; seenAt?: number };

interface ProofOptions {
  secret: string;
  from: string;
  to: string;
}

/** Only who has the code can make it, and it is good for these two devices in this direction only. */
function proofText(options: ProofOptions): string {
  return `justus-computer-proof/v1:${options.secret}:${options.from}:${options.to}`;
}

export function createComputerCodes(ports: ComputerCodePorts): ComputerCodes {
  const served = createServedTopics(ports);
  let isStarted = false;
  let code: OwnCode | undefined;
  /** Newest first. Whoever comes too late hears so. */
  let endedCodes: OwnCode[] = [];
  let adding: AddingComputer | undefined;
  let codeTimer: ReturnType<typeof setTimeout> | undefined;
  let forgetTimer: ReturnType<typeof setTimeout> | undefined;
  let claimTimer: ReturnType<typeof setInterval> | undefined;
  let addingTimer: ReturnType<typeof setTimeout> | undefined;
  /** Words are signed one after the other: each takes the next counter. */
  let signing: Promise<unknown> = Promise.resolve();

  function topicOf(secret: string): string {
    return ports.digest(`justus-computer/v1:${secret}`);
  }

  function meetingTopicOf(meeting: string): string {
    return ports.digest(`justus-computer-meeting/v1:${meeting}`);
  }

  /**
   * A computer is nobody's once its person's new phone left it out, or an old phone's no took away who added it.
   * While it waits to delete everything it still counts as removed: nobody adds it before that is done, and
   * whoever sits there can take it back.
   */
  function owner(): ComputersSummary["owner"] {
    const { person, isShutOut } = ports.devices.whose(ports.ownIdentity());
    const isNobodys = person === ports.ownIdentity() || ports.isLeftOut?.() === true;
    const willStartOver = ports.startOver.isAsked();
    if (isNobodys && !(willStartOver && ports.startsOverAsComputer?.())) return undefined;
    const name = ports.meetings.load()[person]?.name ?? "";
    const shown = { identity: person, name, isShutOut: isShutOut || isNobodys };
    return willStartOver ? { ...shown, willStartOver } : shown;
  }

  /** Whom this device meets on a topic of their own: its person's computers, or its person. */
  function isMet(identity: string): boolean {
    if (ports.isMetByNaming?.(identity)) return true;
    const known = ports.devices.trusted();
    const own = ports.ownIdentity();
    const theirs = lastWordOf(known, { identity });
    // Also a computer that was shut out: it hears so there.
    return theirs?.person === own || lastWordOf(known, { identity: own })?.person === identity;
  }

  function topicsNow(): Map<string, () => boolean> {
    const topics = new Map<string, () => boolean>();
    // Whoever comes with the code finds this computer: there is nobody to look for.
    for (const { secret } of [...(code ? [code] : []), ...endedCodes]) {
      topics.set(topicOf(secret), () => true);
    }
    if (adding?.state === "reaching") {
      const { secret, computer } = adding;
      topics.set(topicOf(secret), () => served.isConnected(computer));
    }
    for (const [identity, { secret, isNewPhone }] of Object.entries(ports.meetings.load())) {
      if (!isNewPhone && !isMet(identity)) continue;
      topics.set(meetingTopicOf(secret), () => served.isConnected(identity));
    }
    return topics;
  }

  function serveTopics(): void {
    if (!isStarted) return;
    served.serve(topicsNow());
  }

  function changed(): void {
    serveTopics();
    ports.changed();
  }

  function hasComputers(): boolean {
    return listedComputers(ports.devices.trusted(), { person: ports.ownIdentity() }).length > 0;
  }

  /** Whether this device is a person's own phone by now, which never becomes somebody's: its list would count no more. */
  function isOwnPhone(): boolean {
    // Once it gave its word it has their albums, and that is no use of its own.
    return hasComputers() || (promisedTo() === undefined && !ports.mayShowCode());
  }

  /** Whom this device said last that it belongs to, also while that person has not listed it. */
  function promisedTo(): string | undefined {
    return lastWordOf(ports.devices.trusted(), { identity: ports.ownIdentity() })?.person;
  }

  function endCode(): void {
    clearTimeout(codeTimer);
    if (code) {
      endedCodes = [code, ...endedCodes].slice(0, MAX_ENDED_CODES);
      clearTimeout(forgetTimer);
      forgetTimer = setTimeout(forgetCodes, COMPUTER_CODE_MS);
    }
    code = undefined;
  }

  /** Whoever read an ended code stopped looking for this computer by now. */
  function forgetCodes(): void {
    endedCodes = [];
    serveTopics();
  }

  function stopClaiming(): void {
    clearInterval(claimTimer);
    clearTimeout(addingTimer);
  }

  function endAdding(state: AddingState): void {
    stopClaiming();
    if (adding) adding = { ...adding, state };
    ports.log("computer.adding", { state });
    changed();
  }

  async function claim(secret: string): Promise<void> {
    for (const { conn, identity } of ports.connections()) {
      if (identity !== adding?.computer) continue;
      if ((await ports.provenIdentity(conn)) !== identity) continue;
      const isWaiting = adding?.state === "reaching" && adding.secret === secret;
      if (!isWaiting) return;
      const proof = ports.digest(proofText({ secret, from: ports.ownIdentity(), to: identity }));
      const name = ports.personName();
      ports.send(conn, { kind: "computerClaim", topic: topicOf(secret), proof, name });
    }
  }

  function claimSoon(): void {
    if (adding?.state !== "reaching") return;
    void claim(adding.secret).catch((error: unknown) => {
      ports.log("error", { where: "computer.claim", err: String(error) });
    });
  }

  /** False when the disk was full. */
  function keepMeeting(identity: string, meeting: Meeting): boolean {
    try {
      ports.meetings.save({ ...ports.meetings.load(), [identity]: meeting });
      return true;
    } catch (error: unknown) {
      ports.log("error", { where: "computer.meeting", err: String(error) });
      return false;
    }
  }

  interface WordOptions {
    /** Asked again right before the word counts. */
    isWanted: () => boolean;
  }

  /** The word of this computer that it is the person's: the one it gave already, or a newer one. */
  function wordTo(person: string, options: WordOptions): Promise<Signed | undefined> {
    const run = signing.then(async () => {
      const known = ports.devices.known();
      const from = ports.ownIdentity();
      if (!options.isWanted()) return undefined;
      const given = known[person]?.words[from]?.signed;
      if (promisedTo() === person && given) return given;
      const counter = nextWordCounter(known, { identity: from });
      const [error, word] = await writeMyPerson(ports.sign, { v: 1, person, from, counter });
      if (error) {
        ports.log("error", { where: "computer.word", err: String(error) });
        return undefined;
      }
      if (!options.isWanted()) return undefined;
      // A word that is forgotten could be given to somebody else under the same counter.
      const isSaved = ports.devices.put({ person, lists: [], words: [word] }, { mustSave: true });
      return isSaved ? word : undefined;
    });
    signing = run.catch(() => undefined);
    return run;
  }

  interface ClaimedOptions {
    sender: string;
  }

  /** Why the person cannot have this computer with the code; undefined when they can. */
  function whyNotTheirs(asked: OwnCode, options: ClaimedOptions): "used" | "tooOld" | undefined {
    const { sender } = options;
    const takenBy = owner()?.identity ?? asked.usedBy;
    if (takenBy !== undefined && takenBy !== sender) return "used";
    const isOver = asked !== code || ports.now() >= asked.endsAt;
    if (!isOver) return undefined;
    // Who used it before the end can have missed the answer. Once a newer code brought somebody else, it is theirs.
    if (asked.usedBy !== sender) return "tooOld";
    return promisedTo() === sender ? undefined : "used";
  }

  /** Computer: somebody came with a code. */
  async function hearClaim(
    message: Extract<ComputerCodeMessage, { kind: "computerClaim" }>,
    from: ProvenSender,
  ): Promise<void> {
    const { conn, sender } = from;
    const { topic } = message;
    const own = ports.ownIdentity();
    const asked = [...(code ? [code] : []), ...endedCodes].find(({ secret }) => {
      return topicOf(secret) === topic;
    });
    if (asked === undefined) return;
    const { secret } = asked;
    if (message.proof !== ports.digest(proofText({ secret, from: sender, to: own }))) return;
    const answer = { topic, proof: ports.digest(proofText({ secret, from: own, to: sender })) };
    const why = isOwnPhone() ? "used" : whyNotTheirs(asked, { sender });
    if (why !== undefined) {
      ports.send(conn, { kind: "computerCodeOff", ...answer, why });
      return;
    }
    asked.usedBy = sender;
    asked.seenAt = ports.now();
    const meeting = ports.meetings.load()[sender]?.secret ?? ports.random();
    // The phone asks again until there is space.
    if (!keepMeeting(sender, { secret: meeting, name: message.name })) {
      asked.seenAt = undefined;
      return;
    }
    const word = await wordTo(sender, {
      // While an earlier word is signed, the code can be taken back, or somebody else come with a newer one.
      isWanted() {
        const isTheirs = whyNotTheirs(asked, { sender }) === undefined;
        return isStarted && !isOwnPhone() && isTheirs;
      },
    });
    if (word === undefined || !isStarted) return;
    ports.log("computer.claimed", { person: short(sender) });
    const self: Omit<ListedComputer, "identity"> = { name: ports.ownName() };
    if (!ports.isComputer) self.isPhone = true;
    ports.send(conn, { kind: "computerIsYours", ...answer, word, meeting, ...self });
    changed();
  }

  /** Phone: the computer answered. */
  async function hearAnswer(
    message: Exclude<ComputerCodeMessage, { kind: "computerClaim" }>,
    from: ProvenSender,
  ): Promise<void> {
    const { sender } = from;
    const asked = adding;
    if (asked?.state !== "reaching" || sender !== asked.computer) return;
    const { secret } = asked;
    const person = ports.ownIdentity();
    const isAnswer = message.topic === topicOf(secret);
    const proof = ports.digest(proofText({ secret, from: sender, to: person }));
    if (!isAnswer || message.proof !== proof) return;
    if (message.kind === "computerCodeOff") return endAdding(message.why);
    const { word, meeting, name, isPhone } = message;
    const said = readMyPerson(word, { verify: ports.verify });
    if (said?.person !== person || said.from !== sender) return;
    // Before the list: listed without it, the two would never meet again.
    if (!keepMeeting(sender, { secret: meeting })) return endAdding("failed");
    const computer: ListedComputer = { identity: sender, name };
    if (isPhone) computer.isPhone = true;
    const refused = await ports.devices.signList(
      () => {
        if (promisedTo()) return "failed";
        return listWith(ports.devices.known(), { person, computer, toCome: ports.toCome?.() });
      },
      { words: [word], isWanted: () => adding === asked, mustSave: true },
    );
    if (refused === "unwanted" || adding !== asked) return changed();
    if (refused) return endAdding(refused === "notSaved" ? "failed" : refused);
    adding = { ...asked, name };
    endAdding("added");
  }

  function mine(options: IdentityOptions) {
    const { identity } = options;
    const all = listedComputers(ports.devices.trusted(), { person: ports.ownIdentity() });
    return all.find((each) => each.identity === identity);
  }

  /** The code as a page shows it. A phone that went away or gave up can come again, with the same code. */
  function shownCode(own: OwnCode): ShownComputerCode {
    const { secret, computer, name, endsAt, seenAt } = own;
    const isFound = seenAt !== undefined && ports.now() - seenAt < PHONE_AWAY_MS;
    return { secret, computer, name, endsAt, ...(isFound && { isFound }) };
  }

  function canShowCode(): boolean {
    return owner() === undefined && !hasComputers() && ports.mayShowCode();
  }

  return {
    start() {
      isStarted = true;
      serveTopics();
    },
    read() {
      const own = ports.ownIdentity();
      const theirs = owner();
      const person = theirs?.identity ?? own;
      const computers = listedComputers(ports.devices.trusted(), { person }).map((each) => {
        const saves = theirs ? undefined : ports.progressOf?.(each.identity);
        const albums = theirs ? undefined : ports.albumsOf?.(each.identity);
        const isOnline = each.identity === own || served.isConnected(each.identity);
        const sentBytes = theirs ? undefined : ports.sentTo?.(each.identity);
        return {
          ...each,
          isOnline,
          ...(saves ? { saves } : {}),
          ...(albums ? { albums } : {}),
          ...(sentBytes === undefined ? {} : { sentBytes }),
        };
      });
      const isFound = adding?.state === "reaching" && served.isConnected(adding.computer);
      const isOver = theirs?.isShutOut || theirs?.willStartOver;
      const saving = theirs && !isOver ? ports.saving?.() : undefined;
      const deletedPhotos = (theirs && ports.deletedPhotos?.()) || undefined;
      return {
        isComputer: ports.isComputer,
        ...(canShowCode() ? { canShowCode: true as const } : {}),
        computers,
        ...(adding ? { adding: { ...adding, ...(isFound && { isFound }) } } : {}),
        ...(theirs ? { owner: theirs } : {}),
        ...(deletedPhotos ? { deletedPhotos } : {}),
        ...(saving ? { saving } : {}),
        ...(code ? { code: shownCode(code) } : {}),
      };
    },
    showCode() {
      const own = ports.ownIdentity();
      if (!canShowCode()) return "owned";
      // Either this device is added, or it adds one.
      stopClaiming();
      adding = undefined;
      endCode();
      const endsAt = ports.now() + COMPUTER_CODE_MS;
      code = { secret: ports.random(), computer: own, name: ports.ownName(), endsAt };
      codeTimer = setTimeout(() => {
        endCode();
        changed();
      }, COMPUTER_CODE_MS);
      changed();
      return undefined;
    },
    hideCode() {
      endCode();
      changed();
    },
    add(asked) {
      // Also when it only gave its word: the person may list it any moment.
      if (owner() || promisedTo()) return "owned";
      stopClaiming();
      endCode();
      endedCodes = [];
      adding = { ...asked, state: "reaching" };
      claimTimer = setInterval(claimSoon, CLAIM_AGAIN_MS);
      // The code ran out by now, whenever it was made.
      addingTimer = setTimeout(() => endAdding("tooOld"), COMPUTER_CODE_MS);
      changed();
      claimSoon();
      return undefined;
    },
    stopAdding() {
      stopClaiming();
      adding = undefined;
      changed();
    },
    async rename(computer) {
      const listed = mine(computer);
      if (!listed) return "notFound";
      const person = ports.ownIdentity();
      const renamed = { ...listed, name: computer.name };
      const refused = await ports.devices.signList(
        () => listWith(ports.devices.known(), { person, computer: renamed }),
        { mustSave: true },
      );
      return refused === undefined ? undefined : "notSaved";
    },
    async shutOut(options) {
      const { identity } = options;
      const about = { person: ports.ownIdentity(), identity };
      const known = ports.devices.known();
      // Also one that gave its word to somebody else since, or none yet: it can still name a new phone for this person.
      const isTheirs = relationTo(known, about) !== "none" || isOnList(known, about);
      if (!isTheirs) return "notFound";
      // On a full disk it counts until the app ends, and the answer says that it is not saved.
      const refused = await ports.devices.signList(() => {
        return listWithout(ports.devices.known(), about);
      });
      return refused === undefined ? undefined : "notSaved";
    },
    startOver(options) {
      // What a person's own phone holds is never deleted by this: it belongs to nobody else.
      if (!owner()) return "notOwned";
      try {
        if (options.isWanted) ports.startOver.ask();
        else ports.startOver.cancel();
      } catch (error: unknown) {
        ports.log("error", { where: "computer.startOver", err: String(error) });
        return "notSaved";
      }
      changed();
      return undefined;
    },
    devicesChanged() {
      // The person's phone put this computer on its list: the code did its work.
      if (code && owner()) endCode();
      changed();
      claimSoon();
    },
    keepMeeting(identity, meeting) {
      const isKept = keepMeeting(identity, meeting);
      serveTopics();
      return isKept;
    },
    async followPhone(person) {
      const before = owner();
      if (before === undefined) return;
      await wordTo(person, { isWanted: () => owner()?.identity === before.identity });
      const meeting = ports.meetings.load()[person];
      if (meeting && before.name !== "") keepMeeting(person, { ...meeting, name: before.name });
    },
    personNamed(person) {
      const { identity, name } = person;
      const meeting = ports.meetings.load()[identity];
      if (meeting === undefined || meeting.name === name) return;
      if (keepMeeting(identity, { ...meeting, name })) ports.changed();
    },
    presenceChanged(identity) {
      const isLookedFor = adding?.state === "reaching" && adding.computer === identity;
      const isShown = isLookedFor || isMet(identity);
      if (isStarted && isShown) ports.changed();
    },
    hear(message, options) {
      return message.kind === "computerClaim"
        ? hearClaim(message, options)
        : hearAnswer(message, options);
    },
    close() {
      isStarted = false;
      clearTimeout(codeTimer);
      clearTimeout(forgetTimer);
      stopClaiming();
    },
  };
}
