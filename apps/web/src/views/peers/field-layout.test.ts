import { describe, expect, it } from "vite-plus/test";
import type { Peer, PeersReport } from "@justus/core";
import {
  CLEAR_RADIUS,
  FIELD_HEIGHT,
  FIELD_WIDTH,
  fieldOf,
  LIT_MS,
  MOST_FACES,
  MOST_SEARCH_LINES,
} from "./field-layout";

const NOW = 100_000;

interface PeerOfOptions {
  state?: Peer["link"]["state"];
}

function peerOf(id: string, options: PeerOfOptions = {}): Peer {
  return { id, name: id, albums: [], link: { state: options.state ?? "connected" } };
}

function reportOf(overrides: Partial<PeersReport>): PeersReport {
  return { now: NOW, isOnline: true, known: [], answered: [], peers: [], ...overrides };
}

const CENTRE = { x: FIELD_WIDTH / 2, y: FIELD_HEIGHT / 2 };

describe("fieldOf", () => {
  it("puts you in the middle of the field", () => {
    expect(fieldOf(reportOf({})).you).toEqual(CENTRE);
  });

  it("stands the first two faces on the ellipse, left and right of you", () => {
    const field = fieldOf(reportOf({ peers: [peerOf("a"), peerOf("b")] }));
    expect(field.spots.map((spot) => [spot.peer.id, spot.x, spot.y])).toEqual([
      ["a", CENTRE.x + 128, CENTRE.y],
      ["b", CENTRE.x - 128, CENTRE.y],
    ]);
  });

  it("stands no more faces than MOST_FACES, in the order of the peers", () => {
    const peers = Array.from({ length: MOST_FACES + 3 }, (_, index) => peerOf(`p${index}`));
    const shown = peers.slice(0, MOST_FACES);
    const ids = fieldOf(reportOf({ peers })).spots.map((spot) => spot.peer.id);
    expect(ids).toEqual(shown.map((peer) => peer.id));
  });

  it("keeps a dot in the same place for the same name, whatever else changes", () => {
    const before = fieldOf(reportOf({ known: ["node-a"] })).dots;
    const after = fieldOf(reportOf({ known: ["node-a"], now: NOW + 5 })).dots;
    expect(after[0]).toMatchObject({ node: "node-a", x: before[0].x, y: before[0].y });
  });

  it("spreads dot places over the field inside the margin", () => {
    const names = Array.from({ length: 200 }, (_, index) => `node-${index}`);
    const dots = fieldOf(reportOf({ known: names })).dots;
    for (const dot of dots) {
      expect(dot.x).toBeGreaterThanOrEqual(6);
      expect(dot.x).toBeLessThanOrEqual(FIELD_WIDTH - 6);
      expect(dot.y).toBeGreaterThanOrEqual(6);
      expect(dot.y).toBeLessThanOrEqual(FIELD_HEIGHT - 6);
    }
  });

  it("gives two different names different places", () => {
    const dots = fieldOf(reportOf({ known: ["first-node", "second-node"] })).dots;
    expect(dots.length).toBe(2);
    expect(dots[0].x === dots[1].x && dots[0].y === dots[1].y).toBe(false);
  });

  it("lists each node of known and answered once, known first", () => {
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
    expect(field.dots.map((dot) => dot.node)).toEqual(["zeta-node", "k2", "a1"]);
  });

  it("leaves out no dot closer than CLEAR_RADIUS to you or to a face", () => {
    const names = Array.from({ length: 300 }, (_, index) => `node-${index}`);
    const field = fieldOf(reportOf({ known: names, peers: [peerOf("a"), peerOf("b")] }));
    const points = [field.you, ...field.spots];
    for (const dot of field.dots) {
      for (const point of points) {
        expect(Math.hypot(dot.x - point.x, dot.y - point.y)).toBeGreaterThanOrEqual(CLEAR_RADIUS);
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

  it("asks nothing when no shown peer is looking or stuck with notFound", () => {
    const field = fieldOf(
      reportOf({
        answered: [{ node: "n1", at: NOW }],
        peers: [peerOf("a", { state: "trying" }), peerOf("b", { state: "stuck" })],
      }),
    );
    expect(field.asked).toEqual([]);
  });

  it("asks the lit dots, at most MOST_SEARCH_LINES, when a peer is looking", () => {
    const answered = Array.from({ length: MOST_SEARCH_LINES + 2 }, (_, index) => ({
      node: `n${index}`,
      at: NOW,
    }));
    const field = fieldOf(reportOf({ answered, peers: [peerOf("a", { state: "looking" })] }));
    const lit = field.dots.filter((dot) => dot.isLit);
    const litPlaces = lit.map((dot) => ({ x: dot.x, y: dot.y }));
    expect(field.asked).toEqual(litPlaces.slice(0, MOST_SEARCH_LINES));
  });
});
