import { describe, expect, it } from "vite-plus/test";
import type { Peer, PeerLink, PeersReport } from "@justus/core";
import {
  FACE_RADIUS,
  FACE_RING_RADIUS,
  FIELD_HEIGHT,
  FIELD_WIDTH,
  fieldOf,
  isDrawn,
  LIT_MS,
  MOST_FACES,
  type Point,
  YOU_RISE,
} from "./field-layout";

const NOW = 100_000;

function peerOf(id: string, link: PeerLink = { state: "connected" }): Peer {
  return { id, name: id, albums: [], link };
}

function reportOf(overrides: Partial<PeersReport>): PeersReport {
  return { now: NOW, isOnline: true, known: [], answered: [], peers: [], ...overrides };
}

const CENTRE = { x: FIELD_WIDTH / 2, y: FIELD_HEIGHT / 2 };
/** Half the width of the longest name drawn: 10 letters and "…" up to five faces, 7 and "…" with more. */
function nameHalfWidthOf(count: number): number {
  return count <= 5 ? 40 : 28;
}
/** You sit a little above the centre: the names under the bottom faces clear the dots. */
const YOU = { x: CENTRE.x, y: CENTRE.y - YOU_RISE };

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
  it("puts you in the middle of the field, 4 units above its centre", () => {
    expect(fieldOf(reportOf({})).you).toEqual(YOU);
    expect(YOU_RISE).toBe(4);
  });

  it("makes the field a 260 px square", () => {
    expect(FIELD_WIDTH).toBe(260);
    expect(FIELD_HEIGHT).toBe(260);
  });

  it("stands the first two faces left and right of you, on one circle", () => {
    const field = fieldOf(reportOf({ peers: [peerOf("a"), peerOf("b")] }));
    const [first, second] = field.spots;
    expect(first?.peer.id).toBe("a");
    expect(first?.x).toBeCloseTo(YOU.x + FACE_RING_RADIUS, 9);
    expect(first?.y).toBeCloseTo(YOU.y, 9);
    expect(second?.peer.id).toBe("b");
    expect(second?.x).toBeCloseTo(YOU.x - FACE_RING_RADIUS, 9);
    expect(second?.y).toBeCloseTo(YOU.y, 9);
  });

  it("puts every face at the same distance from you", () => {
    const peers = Array.from({ length: 5 }, (_, index) => peerOf(`p${index}`));
    for (const spot of fieldOf(reportOf({ peers })).spots) {
      expect(distanceOf(YOU, spot)).toBeCloseTo(FACE_RING_RADIUS, 9);
    }
  });

  it("keeps every name clear of the other faces and of the other names, for 2 to MOST_FACES faces", () => {
    // A name sits 30 units under its face, its baseline.
    const NAME_TOP = 20;
    const NAME_BOTTOM = 34;
    for (let count = 2; count <= MOST_FACES; count += 1) {
      const nameHalfWidth = nameHalfWidthOf(count);
      const peers = Array.from({ length: count }, (_, index) => peerOf(`p${index}`));
      const spots = fieldOf(reportOf({ peers })).spots;
      for (const named of spots) {
        for (const other of spots) {
          if (other === named) continue;
          // The nearest point of the name's box to the other face's centre.
          const nearest: Point = {
            x: Math.min(Math.max(other.x, named.x - nameHalfWidth), named.x + nameHalfWidth),
            y: Math.min(Math.max(other.y, named.y + NAME_TOP), named.y + NAME_BOTTOM),
          };
          expect(distanceOf(other, nearest)).toBeGreaterThan(FACE_RADIUS);
          // Another name's box, the same size, stands apart from this one.
          const apart =
            Math.abs(other.x - named.x) >= 2 * nameHalfWidth ||
            Math.abs(other.y - named.y) >= NAME_BOTTOM - NAME_TOP;
          expect(apart).toBe(true);
        }
      }
    }
  });

  it("keeps the names of the faces inside the drawing, for 1 to MOST_FACES faces", () => {
    // A name sits 30 units under its face and is 14 high, with its stroke.
    const NAME_TOP = 20;
    const NAME_BOTTOM = 34;
    for (let count = 1; count <= MOST_FACES; count += 1) {
      const nameHalfWidth = nameHalfWidthOf(count);
      const peers = Array.from({ length: count }, (_, index) => peerOf(`p${index}`));
      for (const spot of fieldOf(reportOf({ peers })).spots) {
        const corners: Point[] = [
          { x: spot.x - nameHalfWidth, y: spot.y + NAME_TOP },
          { x: spot.x + nameHalfWidth, y: spot.y + NAME_TOP },
          { x: spot.x - nameHalfWidth, y: spot.y + NAME_BOTTOM },
          { x: spot.x + nameHalfWidth, y: spot.y + NAME_BOTTOM },
        ];
        for (const corner of corners) {
          expect(corner.x).toBeGreaterThanOrEqual(0);
          expect(corner.x).toBeLessThanOrEqual(FIELD_WIDTH);
          expect(corner.y).toBeGreaterThanOrEqual(0);
          expect(corner.y).toBeLessThanOrEqual(FIELD_HEIGHT);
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
