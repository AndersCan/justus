import type { Peer, PeersReport } from "@justus/core";
import type { ShownPeer } from "../../machines/peers/own-computers";

/** The report with its peers as they are shown: the group of own computers in place of its computers. */
export interface ShownReport extends Omit<PeersReport, "peers"> {
  peers: ShownPeer[];
}

/** The drawing's own units, CSS px, a square: the page never scales it up. */
export const FIELD_WIDTH = 260;
export const FIELD_HEIGHT = 260;
/** More faces would cover each other; the list below has everybody. */
export const MOST_FACES = 8;
/** Radius of a face, in the drawing and on the sheet. */
export const FACE_RADIUS = 17;
/** You sit this far above the centre, so the names under the bottom faces clear the dots. */
export const YOU_RISE = 4;
/** Every face sits this far from you, on one circle. */
export const FACE_RING_RADIUS = 82;
/** The network dots sit on one outer ring this far from the centre of the drawing. */
export const DOT_RING_RADIUS = 126;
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
  peer: ShownPeer;
}
export interface Field {
  you: Point;
  dots: NodeDot[];
  spots: PeerSpot[];
}

/**
 * Where everything in the drawing goes: this phone in the middle, the first faces that are drawn around it, and every
 * computer this phone knows on the outer ring. Dots and faces are spread evenly, so where one sits
 * says nothing about it.
 */
export function fieldOf(report: ShownReport): Field {
  const centre: Point = { x: FIELD_WIDTH / 2, y: FIELD_HEIGHT / 2 };
  const you: Point = { x: centre.x, y: centre.y - YOU_RISE };
  const drawn = report.peers.filter((peer) => isDrawn(peer, { isOnline: report.isOnline }));
  const spots = spotsOf(firstFaces(drawn), you);
  const dots = dotsOf(report, centre);
  return { you, dots, spots };
}

interface IsDrawnOptions {
  isOnline: boolean;
}

/**
 * Whether a peer has a face in the drawing; the others are only in the list. Connected always is. Otherwise nothing is
 * drawn while this phone is offline, or while the peer is only being looked for. A peer that is not found or does not
 * answer is left out too, also while a retry is under way, so it does not blink in and out at each try.
 */
export function isDrawn(peer: Peer, options: IsDrawnOptions): boolean {
  const { state, trouble } = peer.link;
  if (state === "connected") return true;
  if (!options.isOnline) return false;
  if (state === "looking") return false;
  return trouble !== "notFound" && trouble !== "noAnswer";
}

/** Who gets a face first when there are too many: own computers, then who is connected. */
function rankOf(peer: ShownPeer): number {
  if (peer.isOwnComputer) return 0;
  return peer.link.state === "connected" ? 1 : 2;
}

/** The peers who get a face when there are too many. They keep their order. */
function firstFaces(drawn: readonly ShownPeer[]): ShownPeer[] {
  const byRank = drawn.toSorted((left, right) => rankOf(left) - rankOf(right));
  const kept = new Set(byRank.slice(0, MOST_FACES));
  return drawn.filter((peer) => kept.has(peer));
}

interface PointOnRingOptions {
  radius: number;
  degrees: number;
}

/** The point on a circle around `center`, at `degrees` clockwise from straight right. */
function pointOnRing(center: Point, options: PointOnRingOptions): Point {
  const radians = (options.degrees * Math.PI) / 180;
  return {
    x: center.x + options.radius * Math.cos(radians),
    y: center.y + options.radius * Math.sin(radians),
  };
}

function spotsOf(peers: ShownPeer[], you: Point): PeerSpot[] {
  const spots: PeerSpot[] = [];
  for (const [index, peer] of peers.entries()) {
    const degrees = -90 + (360 * (index + 0.5)) / peers.length;
    spots.push({ peer, ...pointOnRing(you, { radius: FACE_RING_RADIUS, degrees }) });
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

/** Every known or answered computer once, evenly around the ring in name order. */
function dotsOf(report: PeersReport, centre: Point): NodeDot[] {
  const nodes = new Set([...report.known, ...report.answered.map((answer) => answer.node)]);
  const newestAnswer = newestAnswerOf(report);
  return [...nodes].toSorted().map((node, index) => {
    const degrees = -90 + (360 * index) / nodes.size;
    const answeredAt = newestAnswer.get(node);
    const isLit = answeredAt !== undefined && report.now - answeredAt <= LIT_MS;
    return { node, ...pointOnRing(centre, { radius: DOT_RING_RADIUS, degrees }), isLit };
  });
}
