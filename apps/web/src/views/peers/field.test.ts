// @vitest-environment happy-dom
import { render } from "lit-html";
import { describe, expect, it } from "vite-plus/test";
import type { Peer, PeersReport } from "@justus/core";
import type { PeerSpeed } from "../../machines/peers/peer-speeds";
import { copy } from "../../copy/copy";
import { type FieldOptions, peerField } from "./field";
import { COMPUTERS_ID, groupComputers } from "../../machines/peers/own-computers";
import {
  DOT_RING_RADIUS,
  FACE_RADIUS,
  FACE_RING_RADIUS,
  FIELD_HEIGHT,
  FIELD_WIDTH,
  fieldOf,
  MOST_FACES,
  YOU_RISE,
} from "./field-layout";

const NOW = 100_000;

interface PeerOfOptions {
  name?: string;
  state?: Peer["link"]["state"];
  trouble?: Peer["link"]["trouble"];
}

function peerOf(id: string, options: PeerOfOptions = {}): Peer {
  const state = options.state ?? "connected";
  const link: Peer["link"] = options.trouble ? { state, trouble: options.trouble } : { state };
  return { id, name: options.name ?? id, albums: [], link };
}

function reportOf(overrides: Partial<PeersReport>): PeersReport {
  return { now: NOW, isOnline: true, known: [], answered: [], peers: [], ...overrides };
}

function optionsOf(overrides: Partial<FieldOptions> = {}): FieldOptions {
  return { friends: {}, speeds: new Map(), open: () => {}, ...overrides };
}

function drawn(report: PeersReport, options: FieldOptions): HTMLElement {
  const host = document.createElement("div");
  render(peerField(report, options), host);
  return host;
}

const CENTRE = { x: FIELD_WIDTH / 2, y: FIELD_HEIGHT / 2 };
const YOU = { x: CENTRE.x, y: CENTRE.y - YOU_RISE };

interface DistanceOfOptions {
  from: { x: number; y: number };
  target: { x: number; y: number };
}

function distanceOf(options: DistanceOfOptions): number {
  return Math.hypot(options.from.x - options.target.x, options.from.y - options.target.y);
}

function speedsOf(id: string, speed: PeerSpeed): Map<string, PeerSpeed> {
  return new Map([[id, speed]]);
}

interface SpotOfOptions {
  id: string;
}

interface WidthOfOpenOptions {
  id: string;
}

function spotOf(host: HTMLElement, options: SpotOfOptions): Element {
  const spot = host.querySelector(`g[data-peer="${options.id}"]`);
  if (!spot) throw new Error(`no spot for ${options.id}`);
  return spot;
}

function widthOfOpen(host: HTMLElement, options: WidthOfOpenOptions): string | undefined {
  return (
    spotOf(host, options).querySelector(".peer-line-open")?.getAttribute("stroke-width") ??
    undefined
  );
}

describe("peerField", () => {
  it("is one svg as big as the field, hidden from screen readers", () => {
    const svg = drawn(reportOf({}), optionsOf()).querySelector("svg");
    expect({
      viewBox: svg?.getAttribute("viewBox"),
      ariaHidden: svg?.getAttribute("aria-hidden"),
    }).toEqual({ viewBox: `0 0 ${FIELD_WIDTH} ${FIELD_HEIGHT}`, ariaHidden: "true" });
  });

  it("draws each dot as a circle, and lit dots get peer-dot-lit", () => {
    const report = reportOf({
      known: ["node-a", "node-b"],
      answered: [{ node: "node-a", at: NOW }],
    });
    const field = fieldOf(report);
    const host = drawn(report, optionsOf());
    expect(host.querySelectorAll("circle.peer-dot")).toHaveLength(field.dots.length);
    const litCount = field.dots.filter((dot) => dot.isLit).length;
    expect(litCount).toBeGreaterThan(0);
    expect(host.querySelectorAll("circle.peer-dot-lit")).toHaveLength(litCount);
  });

  it("keeps a dot's element when it lights up", () => {
    const quiet = reportOf({ known: ["node-a"] });
    const lit = reportOf({ known: ["node-a"], answered: [{ node: "node-a", at: NOW }] });
    const host = drawn(quiet, optionsOf());
    const before = host.querySelector("circle.peer-dot");
    render(peerField(lit, optionsOf()), host);
    expect(host.querySelector("circle.peer-dot")).toBe(before);
    expect(before?.classList.contains("peer-dot-lit")).toBe(true);
  });

  it("draws the dots of the network on the outer ring, one dot per node", () => {
    const report = reportOf({
      known: ["node-a", "node-b", "node-a"],
      answered: [{ node: "node-b", at: NOW }],
    });
    const host = drawn(report, optionsOf());
    const dots = [...host.querySelectorAll("circle.peer-dot")];
    expect(dots).toHaveLength(2);
    const distances = dots.map((dot) =>
      distanceOf({
        from: CENTRE,
        target: { x: Number(dot.getAttribute("cx")), y: Number(dot.getAttribute("cy")) },
      }),
    );
    for (const distance of distances) expect(distance).toBeCloseTo(DOT_RING_RADIUS);
  });

  it("puts every drawn face at the same distance from this phone", () => {
    const peers = [peerOf("a"), peerOf("b"), peerOf("c")];
    const host = drawn(reportOf({ peers }), optionsOf());
    const distances = ["a", "b", "c"].map((id) => {
      const face = spotOf(host, { id }).querySelector("circle.peer-face");
      return distanceOf({
        from: YOU,
        target: { x: Number(face?.getAttribute("cx")), y: Number(face?.getAttribute("cy")) },
      });
    });
    for (const distance of distances) expect(distance).toBeCloseTo(FACE_RING_RADIUS);
  });

  it("draws no face and no line for a peer that is not drawn", () => {
    const host = drawn(
      reportOf({
        peers: [
          peerOf("a", { state: "looking" }),
          peerOf("b", { state: "stuck", trouble: "notFound" }),
        ],
      }),
      optionsOf(),
    );
    expect(host.querySelectorAll("g[data-peer]")).toHaveLength(0);
    expect(host.querySelectorAll("circle.peer-face, line")).toHaveLength(0);
  });

  it("makes each spot a g with data-peer and data-state, and a click opens it", () => {
    const opened: string[] = [];
    const host = drawn(
      reportOf({ peers: [peerOf("a", { state: "trying" })] }),
      optionsOf({ open: (id) => opened.push(id) }),
    );
    const spot = spotOf(host, { id: "a" });
    expect(spot.getAttribute("data-state")).toBe("trying");
    spot.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(opened).toEqual(["a"]);
  });

  it("gives each spot a hit area at least 44 units across", () => {
    const host = drawn(reportOf({ peers: [peerOf("a")] }), optionsOf());
    const hit = spotOf(host, { id: "a" }).querySelector("circle.peer-hit");
    expect(Number(hit?.getAttribute("r"))).toBeGreaterThanOrEqual(22);
  });

  it("with MOST_FACES faces, no hit area covers another face", () => {
    const peers = Array.from({ length: MOST_FACES }, (_, index) => peerOf(`p${index}`));
    const host = drawn(reportOf({ peers }), optionsOf());
    const spots = peers.map((peer) => spotOf(host, { id: peer.id }));
    const centreOf = (element: Element | null): { x: number; y: number } => ({
      x: Number(element?.getAttribute("cx")),
      y: Number(element?.getAttribute("cy")),
    });
    for (const [index, spot] of spots.entries()) {
      const hit = spot.querySelector("circle.peer-hit");
      const hitRadius = Number(hit?.getAttribute("r"));
      for (const [other, otherSpot] of spots.entries()) {
        if (other === index) continue;
        const otherFace = centreOf(otherSpot.querySelector("circle.peer-face"));
        const distance = distanceOf({ from: centreOf(hit), target: otherFace });
        expect(distance).toBeGreaterThan(hitRadius + FACE_RADIUS);
      }
    }
  });

  it("widens an open line by the faster direction in MB/s", () => {
    const speeds = speedsOf("a", { received: 3_000_000, sent: 1_000_000 });
    const host = drawn(reportOf({ peers: [peerOf("a")] }), optionsOf({ speeds }));
    expect(widthOfOpen(host, { id: "a" })).toBe("7");
  });

  it("caps an open line at 9 units wide", () => {
    const speeds = speedsOf("a", { received: 20_000_000, sent: 0 });
    const host = drawn(reportOf({ peers: [peerOf("a")] }), optionsOf({ speeds }));
    expect(widthOfOpen(host, { id: "a" })).toBe("9");
  });

  it("adds a flow line on an open line while the speed gives a number", () => {
    const speeds = speedsOf("a", { received: 3_000_000, sent: 1_000_000 });
    const host = drawn(reportOf({ peers: [peerOf("a")] }), optionsOf({ speeds }));
    const flow = spotOf(host, { id: "a" }).querySelector("line.peer-line-flow");
    expect(flow).not.toBeNull();
    expect(flow?.classList.contains("peer-line-flow-out")).toBe(false);
  });

  it("runs the flow out when the phone sends faster than it receives", () => {
    const speeds = speedsOf("a", { received: 1_000_000, sent: 3_000_000 });
    const host = drawn(reportOf({ peers: [peerOf("a")] }), optionsOf({ speeds }));
    const flow = spotOf(host, { id: "a" }).querySelector("line.peer-line-flow");
    expect(flow?.classList.contains("peer-line-flow-out")).toBe(true);
  });

  it("adds no flow line when the speed gives no number", () => {
    const speeds = speedsOf("a", { received: 100, sent: 0 });
    const host = drawn(reportOf({ peers: [peerOf("a")] }), optionsOf({ speeds }));
    expect(spotOf(host, { id: "a" }).querySelectorAll(".peer-line-flow")).toHaveLength(0);
    expect(widthOfOpen(host, { id: "a" })).toBe("4");
  });

  it("draws a trying line for a first try, with no trouble yet", () => {
    const host = drawn(reportOf({ peers: [peerOf("a", { state: "trying" })] }), optionsOf());
    expect(spotOf(host, { id: "a" }).querySelectorAll("line.peer-line-trying")).toHaveLength(1);
  });

  it("draws a broken line when trouble is not trying: reached, missed and a cross", () => {
    const peer = peerOf("a", { state: "stuck", trouble: "blocked" });
    const host = drawn(reportOf({ peers: [peer] }), optionsOf());
    const spot = spotOf(host, { id: "a" });
    expect(spot.querySelectorAll("line.peer-line-reached")).toHaveLength(1);
    expect(spot.querySelectorAll("line.peer-line-missed")).toHaveLength(1);
    expect(spot.querySelectorAll("g.peer-line-cross")).toHaveLength(1);
  });

  it("draws no line and no cross for a stuck peer whose side is unknown, only the face", () => {
    const host = drawn(
      reportOf({ peers: [peerOf("a", { state: "stuck", trouble: "unclear" })] }),
      optionsOf(),
    );
    const spot = spotOf(host, { id: "a" });
    expect(spot.querySelectorAll("[class*='peer-line']")).toHaveLength(0);
    expect(spot.querySelectorAll("g.peer-line-cross")).toHaveLength(0);
    expect(spot.querySelectorAll("circle.peer-face-stuck")).toHaveLength(1);
  });

  it("draws an open peer as connected while this phone is offline", () => {
    const speeds = speedsOf("a", { received: 3_000_000, sent: 0 });
    const host = drawn(
      reportOf({ isOnline: false, peers: [peerOf("a", { state: "connected" })] }),
      optionsOf({ speeds }),
    );
    const spot = spotOf(host, { id: "a" });
    expect(spot.getAttribute("data-state")).toBe("connected");
    expect(spot.querySelectorAll("line.peer-line-open")).toHaveLength(1);
  });

  it("shows moving dashes from 20 000 bytes a second, running in the receiving direction", () => {
    const quiet = speedsOf("a", { received: 19_999, sent: 0 });
    const quietHost = drawn(reportOf({ peers: [peerOf("a")] }), optionsOf({ speeds: quiet }));
    expect(spotOf(quietHost, { id: "a" }).querySelectorAll(".peer-line-flow")).toHaveLength(0);
    const moving = speedsOf("a", { received: 20_000, sent: 0 });
    const movingHost = drawn(reportOf({ peers: [peerOf("a")] }), optionsOf({ speeds: moving }));
    const flow = spotOf(movingHost, { id: "a" }).querySelector("line.peer-line-flow");
    expect(flow).not.toBeNull();
    expect(flow?.classList.contains("peer-line-flow-out")).toBe(false);
  });

  it("keeps the open line 4 wide below 400 000 bytes a second, dashes or not", () => {
    const speeds = speedsOf("a", { received: 399_999, sent: 20_000 });
    const host = drawn(reportOf({ peers: [peerOf("a")] }), optionsOf({ speeds }));
    expect(widthOfOpen(host, { id: "a" })).toBe("4");
    expect(spotOf(host, { id: "a" }).querySelector("line.peer-line-flow")).not.toBeNull();
  });

  it("gives each face the class of its state", () => {
    const peers = [peerOf("a", { state: "stuck", trouble: "blocked" })];
    const host = drawn(reportOf({ peers }), optionsOf());
    expect(spotOf(host, { id: "a" }).querySelectorAll("circle.peer-face-stuck")).toHaveLength(1);
  });

  it("shows the initials of the name in the face", () => {
    const host = drawn(reportOf({ peers: [peerOf("a", { name: "Jane Doe" })] }), optionsOf());
    expect(spotOf(host, { id: "a" }).querySelector("text.peer-initials")?.textContent).toBe("JD");
  });

  it("names a peer by the friend's name first, cut to 10 letters with an ellipsis, with few faces", () => {
    const friends = { a: "Abcdefghijklmnop" };
    const host = drawn(reportOf({ peers: [peerOf("a")] }), optionsOf({ friends }));
    expect(spotOf(host, { id: "a" }).querySelector("text.peer-name")?.textContent).toBe(
      "Abcdefghij…",
    );
  });

  it("keeps a name of 10 letters whole, with few faces", () => {
    const friends = { a: "Abcdefghij" };
    const host = drawn(reportOf({ peers: [peerOf("a")] }), optionsOf({ friends }));
    expect(spotOf(host, { id: "a" }).querySelector("text.peer-name")?.textContent).toBe(
      "Abcdefghij",
    );
  });

  it("cuts the names to 10 letters with five faces, and to 7 with six", () => {
    const friends = { a: "Abcdefghijklmnop" };
    const nameWith = (count: number) => {
      const peers = Array.from({ length: count }, (_, index) =>
        index === 0 ? peerOf("a") : peerOf(`p${index}`),
      );
      const host = drawn(reportOf({ peers }), optionsOf({ friends }));
      return spotOf(host, { id: "a" }).querySelector("text.peer-name")?.textContent;
    };
    expect(nameWith(5)).toBe("Abcdefghij…");
    expect(nameWith(6)).toBe("Abcdefg…");
  });

  it("draws you last, as an accent circle labelled with peers.you", () => {
    const host = drawn(reportOf({ peers: [peerOf("a")] }), optionsOf());
    const last = host.querySelector("svg")?.lastElementChild;
    expect({
      isYou: last?.classList.contains("peer-you"),
      hasFace: Boolean(last?.querySelector("circle.peer-you-face")),
      label: last?.querySelector("text")?.textContent,
    }).toEqual({ isYou: true, hasFace: true, label: copy("peers.you") });
  });
});

it("a group of own computers is one computer face with no count, with its title in full", () => {
  const computers: Peer[] = [
    { ...peerOf("m1", { name: "Mac" }), isOwnComputer: true },
    { ...peerOf("m2", { name: "Laptop" }), isOwnComputer: true },
    { ...peerOf("m3", { name: "Desk", state: "looking" }), isOwnComputer: true },
  ];
  const host = drawn(reportOf({ peers: groupComputers(computers) }), optionsOf());
  const group = host.querySelector<HTMLElement>(`[data-peer="${COMPUTERS_ID}"]`);
  expect({
    faces: host.querySelectorAll("[data-peer]").length,
    id: group?.getAttribute("data-peer"),
    computerFaces: group?.querySelectorAll("[data-computer-face]").length,
    initials: group?.querySelector(".peer-initials")?.textContent,
    label: group?.querySelector(".peer-name")?.textContent,
  }).toEqual({
    faces: 1,
    id: COMPUTERS_ID,
    computerFaces: 1,
    initials: undefined,
    label: copy("home_computers.title"),
  });
});

it("the title of the group of computers is there with six faces, and gone with seven", () => {
  const computers: Peer[] = [
    { ...peerOf("m1", { name: "Mac" }), isOwnComputer: true },
    { ...peerOf("m2", { name: "Laptop" }), isOwnComputer: true },
  ];
  const titleWith = (faces: number) => {
    const people = Array.from({ length: faces - 1 }, (_, index) => peerOf(`p${index}`));
    const peers = groupComputers([...computers, ...people]);
    const host = drawn(reportOf({ peers }), optionsOf());
    return host.querySelector(`[data-peer="${COMPUTERS_ID}"] .peer-name`)?.textContent;
  };
  expect([titleWith(6), titleWith(7)]).toEqual([copy("home_computers.title"), ""]);
});

it("a single own computer is drawn as a peer, with its own id", () => {
  const computers: Peer[] = [{ ...peerOf("m1", { name: "Mac" }), isOwnComputer: true }];
  const host = drawn(reportOf({ peers: groupComputers(computers) }), optionsOf());
  expect(host.querySelector('[data-peer="m1"]')).not.toBeNull();
  expect(host.querySelector(`[data-peer="${COMPUTERS_ID}"]`)).toBeNull();
});

it("a single own computer has the computer face, with no initials", () => {
  const computers: Peer[] = [{ ...peerOf("m1", { name: "Mac" }), isOwnComputer: true }];
  const host = drawn(reportOf({ peers: groupComputers(computers) }), optionsOf());
  const spot = host.querySelector<HTMLElement>('[data-peer="m1"]');
  expect({
    computerFaces: spot?.querySelectorAll("[data-computer-face]").length,
    initials: spot?.querySelectorAll(".peer-initials").length,
  }).toEqual({ computerFaces: 1, initials: 0 });
});

it("a person's face keeps its initials and no computer face", () => {
  const host = drawn(reportOf({ peers: [peerOf("a", { name: "Jane Doe" })] }), optionsOf());
  const spot = spotOf(host, { id: "a" });
  expect({
    computerFaces: spot.querySelectorAll("[data-computer-face]").length,
    initials: spot.querySelector("text.peer-initials")?.textContent,
  }).toEqual({ computerFaces: 0, initials: "JD" });
});
