import { html, nothing, svg, type SVGTemplateResult, type TemplateResult } from "lit-html";
import type { ComputerProgress, Peer, PeerLink } from "@justus/core";
import type { PeerSpeed } from "../../machines/peers/peer-speeds";
import { copy } from "../../copy/copy";
import { initialsOf } from "../../utils/avatar";
import { drawnFace } from "../badges/drawn-face";
import { brokenLine } from "./broken-line";
import { FACE_RADIUS, type Point } from "./field-layout";
import { statusWords, troubleWords, type TroubleWords } from "./peer-words";
import type { Reach, ReachStep, Side, Trouble } from "./where-it-broke";
import { REACH_STEPS, reachOf } from "./where-it-broke";
import { supportButton } from "../support/support-sheet";

export interface PeerBodyOptions {
  /** From {@link peerName}. */
  name: string;
  isOnline: boolean;
  speed: PeerSpeed | undefined;
  /** A computer of this person, not a friend: its help says Justus must be open on it. */
  isOwnComputer: boolean;
  /** This phone is known to be on mobile data. */
  isOnMobileData: boolean;
  /** Opens the Contact support sheet, about this peer. */
  askSupport: () => void;
  /** What is left to save on this computer of the person's, as it says; undefined for anybody else or while unknown. */
  saves?: ComputerProgress | undefined;
}

/** The line runs between these two ends, the same as in the field. */
const START: Point = { x: 19, y: 22 };
const END: Point = { x: 281, y: 22 };

const STEP_WORDS: Record<ReachStep, (name: string) => string> = {
  online: () => copy("peers.step_online"),
  found: (name) => copy("peers.step_found", { name }),
  answers: (name) => copy("peers.step_answers", { name }),
  linked: () => copy("peers.step_linked"),
};

type StepState = "done" | "stopped" | "waiting";

const STATE_WORDS: Record<StepState, () => string> = {
  done: () => copy("peers.step_done"),
  stopped: () => copy("peers.step_stopped"),
  waiting: () => copy("peers.step_not_yet"),
};

const MARKS: Record<StepState, string> = { done: "✓", stopped: "✕", waiting: "○" };
const STEP_LOOKS: Record<StepState, string> = {
  done: "",
  stopped: "font-semibold text-danger-fg",
  waiting: "text-muted",
};

interface SideLineOptions {
  side: Side | undefined;
  name: string;
}

interface SideWord {
  side: Side;
  text: string;
}

interface SideItemOptions {
  word: SideWord;
  broken: Side;
}

interface StatusPartOptions {
  name: string;
  speed: PeerSpeed | undefined;
  saves: ComputerProgress | undefined;
  isOwnComputer: boolean;
  isOnMobileData: boolean;
}

interface SupportPartOptions {
  askSupport: () => void;
}

interface StepListOptions {
  reach: Reach;
  name: string;
}

interface StepStateOptions {
  index: number;
  reach: Reach;
}

interface StepItemOptions {
  index: number;
  reach: Reach;
  name: string;
}

interface DrawingOptions {
  reach: Reach;
  state: PeerLink["state"];
  name: string;
  isOwnComputer: boolean;
  isPhone: boolean;
}

/** The line between the two ends: open, trying, broken, or nothing while looking. */
function linePart(reach: Reach): SVGTemplateResult | typeof nothing {
  if (reach.done === 4) return plainLine("peer-line-open");
  if (reach.isTrying && reach.done >= 2) return plainLine("peer-line-trying");
  if (reach.trouble !== undefined && !reach.isTrying) {
    return brokenLine(START, { to: END, side: reach.side });
  }
  return nothing;
}

function plainLine(className: string): SVGTemplateResult {
  return svg`<line
    class=${className}
    x1=${START.x}
    y1=${START.y}
    x2=${END.x}
    y2=${END.y}
    stroke-width="2"
  ></line>`;
}

/** The drawing: you on the left, them on the right, the line between, as in the field. */
function drawing(options: DrawingOptions): TemplateResult {
  const { reach } = options;
  // What stops on this phone's side is nothing of theirs, so their face is not red for it.
  const state = reach.side === "yours" ? "looking" : options.state;
  const face = drawnFace({
    x: END.x,
    y: END.y,
    radius: FACE_RADIUS,
    state,
    isComputer: options.isOwnComputer,
    isPhone: options.isPhone,
    initials: initialsOf(options.name),
  });
  return html`<svg class="peer-drawing mt-4" viewBox="0 0 300 44" aria-hidden="true">
    ${linePart(reach)}
    <circle
      class="peer-you-face"
      cx=${START.x}
      cy=${START.y}
      r=${FACE_RADIUS}
    />
    <text class="peer-you-text" x=${START.x} y=${START.y}>${copy("peers.you")}</text>
    ${face}
  </svg>`;
}

function sideWordList(name: string): SideWord[] {
  return [
    { side: "yours", text: copy("peers.your_side") },
    { side: "between", text: copy("peers.in_between") },
    { side: "theirs", text: copy("peers.their_side", { name }) },
  ];
}

/** Each word stands under its part of the line. */
const SIDE_PLACE: Record<Side, string> = {
  yours: "",
  between: "text-center",
  theirs: "text-right",
};

function sideItem(options: SideItemOptions): TemplateResult {
  const { side, text } = options.word;
  const place = SIDE_PLACE[side];
  if (side === options.broken) {
    return html`<span class="${place} text-danger-fg font-semibold" data-broke>${text}</span>`;
  }
  return html`<span class="${place} text-muted">${text}</span>`;
}

/** The three sides in a row, with the side of the trouble marked; nothing without a side. */
function sideLine(options: SideLineOptions): TemplateResult | typeof nothing {
  if (options.side === undefined) return nothing;
  const broken = options.side;
  const sideCells = sideWordList(options.name).map((word) => sideItem({ word, broken }));
  return html`<p class="mt-3 grid grid-cols-3 gap-2 text-sm wrap-anywhere">${sideCells}</p>`;
}

function troubleCard(words: TroubleWords): TemplateResult {
  return html`<p class="mt-4 text-sm font-semibold">${words.what}</p>
    <p class="mt-1 text-sm">${words.help}</p>`;
}

/** What happened and what helps when there is a trouble; the status line otherwise. */
function statusPart(reach: Reach, options: StatusPartOptions): TemplateResult {
  const words = troubleWords(reach, {
    name: options.name,
    isOwnComputer: options.isOwnComputer,
    isOnMobileData: options.isOnMobileData,
  });
  if (words === undefined) {
    const words = statusWords(reach, { speed: options.speed, saves: options.saves });
    return html`<p class="mt-4 text-sm font-semibold">${words}</p>`;
  }
  return troubleCard(words);
}

function stepState(options: StepStateOptions): StepState {
  if (options.index < options.reach.done) return "done";
  const isAtTrouble = options.index === options.reach.done;
  // Without a side nothing says at which step it stopped.
  const isStopped = isAtTrouble && options.reach.side !== undefined && !options.reach.isTrying;
  return isStopped ? "stopped" : "waiting";
}

function stepItem(step: ReachStep, options: StepItemOptions): TemplateResult {
  const state = stepState({ index: options.index, reach: options.reach });
  return html`<li class="flex items-center gap-2 text-sm ${STEP_LOOKS[state]}" data-step=${state}>
    <span class="w-4 text-center" aria-hidden="true">${MARKS[state]}</span>
    <span>${STEP_WORDS[step](options.name)}</span>
    <span class="sr-only">${STATE_WORDS[state]()}</span>
  </li>`;
}

/** The four steps to reach the peer, each marked done, stopped or waiting. */
function stepList(options: StepListOptions): TemplateResult {
  const stepRows = REACH_STEPS.map((step, index) =>
    stepItem(step, { index, reach: options.reach, name: options.name }),
  );
  return html`<ol class="mt-4 space-y-2">${stepRows}</ol>`;
}

/** Connected: the album names, if any. Not connected: the steps. */
function belowPart(peer: Peer, options: StepListOptions): TemplateResult | typeof nothing {
  if (options.reach.done !== 4) return stepList(options);
  if (peer.albums.length === 0) return nothing;
  return html`<p class="mt-4 text-sm text-muted">${peer.albums.join(", ")}</p>`;
}

/** What can last although both have Justus open. The others end once it is open, or this phone has internet again. */
const NEEDS_SUPPORT: ReadonlySet<Trouble> = new Set(["blocked", "unclear"]);

/** The way to support, where following the help may not be enough; nothing otherwise. */
function supportPart(reach: Reach, options: SupportPartOptions): TemplateResult | typeof nothing {
  if (reach.trouble === undefined || !NEEDS_SUPPORT.has(reach.trouble)) return nothing;
  return html`<div class="mt-4">${supportButton({ open: options.askSupport })}</div>`;
}

/**
 * What the sheet of one peer shows under its title: the line to them, and on whose side it broke. Then what happened and
 * what helps, and each step on the way to them. For somebody connected it is the line, the speed and the albums.
 */
export function peerBody(peer: Peer, options: PeerBodyOptions): TemplateResult {
  const reach = reachOf(peer.link, { isOnline: options.isOnline });
  const ends = drawing({
    reach,
    state: peer.link.state,
    name: options.name,
    isOwnComputer: options.isOwnComputer,
    isPhone: peer.isPhone === true,
  });
  return html`${ends}
    ${sideLine({ side: reach.side, name: options.name })}
    ${statusPart(reach, {
      name: options.name,
      speed: options.speed,
      saves: options.saves,
      isOwnComputer: options.isOwnComputer,
      isOnMobileData: options.isOnMobileData,
    })}
    ${belowPart(peer, { reach, name: options.name })} ${supportPart(reach, options)}`;
}
