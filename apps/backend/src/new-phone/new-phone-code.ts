/**
 * How a new phone gets the albums of a lost one: a computer of its person shows a code that works once, the
 * phone brings it, the computer says how it would name the phone, the phone signs that, and the computer signs
 * last. The two meet as in devices/computer-code.ts; photo-store keeps the connections and topics. Decision
 * in docs/adr/0011-a-lost-phone.md.
 */
import type {
  BringingBack,
  BringingState,
  ComputerCode,
  NewPhoneState,
  NewPhoneSummary,
  ShownComputerCode,
} from "@justus/core";
import type { DeviceMessages } from "../devices/device-messages";
import { bundleOf } from "../devices/known-devices";
import type { Meeting, Meetings } from "../devices/meetings";
import { type FriendMessage, isNewPhoneCodeKind, type Signed } from "../membership/records";
import { type P2pLog, short } from "../p2p-log";
import type { DriveStore } from "../ports/drive-store";
import type { StartOver } from "../start-over/start-over";
import type { NewPhoneMessages } from "./new-phone-messages";
import { type NewPhoneText, readNewPhone, writeNewPhone } from "./new-phone-texts";
import type { NewPhone } from "./namings";
import { nextNamingCounter, type PhoneState } from "./new-phones";

/** How long a code works. */
export const PHONE_CODE_MS = 15 * 60_000;
/** How often the phone asks again while the computer gave no answer. */
export const BRING_AGAIN_MS = 5_000;

export type NewPhoneCodeMessage = Extract<
  FriendMessage,
  {
    kind:
      | "newPhoneClaim"
      | "newPhoneOffer"
      | "newPhoneAgreed"
      | "newPhoneNamed"
      | "newPhoneCodeOff";
  }
>;

type MessageOf<Kind extends NewPhoneCodeMessage["kind"]> = Extract<
  NewPhoneCodeMessage,
  { kind: Kind }
>;

export function isNewPhoneCodeMessage(message: FriendMessage): message is NewPhoneCodeMessage {
  return isNewPhoneCodeKind(message.kind);
}

interface Connected {
  conn: number;
  identity: string;
  isProven: boolean;
}

interface ProvenSender {
  conn: number;
  sender: string;
}

export interface NewPhoneCodePorts {
  ownIdentity(): string;
  /** What this computer calls itself. */
  ownName(): string;
  /** Computer: the phone it gave its word, and what its person calls themselves; undefined on a phone, and when it was shut out. */
  owner(): { person: string; name: string } | undefined;
  /** Justus runs on a computer: that one starts over as somebody's computer (devices/computer-code.ts), and not here. */
  isComputer: boolean;
  startOver: Pick<StartOver, "isAsked" | "ask" | "cancel">;
  /** Whether this device was used before: in an album, or with a computer. Then it is nobody's new phone. */
  isUsed(): boolean;
  digest(text: string): string;
  random(): string;
  sign: DriveStore["signAsIdentity"];
  verify: DriveStore["verifyIdentity"];
  devices: Pick<DeviceMessages, "known" | "put">;
  newPhones: Pick<
    NewPhoneMessages,
    | "all"
    | "answer"
    | "listedBy"
    | "newsBefore"
    | "phoneNow"
    | "put"
    | "questions"
    | "relationTo"
    | "stateOf"
  >;
  meetings(): Meetings;
  /** False when the disk was full. */
  keepMeeting(identity: string, meeting: Meeting): boolean;
  /** Computer: the phone at the other end hears now that it was named, and took nothing before. */
  tellAgain(conn: number): void;
  connections(): Connected[];
  provenIdentity(conn: number): Promise<string | undefined>;
  send(conn: number, message: NewPhoneCodeMessage): boolean;
  serveTopic(topic: string, options: { hasPeer: () => boolean }): void;
  leaveTopic(topic: string): void;
  /** The phone removes the computer that named somebody else's phone. */
  shutOut(options: { identity: string }): Promise<string | undefined>;
  changed(): void;
  now(): number;
  log: P2pLog;
}

export type NewPhoneRefusal = "notOwned" | "used" | "notFound" | "notReplaced" | "notSaved";

interface AnswerOptions {
  phone: string;
  isMine: boolean;
}

interface StartOverChoice {
  isWanted: boolean;
}

export interface NewPhoneCodes {
  start(): void;
  read(): NewPhoneSummary;
  showCode(): NewPhoneRefusal | undefined;
  hideCode(): void;
  /** On the new phone: brings the code to the computer that shows it. */
  bring(code: ComputerCode): NewPhoneRefusal | undefined;
  stopBringing(): void;
  /** On the old phone. A no also shuts out the computer that named the phone. */
  answer(options: AnswerOptions): Promise<NewPhoneRefusal | undefined>;
  /** On a phone that was replaced or refused: whether the next start deletes everything saved on it. */
  startOver(options: StartOverChoice): NewPhoneRefusal | undefined;
  /** Somebody connected, or who stands for whom changed. */
  mayGoOn(): void;
  hear(message: NewPhoneCodeMessage, options: ProvenSender): Promise<void>;
  close(): void;
}

function shownPlace(place: PhoneState): { state: NewPhoneState; endsAt?: number } {
  return { ...place, state: place.state === "out" ? "refused" : place.state };
}

/** `phone`: who came with it first; it works for nobody else then. `named`: signed by both, and saved. */
type OwnCode = ShownComputerCode & { phone?: string; offer?: NewPhoneText; named?: Signed };

/** New phone: what it signed for the code it brings. */
interface Agreed {
  byPhone: Signed;
  /** What the person calls themselves. */
  person: string;
}

function isSameNaming(one: NewPhoneText, two: NewPhoneText): boolean {
  const isSameLine = one.old === two.old && one.computer === two.computer;
  return isSameLine && one.phone === two.phone && one.counter === two.counter;
}

interface ProofOptions {
  secret: string;
  from: string;
  to: string;
}

/** Only who has the code can make it, and it is good for these two devices in this direction only. */
function proofText(options: ProofOptions): string {
  return `justus-new-phone-proof/v1:${options.secret}:${options.from}:${options.to}`;
}

export function createNewPhoneCodes(ports: NewPhoneCodePorts): NewPhoneCodes {
  const { newPhones } = ports;
  const served = new Set<string>();
  let isStarted = false;
  let code: OwnCode | undefined;
  /** The code before: whoever comes too late hears so. */
  let endedCode: OwnCode | undefined;
  let bringing: BringingBack | undefined;
  let agreed: Agreed | undefined;
  let codeTimer: ReturnType<typeof setTimeout> | undefined;
  let bringTimer: ReturnType<typeof setInterval> | undefined;
  let bringEnds: ReturnType<typeof setTimeout> | undefined;
  /** One claim at a time: the first one decides whose the code is. */
  let hearing: Promise<void> = Promise.resolve();

  function topicOf(secret: string): string {
    return ports.digest(`justus-new-phone/v1:${secret}`);
  }

  function isConnected(identity: string): boolean {
    return ports.connections().some((each) => each.isProven && each.identity === identity);
  }

  function serveTopics(): void {
    if (!isStarted) return;
    const topics = new Map<string, () => boolean>();
    // Whoever comes with the code finds this computer: there is nobody to look for.
    if (code) topics.set(topicOf(code.secret), () => true);
    if (endedCode) topics.set(topicOf(endedCode.secret), () => true);
    if (bringing?.state === "reaching") {
      const { secret, computer } = bringing;
      topics.set(topicOf(secret), () => isConnected(computer));
    }
    for (const topic of served) {
      if (topics.has(topic)) continue;
      served.delete(topic);
      ports.leaveTopic(topic);
    }
    for (const [topic, hasPeer] of topics) {
      if (served.has(topic)) continue;
      served.add(topic);
      ports.serveTopic(topic, { hasPeer });
    }
  }

  function changed(): void {
    serveTopics();
    ports.changed();
  }

  function endCode(): void {
    clearTimeout(codeTimer);
    if (code) endedCode = code;
    code = undefined;
  }

  function stopBringing(): void {
    clearInterval(bringTimer);
    clearTimeout(bringEnds);
  }

  function endBringing(state: BringingState): void {
    stopBringing();
    if (bringing) bringing = { ...bringing, state };
    ports.log("newPhone.bringing", { state });
    changed();
  }

  async function claim(secret: string): Promise<void> {
    for (const { conn, identity } of ports.connections()) {
      if (identity !== bringing?.computer) continue;
      if ((await ports.provenIdentity(conn)) !== identity) continue;
      const isWaiting = bringing?.state === "reaching" && bringing.secret === secret;
      if (!isWaiting) return;
      const proof = ports.digest(proofText({ secret, from: ports.ownIdentity(), to: identity }));
      ports.send(conn, { kind: "newPhoneClaim", topic: topicOf(secret), proof });
    }
  }

  function claimSoon(): void {
    if (bringing?.state !== "reaching") return;
    void claim(bringing.secret).catch((error: unknown) => {
      ports.log("error", { where: "newPhone.claim", err: String(error) });
    });
  }

  interface OfferOptions {
    phone: string;
    person: string;
  }

  /** Computer: the text both would sign. */
  function offerFor(options: OfferOptions): NewPhoneText {
    const { phone, person } = options;
    const computer = ports.ownIdentity();
    const known = namingOf(phone)?.said;
    // The phone agreed before and never heard that it was named: a second naming would make it wait again.
    const isIn = newPhones.stateOf(phone)?.state !== "out";
    if (known?.computer === computer && isIn) return known;
    // This computer can still be the old phone's while a new one took its place already.
    const old = newPhones.phoneNow(person);
    // By the clock: this computer can have named more than it still knows, and no counter may come again.
    const counter = Math.max(nextNamingCounter(newPhones.all(), { computer, old }), ports.now());
    return { v: 1, old, phone, computer, counter };
  }

  /** What the messages about one code start with. */
  interface Answer {
    topic: string;
    proof: string;
  }

  interface SendOfferOptions extends OfferOptions {
    conn: number;
    name: string;
    answer: Answer;
  }

  /** Computer: a phone that asks again gets the same text. Nothing is signed before the phone agreed. */
  function sendOffer(asked: OwnCode, options: SendOfferOptions): void {
    const { phone, person, conn, name, answer } = options;
    asked.offer ??= offerFor({ phone, person });
    const { offer: text } = asked;
    const devices = bundleOf(ports.devices.known(), { person: newPhones.listedBy(text.old) });
    if (devices === undefined || !isStarted) return;
    const before = newPhones.newsBefore(text.old);
    const meeting = ports.meetings()[phone]?.secret ?? ports.random();
    // The phone asks again until there is space.
    if (!ports.keepMeeting(phone, { secret: meeting, isNewPhone: true })) return;
    ports.send(conn, { kind: "newPhoneOffer", ...answer, text, devices, before, meeting, name });
  }

  /** Computer: the phone agreed, so this computer signs too. Undefined when it did not, or the disk was full. */
  async function nameFor(
    asked: OwnCode,
    message: MessageOf<"newPhoneAgreed">,
  ): Promise<Signed | undefined> {
    const { byPhone } = message;
    const { offer } = asked;
    const said = readNewPhone(byPhone, { verify: ports.verify, signer: "phone" });
    const isAsOffered = offer !== undefined && said !== undefined && isSameNaming(said, offer);
    if (!isAsOffered) return undefined;
    const [error, named] = await writeNewPhone(ports.sign, offer);
    if (error) {
      ports.log("error", { where: "newPhone.name", err: String(error) });
      return undefined;
    }
    // The person can have hidden the code meanwhile.
    if (!isStarted || asked !== code) return undefined;
    // Before the phone gets it: else it could keep it, and use it on a day nobody looks.
    const news = { byComputer: named, byPhone, answers: [] };
    if (!newPhones.put(news, { mustSave: true })) return undefined;
    asked.named = named;
    ports.log("newPhone.named", { phone: short(offer.phone) });
    endCode();
    changed();
    return named;
  }

  /** Computer: a phone came with a code, or agrees. */
  async function hearPhone(
    message: MessageOf<"newPhoneClaim" | "newPhoneAgreed">,
    from: ProvenSender,
  ): Promise<void> {
    const { conn, sender } = from;
    const { topic } = message;
    const own = ports.ownIdentity();
    const asked = [code, endedCode].find((each) => each && topicOf(each.secret) === topic);
    if (asked === undefined) return;
    const { secret } = asked;
    if (message.proof !== ports.digest(proofText({ secret, from: sender, to: own }))) return;
    const answer = { topic, proof: ports.digest(proofText({ secret, from: own, to: sender })) };
    const owner = ports.owner();
    const isTaken = asked.phone !== undefined && asked.phone !== sender;
    // Who was named before the end can have missed it. An offer ends with the code.
    const isOver = asked.named === undefined && (asked !== code || ports.now() >= asked.endsAt);
    if (owner === undefined || isTaken || isOver) {
      const why = isOver && !isTaken ? "tooOld" : "used";
      ports.send(conn, { kind: "newPhoneCodeOff", ...answer, why });
      return;
    }
    asked.phone = sender;
    let { named } = asked;
    if (named === undefined && message.kind === "newPhoneClaim") {
      sendOffer(asked, { ...owner, phone: sender, conn, answer });
      return;
    }
    if (message.kind === "newPhoneAgreed") named ??= await nameFor(asked, message);
    if (named === undefined) return;
    ports.send(conn, { kind: "newPhoneNamed", ...answer, named });
    ports.tellAgain(conn);
  }

  interface OfferedByOptions {
    said: NewPhoneText;
    sender: string;
  }

  function isForThisPhone(options: OfferedByOptions): boolean {
    const { said, sender } = options;
    const isMeant = said.phone === ports.ownIdentity() && said.computer === sender;
    const relation = newPhones.relationTo({ person: said.old, identity: sender });
    return isMeant && relation === "computer";
  }

  interface OfferedOptions {
    asked: BringingBack;
    conn: number;
  }

  /** New phone: the computer says how it would name it. */
  async function hearOffer(
    message: MessageOf<"newPhoneOffer">,
    options: OfferedOptions,
  ): Promise<void> {
    const { asked, conn } = options;
    const { computer, secret } = asked;
    if (ports.isUsed()) return endBringing("notNew");
    const { topic, text, devices, before, meeting, name } = message;
    ports.devices.put(devices);
    for (const news of before) newPhones.put(news);
    if (!isForThisPhone({ said: text, sender: computer })) return endBringing("failed");
    // Before it agrees: without it the two would never meet again.
    const isKept = ports.keepMeeting(computer, { secret: meeting, name: asked.name });
    if (!isKept) return endBringing("failed");
    const [error, byPhone] = await writeNewPhone(ports.sign, text);
    if (bringing !== asked) return;
    if (error) return endBringing("failed");
    agreed = { byPhone, person: name };
    const proof = ports.digest(proofText({ secret, from: ports.ownIdentity(), to: computer }));
    ports.send(conn, { kind: "newPhoneAgreed", topic, proof, byPhone });
  }

  /** New phone: the computer signed what this phone agreed to. */
  function hearNamed(message: MessageOf<"newPhoneNamed">, asked: BringingBack): void {
    const { named } = message;
    if (agreed === undefined || named.text !== agreed.byPhone.text) return;
    if (!readNewPhone(named, { verify: ports.verify, signer: "computer" })) return;
    const { byPhone, person } = agreed;
    const news = { byComputer: named, byPhone, answers: [] };
    if (!newPhones.put(news, { mustSave: true })) return endBringing("failed");
    bringing = { ...asked, person };
    endBringing("came");
  }

  /** New phone: the computer answers, or says why not. */
  async function hearComputer(
    message: MessageOf<"newPhoneOffer" | "newPhoneNamed" | "newPhoneCodeOff">,
    from: ProvenSender,
  ): Promise<void> {
    const { conn, sender } = from;
    const asked = bringing;
    if (asked?.state !== "reaching" || sender !== asked.computer) return;
    const { secret } = asked;
    const proof = ports.digest(proofText({ secret, from: sender, to: ports.ownIdentity() }));
    if (message.topic !== topicOf(secret) || message.proof !== proof) return;
    if (message.kind === "newPhoneCodeOff") return endBringing(message.why);
    if (message.kind === "newPhoneNamed") return hearNamed(message, asked);
    await hearOffer(message, { asked, conn });
  }

  function namingOf(phone: string): NewPhone | undefined {
    const namings = newPhones.all().filter(({ said }) => said.phone === phone);
    return namings.toSorted((one, two) => two.said.counter - one.said.counter)[0];
  }

  function ownNaming(): NewPhoneSummary["cameBack"] {
    const own = ports.ownIdentity();
    const place = newPhones.stateOf(own);
    const computer = namingOf(own)?.said.computer;
    // Once another phone took its place, that is all there is to say.
    const isShown = place !== undefined && computer !== undefined && !isMoved();
    if (!isShown) return undefined;
    return { computer: ports.meetings()[computer]?.name ?? "", ...shownPlace(place) };
  }

  /** On the computer: the last phone it named. */
  function lastNamed(): NewPhoneSummary["named"] {
    const own = ports.ownIdentity();
    const namings = newPhones.all().filter(({ said }) => said.computer === own);
    const [last] = namings.toSorted((one, two) => two.said.counter - one.said.counter);
    if (last === undefined) return undefined;
    const { phone } = last.said;
    const place = newPhones.stateOf(phone);
    return place && { ...shownPlace(place), isOnline: isConnected(phone) };
  }

  function questions(): NewPhoneSummary["questions"] {
    return newPhones.questions().map(({ said }) => {
      const { phone, computer } = said;
      const names = bundleNames(said.old);
      const place = newPhones.stateOf(phone);
      const isWaiting = place?.state === "waiting";
      return {
        phone,
        computer: names.get(computer) ?? "",
        isFollowed: !isWaiting,
        ...(place?.endsAt === undefined ? {} : { endsAt: place.endsAt }),
      };
    });
  }

  function isMoved(): boolean {
    const own = ports.ownIdentity();
    return newPhones.phoneNow(own) !== own;
  }

  /** A computer with a person starts over as their computer. One that somebody used as their phone does it as a phone. */
  function isOfPerson(): boolean {
    return ports.isComputer && ports.owner() !== undefined;
  }

  /** Whether nobody counts on this phone any more: another one took its place, or the old phone refused it. */
  function mayStartOver(): boolean {
    return isMoved() || newPhones.stateOf(ports.ownIdentity())?.state === "out";
  }

  function isStartingOver(): boolean {
    return !isOfPerson() && ports.startOver.isAsked();
  }

  /** False when what is saved here can still go at the next start. */
  function cancelStartOver(): boolean {
    try {
      if (isStartingOver()) ports.startOver.cancel();
      return true;
    } catch (error: unknown) {
      ports.log("error", { where: "newPhone.startOver", err: String(error) });
      return false;
    }
  }

  /** The next start only sees that somebody asked, so that must be gone as soon as this is the person's phone again. */
  function keepWhatCounts(): void {
    if (isStarted && isStartingOver() && !mayStartOver()) cancelStartOver();
  }

  /** What the person called their computers. */
  function bundleNames(person: string): Map<string, string> {
    const lists = ports.devices.known()[newPhones.listedBy(person)]?.lists ?? [];
    return new Map(
      lists.flatMap(({ said }) =>
        said.computers.map((each) => [each.identity, each.name] as const),
      ),
    );
  }

  return {
    start() {
      isStarted = true;
      keepWhatCounts();
      serveTopics();
    },
    read() {
      const cameBack = ownNaming();
      const named = lastNamed();
      const {
        phone: _phone,
        offer: _offer,
        named: _named,
        ...shown
      } = code ?? { phone: undefined };
      return {
        questions: questions(),
        ...(isMoved() ? { isMoved: true } : {}),
        ...(cameBack ? { cameBack } : {}),
        ...(named ? { named } : {}),
        ...(bringing ? { bringing } : {}),
        ...("secret" in shown ? { code: shown } : {}),
        ...(isStartingOver() ? { willStartOver: true } : {}),
      };
    },
    showCode() {
      if (ports.owner() === undefined) return "notOwned";
      endCode();
      const endsAt = ports.now() + PHONE_CODE_MS;
      const computer = ports.ownIdentity();
      code = { secret: ports.random(), computer, name: ports.ownName(), endsAt };
      codeTimer = setTimeout(() => {
        endCode();
        changed();
      }, PHONE_CODE_MS);
      changed();
      return undefined;
    },
    hideCode() {
      endCode();
      changed();
    },
    bring(asked) {
      if (ports.isUsed()) return "used";
      stopBringing();
      agreed = undefined;
      bringing = { ...asked, state: "reaching" };
      bringTimer = setInterval(claimSoon, BRING_AGAIN_MS);
      // The code ran out by now, whenever it was made.
      bringEnds = setTimeout(() => endBringing("tooOld"), PHONE_CODE_MS);
      changed();
      claimSoon();
      return undefined;
    },
    stopBringing() {
      stopBringing();
      bringing = undefined;
      changed();
    },
    async answer({ phone, isMine }) {
      const naming = namingOf(phone);
      if (naming === undefined) return "notFound";
      // Before the no is saved: Justus can end between the two, and who says no keeps this phone.
      if (!isMine && !cancelStartOver()) return "notSaved";
      const failed = await newPhones.answer({ phone, answer: isMine ? "yes" : "no" });
      if (failed === "unknown") return "notFound";
      if (failed === "notSaved") return "notSaved";
      // Whoever brought in a stranger's phone has the computer.
      const { computer } = naming.said;
      const refused = isMine ? undefined : await ports.shutOut({ identity: computer });
      return refused === "notSaved" ? "notSaved" : undefined;
    },
    startOver({ isWanted }) {
      if (isOfPerson() || (isWanted && !mayStartOver())) return "notReplaced";
      if (isWanted) {
        try {
          ports.startOver.ask();
        } catch (error: unknown) {
          ports.log("error", { where: "newPhone.startOver", err: String(error) });
          return "notSaved";
        }
      } else if (!cancelStartOver()) return "notSaved";
      changed();
      return undefined;
    },
    mayGoOn() {
      keepWhatCounts();
      changed();
      claimSoon();
    },
    hear(message, from) {
      const run = hearing.then(() => {
        const { kind } = message;
        return kind === "newPhoneClaim" || kind === "newPhoneAgreed"
          ? hearPhone(message, from)
          : hearComputer(message, from);
      });
      hearing = run.catch(() => undefined);
      return run;
    },
    close() {
      isStarted = false;
      clearTimeout(codeTimer);
      stopBringing();
    },
  };
}
