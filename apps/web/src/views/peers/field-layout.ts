import type { Peer, PeersReport } from "@justus/core";

/** The drawing's own units: the page scales it to its width. */
export const FIELD_WIDTH = 360;
export const FIELD_HEIGHT = 300;
/** More faces would cover each other; the list below has everybody. */
export const MOST_FACES = 8;
/** Nothing is drawn this close to a face, so names stay readable. */
export const CLEAR_RADIUS = 34;
/** Radius of a face, in the drawing and on the sheet. */
export const FACE_RADIUS = 17;
/** Lines of a search to this many computers at most. */
export const MOST_SEARCH_LINES = 6;
/** A computer stays lit this long after its answer. */
export const LIT_MS = 1_500;

export interface Point {
  x: number;
  y: number;
}
export interface NodeDot extends Point {
  node: string;
  isLit: boolean;
}
export interface PeerSpot extends Point {
  peer: Peer;
}
export interface Field {
  you: Point;
  dots: NodeDot[];
  spots: PeerSpot[];
  /** The computers this phone asks now. */
  asked: Point[];
}

/**
 * Where everything in the drawing goes: this phone in the middle, the first faces around it. The same report always
 * gives the same drawing, and a peer or a dot keeps its place while the others change. Lines of a search show only while
 * somebody drawn is looked for.
 */
export function fieldOf(report: PeersReport): Field {
  const you: Point = { x: FIELD_WIDTH / 2, y: FIELD_HEIGHT / 2 };
  const spots = spotsOf(report.peers.slice(0, MOST_FACES), you);
  const newestAnswer = newestAnswerOf(report);
  const dots = dotsOf(report, { you, spots, newestAnswer });
  const asked = askedOf({ dots, spots, newestAnswer });
  return { you, dots, spots, asked };
}

const DOT_MARGIN = 6;
const SPOT_RADIUS_X = 128;
const SPOT_RADIUS_Y = 104;
const FNV_OFFSET = 2166136261;
const FNV_PRIME = 16777619;
const SECOND_SEED = 374761393;

interface HashOfOptions {
  seed: number;
}

function hashOf(text: string, options: HashOfOptions): number {
  let hash = options.seed;
  for (const char of text) {
    hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), FNV_PRIME);
  }
  return hash >>> 0;
}

function placeOf(name: string): Point {
  const x = DOT_MARGIN + (hashOf(name, { seed: FNV_OFFSET }) % (FIELD_WIDTH - 2 * DOT_MARGIN + 1));
  const y =
    DOT_MARGIN + (hashOf(name, { seed: SECOND_SEED }) % (FIELD_HEIGHT - 2 * DOT_MARGIN + 1));
  return { x, y };
}

function distanceOf(start: Point, target: Point): number {
  return Math.hypot(start.x - target.x, start.y - target.y);
}

function spotsOf(peers: Peer[], you: Point): PeerSpot[] {
  const spots: PeerSpot[] = [];
  for (const [index, peer] of peers.entries()) {
    const degrees = -90 + (360 * (index + 0.5)) / peers.length;
    const radians = (degrees * Math.PI) / 180;
    const x = you.x + SPOT_RADIUS_X * Math.cos(radians);
    const y = you.y + SPOT_RADIUS_Y * Math.sin(radians);
    spots.push({ peer, x, y });
  }
  return spots;
}

function newestAnswerOf(report: PeersReport): Map<string, number> {
  const newest = new Map<string, number>();
  for (const answer of report.answered) {
    newest.set(answer.node, Math.max(newest.get(answer.node) ?? answer.at, answer.at));
  }
  return newest;
}

interface DotsOptions {
  you: Point;
  spots: PeerSpot[];
  newestAnswer: ReadonlyMap<string, number>;
}

function dotsOf(report: PeersReport, options: DotsOptions): NodeDot[] {
  const nodes = new Set([...report.known, ...report.answered.map((answer) => answer.node)]);
  const occupied: Point[] = [options.you, ...options.spots];
  const dots: NodeDot[] = [];
  for (const node of nodes) {
    const place = placeOf(node);
    if (occupied.some((point) => distanceOf(point, place) < CLEAR_RADIUS)) continue;
    const answeredAt = options.newestAnswer.get(node);
    const isLit = answeredAt !== undefined && report.now - answeredAt <= LIT_MS;
    dots.push({ node, x: place.x, y: place.y, isLit });
  }
  return dots;
}

function isSearchingPeer(peer: Peer): boolean {
  const { state, trouble } = peer.link;
  return state === "looking" || (state === "stuck" && trouble === "notFound");
}

interface AskedOptions {
  dots: NodeDot[];
  spots: PeerSpot[];
  newestAnswer: ReadonlyMap<string, number>;
}

function askedOf(options: AskedOptions): Point[] {
  const isSearching = options.spots.some((spot) => isSearchingPeer(spot.peer));
  if (!isSearching) return [];
  const litDots = options.dots.filter((dot) => dot.isLit);
  litDots.sort(
    (a, b) => (options.newestAnswer.get(b.node) ?? 0) - (options.newestAnswer.get(a.node) ?? 0),
  );
  const nearest = litDots.slice(0, MOST_SEARCH_LINES);
  return nearest.map((dot) => ({ x: dot.x, y: dot.y }));
}
