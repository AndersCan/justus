import { Either } from "@mantaq/utils";
import { askForFormatMachine, type MadeOffer, type OfferCheck } from "./ask-for-format-machine.ts";
import type { AskState, FormatAskerDeps, MadeFile, WantOptions } from "./format-asker.ts";
import {
  type FormatMade,
  type FormatNo,
  photoOfMadePath,
  type WantedFormat,
} from "./format-messages.ts";
import { NO_HOLDS_MS } from "./format-noes.ts";
import { type PhoneTurn, startPhoneTurn } from "./format-turn.ts";
import { createGrowingPauses } from "./growing-pauses.ts";
import { photoKeyOf } from "./made-files.ts";
import type { OriginalRef } from "./open-original.ts";

/** An ask that waits for its answer. */
export interface SentAsk {
  /** The identity it went to. */
  phone: string;
  answered(message: FormatMade | FormatNo): void;
}

export type JoinOptions = Pick<WantOptions, "isWanted" | "mayTake">;

export interface PhotoAsk {
  /** Resolves with the JPEG, or with undefined once `isWanted` is false. */
  join(options: JoinOptions): Promise<MadeFile | undefined>;
  /** A phone that was silent answers again, for whatever photo. */
  phoneAnswers(phone: string): void;
}

export interface PhotoAskOptions {
  deps: FormatAskerDeps;
  format: WantedFormat;
  /** By ask id. */
  sent: Map<string, SentAsk>;
  onEnd(): void;
}

interface Answer {
  message: FormatMade | FormatNo;
}

interface Viewer extends JoinOptions {
  resolve(file: MadeFile | undefined): void;
}

/** How the machine calls this phone. The others go by their identity. */
const OWN_PHONE = "this phone";
const LOOK_EVERY_MS = 1_000;

/** Runs one `askForFormatMachine`: gives it the phones that come and go, and does what it asks. */
export function startPhotoAsk(photo: OriginalRef, options: PhotoAskOptions): PhotoAsk {
  const { deps, format, sent, onEnd } = options;
  const { clock, refusals, noes, silent } = deps;
  const viewers = new Set<Viewer>();
  /** The connection of each phone that can be asked. */
  const connected = new Map<string, number>();
  const offers = new Map<PhoneTurn, FormatMade>();
  let turn: PhoneTurn | undefined;
  let got: MadeFile | undefined;
  let shown: AskState | undefined;
  const pauses = createGrowingPauses({
    clock,
    onOver(phone) {
      // While another phone has its turn a silent one stays out of the row: two of them would take turns for ever.
      const isStillSilent = turn !== undefined && msLeftOfSilence(phone) > 0;
      if (isStillSilent) pauses.start(phone);
      else actor.send({ type: "pauseOver", payload: { phone } });
    },
  });

  function pairOf(phone: string): string {
    return `${phone}/${photoKeyOf(photo)}`;
  }

  function findWilling(): Map<string, number> {
    const willing = new Map<string, number>();
    for (const { conn, identity, mayAdd } of deps.makers(photo)) {
      if (!mayAdd || refusals.has(pairOf(identity))) continue;
      const isKnown = connected.get(identity) === conn;
      if (isKnown || !willing.has(identity)) willing.set(identity, conn);
    }
    return willing;
  }

  /**
   * The same on every phone, so that two that ask at once mostly ask the same one. First the phone of whoever added
   * the photo: nobody can check here that a JPEG shows the same picture, and theirs shows what they chose to add.
   */
  function inSharedOrder(phones: readonly string[]): string[] {
    const adder = deps.makers(photo).find(({ isAdder }) => isAdder)?.identity;
    const hashed = phones.map((phone) => ({
      phone,
      hash: phone === adder ? "" : deps.hash(photo.id + phone),
    }));
    return hashed
      .toSorted((one, other) => (one.hash < other.hash ? -1 : 1))
      .map(({ phone }) => phone);
  }

  function msLeftOfNo(phone: string): number {
    return noes.msLeft(pairOf(phone), { conn: connected.get(phone) ?? 0 });
  }

  function msLeftOfSilence(phone: string): number {
    return silent.msLeft(phone, { conn: connected.get(phone) ?? 0 });
  }

  /** Whether its `no` still holds, or it was silent lately. Then it is asked once that is over. */
  function waitsForPause(phone: string): boolean {
    const msLeft = Math.max(msLeftOfNo(phone), msLeftOfSilence(phone));
    if (msLeft > 0) pauses.start(phone, { ms: msLeft });
    return msLeft > 0;
  }

  function phoneAnswers(phone: string): void {
    if (!pauses.isRunning(phone) || msLeftOfNo(phone) > 0) return;
    pauses.forget(phone);
    actor.send({ type: "pauseOver", payload: { phone } });
  }

  function refused(phone: string, answer: Pick<FormatNo, "why">): void {
    const { why } = answer;
    if (why === "cannot") refusals.add(pairOf(phone));
    if (why === "no") {
      noes.add(pairOf(phone), { conn: connected.get(phone) ?? 0 });
      pauses.start(phone, { ms: NO_HOLDS_MS });
    }
    actor.send({ type: "phoneRefused", payload: { phone, why } });
  }

  async function askThisPhone(): Promise<void> {
    const made = await deps.convertHere(photo).catch(() => "later" as const);
    if (typeof made === "string") {
      refused(OWN_PHONE, { why: made });
      return;
    }
    got = made;
    actor.send({ type: "jpegMade", payload: { phone: OWN_PHONE, path: made.path } });
  }

  function answered(asked: PhoneTurn, answer: Answer): void {
    const { phone } = asked;
    const { message } = answer;
    if (message.kind === "formatNo") {
      refused(phone, message);
      return;
    }
    const { path } = message;
    if (photoOfMadePath(path) !== photo.id) {
      refused(phone, { why: "cannot" });
      return;
    }
    offers.set(asked, message);
    actor.send({ type: "jpegMade", payload: { phone, path } });
  }

  function askOtherPhone(asked: PhoneTurn): void {
    const { phone } = asked;
    const conn = connected.get(phone);
    const sending = Either.from(() => {
      if (conn === undefined) return false;
      const ask = deps.newAskId();
      const keys = deps.discoveryKeysOf(photo);
      sent.set(ask, { phone, answered: (message) => answered(asked, { message }) });
      void asked.ended.then(() => sent.delete(ask));
      return deps.send(conn, { kind: "formatAsk", ask, ...keys, photo: photo.id, want: format });
    });
    if (Either.getRight(sending) === true) return;
    // Later, because the machine is still on its way to the state that asks.
    queueMicrotask(() => {
      if (!asked.isOver()) actor.send({ type: "phoneLeft", payload: { phone } });
    });
  }

  async function takeOffer(asked: PhoneTurn, offer: FormatMade): Promise<OfferCheck> {
    const isTakeable = [...viewers].some(({ mayTake }) => mayTake?.(offer.bytes) !== false);
    if (!isTakeable) return "lost";
    const { phone: identity } = asked;
    const wish = { identity, isWanted: () => !asked.isOver() };
    const taken = await deps.takeMade(photo, { ...offer, ...wish });
    if (taken === "refused") refusals.add(pairOf(identity));
    if (typeof taken === "string") return taken;
    // Also when its time is over by now: it is a good file, and the next ask finds it.
    await deps.madeFiles.keep(photo, { file: taken, isOwn: false, isForPage: true });
    got = taken;
    return "accepted";
  }

  /** This phone checked its own file before it kept it. */
  function checkFile(made: MadeOffer): Promise<OfferCheck> {
    if (made.phone === OWN_PHONE) return Promise.resolve("accepted");
    const offer = turn === undefined ? undefined : offers.get(turn);
    if (turn === undefined || offer === undefined) return Promise.resolve("lost");
    const tooLate = turn.ended.then((): OfferCheck => "lost");
    return Promise.race([takeOffer(turn, offer), tooLate]);
  }

  /** The phone made nothing that could be used. Unless it cannot, it gets another turn after a pause. */
  function endTurn(): void {
    if (turn === undefined) return;
    const { phone } = turn;
    const conn = connected.get(phone);
    const isSilent = turn.isTimeUp() && !offers.has(turn);
    if (isSilent && conn !== undefined) silent.add(phone, { conn });
    turn.end();
    turn = undefined;
    const isHere = phone === OWN_PHONE || conn !== undefined;
    if (isHere && !refusals.has(pairOf(phone))) pauses.start(phone);
  }

  function askPhone(phone: string): void {
    endTurn();
    turn = startPhoneTurn(phone, { clock });
    if (phone === OWN_PHONE) void askThisPhone();
    else askOtherPhone(turn);
  }

  function updatePhones(): void {
    const willing = findWilling();
    const before = [...connected];
    const gone = before.filter(([phone, conn]) => willing.get(phone) !== conn);
    for (const [phone] of gone) {
      connected.delete(phone);
      pauses.forget(phone);
    }
    const added = inSharedOrder([...willing.keys()].filter((phone) => !connected.has(phone)));
    for (const [phone] of gone) {
      if (turn?.phone === phone) turn.end();
      actor.send({ type: "phoneLeft", payload: { phone } });
    }
    for (const phone of added) {
      connected.set(phone, willing.get(phone) ?? 0);
      if (!waitsForPause(phone)) actor.send({ type: "phoneConnected", payload: { phone } });
    }
  }

  function dropUnwanted(): void {
    for (const viewer of viewers) {
      if (viewer.isWanted()) continue;
      viewers.delete(viewer);
      viewer.resolve(undefined);
    }
    if (viewers.size === 0) actor.send({ type: "closePhoto" });
  }

  function end(file: MadeFile | undefined): void {
    turn?.end();
    pauses.close();
    stopListening();
    clock.clearInterval(looking);
    onEnd();
    for (const viewer of viewers) viewer.resolve(file);
    viewers.clear();
  }

  function show(state: AskState): void {
    if (state === shown) return;
    shown = state;
    deps.onState(photo, state);
  }

  function followState(): void {
    switch (actor.state.name) {
      case "askingPhone":
      case "checkingFile":
        // This phone makes its own JPEG without a word: what the page says is about other phones.
        if (turn?.phone !== OWN_PHONE) show("waiting");
        return;
      case "waitingForPhone":
        endTurn();
        show([...connected.keys()].some((phone) => pauses.isRunning(phone)) ? "later" : "nobody");
        return;
      case "gotJpeg":
        end(got);
        return;
      default:
        end(undefined);
    }
  }

  for (const [phone, conn] of findWilling()) connected.set(phone, conn);
  const others = inSharedOrder([...connected.keys()].filter((phone) => !waitsForPause(phone)));
  const phones = refusals.has(pairOf(OWN_PHONE)) ? others : [OWN_PHONE, ...others];
  const actor = askForFormatMachine.create({ clock, port: { askPhone, checkFile }, phones });
  const stopListening = deps.onPhonesChanged(updatePhones);
  const looking = clock.setInterval(LOOK_EVERY_MS, { cb: dropUnwanted });
  actor.on("change", { fn: followState });
  followState();

  return {
    join: (options) => new Promise((resolve) => viewers.add({ ...options, resolve })),
    phoneAnswers,
  };
}
