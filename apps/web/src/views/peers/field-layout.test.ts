import { describe, expect, it } from "vite-plus/test";
import type { Peer, PeerLink, PeersReport } from "@justus/core";
import {
  DOT_RING_RADIUS,
  FACE_RING_RADIUS,
  FIELD_HEIGHT,
  FIELD_WIDTH,
  fieldOf,
  isDrawn,
  LIT_MS,
  MOST_FACES,
  type Point,
} from "./field-layout";

const NOW = 100_000;
/** The lit dot's radius, the largest a dot is drawn with (see peers.css). */
const LIT_DOT_RADIUS = 3.4;

function peerOf(id: string, link: PeerLink = { state: "connected" }): Peer {
  return { id, name: id, albums: [], link };
}

function reportOf(overrides: Partial<PeersReport>): PeersReport {
  return { now: NOW, isOnline: true, known: [], answered: [], peers: [], ...overrides };
}

const CENTRE = { x: FIELD_WIDTH / 2, y: FIELD_HEIGHT / 2 };

function distanceOf(from: Point, target: Point): number {
  return Math.hypot(from.x - target.x, from.y - target.y);
}

describe("isDrawn", () => {
  it("draws a connected peer, also while this phone is offline", () => {
    const link: PeerLink = { state: "connected" };
    expect(isDrawn(peerOf("a", link), { isOnline: true })).toBe(true);
    expect(isDrawn(peerOf("a", link), { isOnline: false })).toBe(true);
  });

  it("draws nobody who is not connected while this phone is offline", () => {
    const links: PeerLink[] = [
      { state: "looking" },
      { state: "trying" },
      { state: "stuck", trouble: "blocked" },
    ];
    for (const link of links) {
      expect(isDrawn(peerOf("a", link), { isOnline: false })).toBe(false);
    }
  });

  it("draws nobody who is only being looked for", () => {
    expect(isDrawn(peerOf("a", { state: "looking" }), { isOnline: true })).toBe(false);
  });

  it("leaves out a peer that is not found or does not answer, stuck or retrying", () => {
    const troubles = ["notFound", "noAnswer"] as const;
    for (const trouble of troubles) {
      for (const state of ["stuck", "trying"] as const) {
        const peer = peerOf("a", { state, trouble });
        expect(isDrawn(peer, { isOnline: true })).toBe(false);
      }
    }
  });

  it("draws a trying peer without trouble", () => {
    expect(isDrawn(peerOf("a", { state: "trying" }), { isOnline: true })).toBe(true);
  });

  it("draws a stuck peer with blocked, mustWait, unclear or no trouble", () => {
    const links: PeerLink[] = [
      { state: "stuck", trouble: "blocked" },
      { state: "stuck", trouble: "mustWait" },
      { state: "stuck", trouble: "unclear" },
      { state: "stuck" },
    ];
    for (const link of links) {
      expect(isDrawn(peerOf("a", link), { isOnline: true })).toBe(true);
    }
  });

  it("draws a trying peer with blocked, mustWait or unclear trouble", () => {
    const troubles = ["blocked", "mustWait", "unclear"] as const;
    for (const trouble of troubles) {
      expect(isDrawn(peerOf("a", { state: "trying", trouble }), { isOnline: true })).toBe(true);
    }
  });
});

describe("fieldOf", () => {
  it("puts you in the middle of the field", () => {
    expect(fieldOf(reportOf({})).you).toEqual(CENTRE);
  });

  it("makes the field square", () => {
    expect(FIELD_WIDTH).toBe(360);
    expect(FIELD_HEIGHT).toBe(360);
  });

  it("stands the first two faces left and right of you, on one circle", () => {
    const field = fieldOf(reportOf({ peers: [peerOf("a"), peerOf("b")] }));
    expect(field.spots.map((spot) => [spot.peer.id, spot.x, spot.y])).toEqual([
      ["a", CENTRE.x + FACE_RING_RADIUS, CENTRE.y],
      ["b", CENTRE.x - FACE_RING_RADIUS, CENTRE.y],
    ]);
  });

  it("puts every face at the same distance from you", () => {
    const peers = Array.from({ length: 5 }, (_, index) => peerOf(`p${index}`));
    for (const spot of fieldOf(reportOf({ peers })).spots) {
      expect(distanceOf(CENTRE, spot)).toBeCloseTo(FACE_RING_RADIUS, 9);
    }
  });

  it("stands no more faces than MOST_FACES, in the order of the peers", () => {
    const peers = Array.from({ length: MOST_FACES + 3 }, (_, index) => peerOf(`p${index}`));
    const shown = peers.slice(0, MOST_FACES);
    const ids = fieldOf(reportOf({ peers })).spots.map((spot) => spot.peer.id);
    expect(ids).toEqual(shown.map((peer) => peer.id));
  });

  it("filters the faces by isDrawn before taking MOST_FACES", () => {
    const hidden = Array.from({ length: 3 }, (_, index) =>
      peerOf(`looking${index}`, { state: "looking" }),
    );
    const drawn = Array.from({ length: MOST_FACES }, (_, index) => peerOf(`connected${index}`));
    const ids = fieldOf(reportOf({ peers: [...hidden, ...drawn] })).spots.map(
      (spot) => spot.peer.id,
    );
    expect(ids).toEqual(drawn.map((peer) => peer.id));
  });

  it("gives a connected peer a face before one it is still trying, in the order of the peers", () => {
    const trying = Array.from({ length: MOST_FACES }, (_, index) =>
      peerOf(`trying${index}`, { state: "trying" }),
    );
    const { spots } = fieldOf(reportOf({ peers: [...trying, peerOf("last")] }));
    const kept = trying.slice(0, MOST_FACES - 1).map((peer) => peer.id);
    expect(spots.map((spot) => spot.peer.id)).toEqual([...kept, "last"]);
  });

  it("gives an own computer a face before everybody else", () => {
    const friends = Array.from({ length: MOST_FACES }, (_, index) => peerOf(`p${index}`));
    const mac = { ...peerOf("mac", { state: "trying" }), isOwnComputer: true as const };
    const { spots } = fieldOf(reportOf({ peers: [...friends, mac] }));
    expect(spots.map((spot) => spot.peer.id)).toContain("mac");
  });

  it("leaves out a friend who is not connected while this phone is offline", () => {
    const peers = [peerOf("a", { state: "looking" }), peerOf("b")];
    const ids = fieldOf(reportOf({ isOnline: false, peers })).spots.map((spot) => spot.peer.id);
    expect(ids).toEqual(["b"]);
  });

  it("puts one dot on the outer ring for each known or answered node", () => {
    const names = Array.from({ length: 100 }, (_, index) => `node-${index}`);
    const field = fieldOf(reportOf({ known: names, peers: [peerOf("a"), peerOf("b")] }));
    expect(field.dots).toHaveLength(100);
    for (const dot of field.dots) {
      expect(distanceOf(CENTRE, dot)).toBeCloseTo(DOT_RING_RADIUS, 9);
    }
  });

  it("spreads the dots evenly around the ring, whatever their names", () => {
    const { dots } = fieldOf(reportOf({ known: ["zz", "a", "ab", "b"] }));
    expect(dots.map(({ x, y }) => [Math.round(x), Math.round(y)])).toEqual([
      [CENTRE.x, CENTRE.y - DOT_RING_RADIUS],
      [CENTRE.x + DOT_RING_RADIUS, CENTRE.y],
      [CENTRE.x, CENTRE.y + DOT_RING_RADIUS],
      [CENTRE.x - DOT_RING_RADIUS, CENTRE.y],
    ]);
  });

  it("gives the same drawing for the same report", () => {
    const report = reportOf({ known: ["node-a", "node-b"], peers: [peerOf("a")] });
    expect(fieldOf(report)).toEqual(fieldOf(report));
  });

  it("keeps a dot in the same place when only the time changes", () => {
    const before = fieldOf(reportOf({ known: ["node-a", "node-b"] })).dots;
    const after = fieldOf(reportOf({ known: ["node-a", "node-b"], now: NOW + 5 })).dots;
    expect(after).toEqual(before);
  });

  it("lists each node of known and answered once, in name order", () => {
    const field = fieldOf(
      reportOf({
        known: ["zeta-node", "k2"],
        answered: [
          { node: "k2", at: NOW },
          { node: "a1", at: NOW },
          { node: "a1", at: NOW - 1 },
        ],
      }),
    );
    expect(field.dots.map((dot) => dot.node)).toEqual(["a1", "k2", "zeta-node"]);
  });

  it("keeps the names of the faces inside the ring, for 1 to MOST_FACES faces", () => {
    // A name sits 30 units under its face and is at most 12 letters wide: 94 units wide, 14 high, with its stroke.
    const NAME_HALF_WIDTH = 47;
    const NAME_TOP = 20;
    const NAME_BOTTOM = 34;
    const limit = DOT_RING_RADIUS - LIT_DOT_RADIUS;
    for (let count = 1; count <= MOST_FACES; count += 1) {
      const peers = Array.from({ length: count }, (_, index) => peerOf(`p${index}`));
      for (const spot of fieldOf(reportOf({ peers })).spots) {
        const corners: Point[] = [
          { x: spot.x - NAME_HALF_WIDTH, y: spot.y + NAME_TOP },
          { x: spot.x + NAME_HALF_WIDTH, y: spot.y + NAME_TOP },
          { x: spot.x - NAME_HALF_WIDTH, y: spot.y + NAME_BOTTOM },
          { x: spot.x + NAME_HALF_WIDTH, y: spot.y + NAME_BOTTOM },
        ];
        for (const corner of corners) {
          expect(distanceOf(CENTRE, corner)).toBeLessThan(limit);
        }
      }
    }
  });

  it("lights a dot whose newest answer is at most LIT_MS before now", () => {
    const field = fieldOf(
      reportOf({
        answered: [
          { node: "fresh", at: NOW - LIT_MS },
          { node: "stale", at: NOW - LIT_MS - 1 },
        ],
      }),
    );
    expect(field.dots.map((dot) => [dot.node, dot.isLit])).toEqual([
      ["fresh", true],
      ["stale", false],
    ]);
  });
});
