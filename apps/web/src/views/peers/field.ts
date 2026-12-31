import { html, nothing, svg, type SVGTemplateResult, type TemplateResult } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import type { PeerSpeed } from "../../machines/peers/peer-speeds";
import { connectedIn, type ShownPeer } from "../../machines/peers/own-computers";
import { copy } from "../../copy/copy";
import { initialsOf } from "../../utils/avatar";
import { speedMegabytes } from "../../utils/speed-words";
import "./peers.css";
import { brokenLine } from "./broken-line";
import {
  FACE_RADIUS,
  FIELD_HEIGHT,
  FIELD_WIDTH,
  fieldOf,
  type NodeDot,
  type PeerSpot,
  type Point,
  type ShownReport,
} from "./field-layout";
import { peerName } from "./peer-words";
import { reachOf } from "./where-it-broke";

export interface FieldOptions {
  friends: Readonly<Record<string, string>>;
  speeds: ReadonlyMap<string, PeerSpeed>;
  /** Opens somebody's sheet. */
  open: (id: string) => void;
}

/**
 * The drawing on top of the page: this phone in the middle, the peers that are drawn around it, and on the outer ring
 * every computer it knows. A line to each drawn peer shows how far it got; an open one is wider and its dashes run while
 * data moves. A peer not drawn is only in the list below, which screen readers read instead.
 */
export function peerField(report: ShownReport, options: FieldOptions): TemplateResult {
  const field = fieldOf(report);
  const spotOptions: SpotOptions = { ...options, you: field.you, isOnline: report.isOnline };
  const spotParts = repeat(
    field.spots,
    ({ peer }) => peer.id,
    (spot) => spotPart(spot, spotOptions),
  );
  return html`<svg class="peer-drawing peer-field" viewBox="0 0 ${FIELD_WIDTH} ${FIELD_HEIGHT}" aria-hidden="true">
    ${repeat(field.dots, nodeOf, dotPart)}
    ${spotParts}
    ${youPart(field.you)}
  </svg>`;
}

/** Radius of a dot at rest; the CSS makes a lit one bigger. */
const DOT_RADIUS = 2.2;
/** A touch target of 44px across, also where the page is 320px wide. */
const HIT_RADIUS = 28;
/** Distance from a face's centre down to its name. */
const NAME_BELOW = 30;
/** The longest name drawn in full, in letters. */
const NAME_LETTERS = 10;
/** An open line is this wide, plus the faster direction in MB/s: wider than its moving marks, so it stays solid. */
const OPEN_WIDTH = 4;
/** An open line is never wider than this. */
const MOST_OPEN_WIDTH = 9;
/**
 * Below this many bytes a second the speed is keep-alive chatter, not a transfer, so an open line shows no moving
 * dashes for it.
 */
const MOVING_BYTES_PER_SECOND = 20_000;
const NO_SPEED: PeerSpeed = { received: 0, sent: 0 };

interface SpotOptions extends FieldOptions {
  you: Point;
  isOnline: boolean;
}

interface FlowOptions {
  you: Point;
  speed: PeerSpeed;
}

interface LineOptions {
  end: Point;
  className: string;
  width: number;
}

type LinePart = SVGTemplateResult | typeof nothing;

function nodeOf(dot: NodeDot): string {
  return dot.node;
}

function dotClassOf(dot: NodeDot): string {
  if (dot.isLit) return "peer-dot peer-dot-lit";
  return "peer-dot";
}

function dotPart(dot: NodeDot): SVGTemplateResult {
  const className = dotClassOf(dot);
  return svg`<circle
    class=${className}
    cx=${dot.x}
    cy=${dot.y}
    r=${DOT_RADIUS}
  />`;
}

/** A straight line from `start` to `options.end`, with the class and width given. */
function lineFrom(start: Point, options: LineOptions): SVGTemplateResult {
  return svg`<line
    class=${options.className}
    x1=${start.x}
    y1=${start.y}
    x2=${options.end.x}
    y2=${options.end.y}
    stroke-width=${options.width}
  />`;
}

function fastestOf(speed: PeerSpeed): number {
  return Math.max(speed.received, speed.sent);
}

function flowClassOf(speed: PeerSpeed): string {
  if (speed.sent > speed.received) return "peer-line-flow peer-line-flow-out";
  return "peer-line-flow";
}

/** The dashes on top of an open line; none while the speed is below `MOVING_BYTES_PER_SECOND`. */
function flowOf(spot: PeerSpot, options: FlowOptions): LinePart {
  if (fastestOf(options.speed) < MOVING_BYTES_PER_SECOND) return nothing;
  const className = flowClassOf(options.speed);
  return lineFrom(spot, { className, width: 2, end: options.you });
}

function openLineOf(spot: PeerSpot, options: SpotOptions): SVGTemplateResult {
  const speed = options.speeds.get(spot.peer.id) ?? NO_SPEED;
  const megabytes = Number(speedMegabytes(fastestOf(speed)) ?? 0);
  const width = Math.min(MOST_OPEN_WIDTH, OPEN_WIDTH + megabytes);
  const open = lineFrom(options.you, { className: "peer-line-open", width, end: spot });
  const flow = flowOf(spot, { you: options.you, speed });
  return svg`${open}${flow}`;
}

/** The line from this phone to one peer, by how far it got; see `peerField`. */
function lineOf(spot: PeerSpot, options: SpotOptions): LinePart {
  const reach = reachOf(spot.peer.link, { isOnline: options.isOnline });
  if (reach.done === 4) return openLineOf(spot, options);
  if (reach.isTrying && reach.done >= 2) {
    return lineFrom(options.you, { className: "peer-line-trying", width: 2, end: spot });
  }
  // Without a side nothing says where it broke: the field draws no line for it, only the face.
  const isBrokenWithSide =
    reach.trouble !== undefined && !reach.isTrying && reach.side !== undefined;
  if (isBrokenWithSide) return brokenLine(options.you, { to: spot, side: reach.side });
  return nothing;
}

/** A face takes the class of its link's state. */
function faceClassOf(spot: PeerSpot): string {
  return `peer-face peer-face-${spot.peer.link.state}`;
}

/** Shortens a name to `NAME_LETTERS` letters, with "…" when it was longer. */
function shortNameOf(name: string): string {
  const letters = Array.from(name);
  if (letters.length <= NAME_LETTERS) return name;
  const kept = letters.slice(0, NAME_LETTERS);
  const head = kept.join("").trimEnd();
  return `${head}…`;
}

interface FaceTextOptions {
  peer: ShownPeer;
  name: string;
}

/** A face shows its initials; the group of computers shows how many of them are connected, as "2/3". */
function faceTextOf(options: FaceTextOptions): string {
  const { computers } = options.peer;
  if (computers === undefined) return initialsOf(options.name);
  return `${connectedIn(options.peer)}/${computers.length}`;
}

/** A click handler for one peer, made here so the template holds no function body. */
function openerOf(id: string, options: FieldOptions): () => void {
  return () => options.open(id);
}

function spotPart(spot: PeerSpot, options: SpotOptions): SVGTemplateResult {
  const name = peerName(spot.peer, { friends: options.friends });
  const onClick = openerOf(spot.peer.id, options);
  const line = lineOf(spot, options);
  const face = faceClassOf(spot);
  const faceText = faceTextOf({ peer: spot.peer, name });
  // The group's name is its title, drawn in full: a cut title says nothing.
  const label = spot.peer.computers === undefined ? shortNameOf(name) : name;
  const nameY = spot.y + NAME_BELOW;
  return svg`<g
    class="peer-spot"
    data-peer=${spot.peer.id}
    data-state=${spot.peer.link.state}
    @click=${onClick}
  >
    <circle
      class="peer-hit"
      cx=${spot.x}
      cy=${spot.y}
      r=${HIT_RADIUS}
    />
    ${line}
    <circle
      class=${face}
      cx=${spot.x}
      cy=${spot.y}
      r=${FACE_RADIUS}
    />
    <text class="peer-initials" x=${spot.x} y=${spot.y}>${faceText}</text>
    <text class="peer-name" x=${spot.x} y=${nameY}>${label}</text>
  </g>`;
}

function youPart(you: Point): SVGTemplateResult {
  const label = copy("peers.you");
  return svg`<g class="peer-you">
    <circle
      class="peer-you-face"
      cx=${you.x}
      cy=${you.y}
      r=${FACE_RADIUS}
    />
    <text class="peer-you-text" x=${you.x} y=${you.y}>${label}</text>
  </g>`;
}
