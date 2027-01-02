// @vitest-environment happy-dom
import { render } from "lit-html";
import { expect, test } from "vite-plus/test";
import type { Peer, PeerLink } from "@justus/core";
import { copy } from "../../copy/copy";
import { initialsOf } from "../../utils/avatar";
import { peerBody, type PeerBodyOptions } from "./peer-sheet";

interface FindOptions {
  root: ParentNode;
  selector: string;
}

/** What a person sees of one element: its text, whether it is the broken side, and its classes. */
interface ElementView {
  text: string;
  isBroke: boolean;
  classes: string[];
}

/** One step of the list: its state, its mark, its text and the word for screen readers. */
interface StepView {
  state: string;
  mark: string;
  text: string;
  word: string;
}

const NAME = "Ada Lovelace";

function peerOf(peerId: string, overrides: Partial<Peer>): Peer {
  return { id: peerId, name: "", albums: [], link: { state: "connected" }, ...overrides };
}

function bodyOptions(overrides: Partial<PeerBodyOptions>): PeerBodyOptions {
  return {
    name: NAME,
    isOnline: true,
    speed: undefined,
    isOwnComputer: false,
    isOnMobileData: false,
    askSupport: () => {},
    ...overrides,
  };
}

function renderBody(peer: Peer, options: PeerBodyOptions): HTMLDivElement {
  const host = document.createElement("div");
  render(peerBody(peer, options), host);
  return host;
}

function findIn(options: FindOptions): HTMLElement {
  const found = options.root.querySelector<HTMLElement>(options.selector);
  if (found === null) throw new Error(`no element for ${options.selector}`);
  return found;
}

function viewsOf(options: FindOptions): ElementView[] {
  return [...options.root.querySelectorAll<HTMLElement>(options.selector)].map((found) => ({
    text: found.textContent ?? "",
    isBroke: found.hasAttribute("data-broke"),
    classes: [...found.classList],
  }));
}

function stepViewOf(item: HTMLElement): StepView {
  return {
    state: item.dataset.step ?? "",
    mark: findIn({ root: item, selector: "[aria-hidden='true']" }).textContent ?? "",
    text:
      findIn({ root: item, selector: "span:not([aria-hidden]):not(.sr-only)" }).textContent ?? "",
    word: findIn({ root: item, selector: ".sr-only" }).textContent ?? "",
  };
}

function stepsOf(root: ParentNode): StepView[] {
  return [...root.querySelectorAll<HTMLElement>("li[data-step]")].map(stepViewOf);
}

test("the drawing shows you on the left and them on the right, hidden from screen readers", () => {
  const host = renderBody(peerOf("p1", {}), bodyOptions({}));
  const svg = findIn({ root: host, selector: "svg" });
  expect(svg.getAttribute("aria-hidden")).toBe("true");
  expect([...svg.querySelectorAll("text")].map((found) => found.textContent)).toEqual([
    copy("peers.you"),
    initialsOf(NAME),
  ]);
});

test("the line is open when connected", () => {
  const host = renderBody(peerOf("p1", {}), bodyOptions({}));
  expect(viewsOf({ root: host, selector: "svg line" }).map((view) => view.classes)).toEqual([
    ["peer-line-open"],
  ]);
});

test("the line is trying when a try is under way from two steps on", () => {
  const link = { state: "trying" as const };
  const host = renderBody(peerOf("p1", { link }), bodyOptions({}));
  expect(viewsOf({ root: host, selector: "svg line" }).map((view) => view.classes)).toEqual([
    ["peer-line-trying"],
  ]);
});

test("the line is broken, with the cross, when a trouble is not being retried", () => {
  const link = { state: "stuck" as const, trouble: "blocked" as const };
  const host = renderBody(peerOf("p1", { link }), bodyOptions({}));
  expect({
    open: viewsOf({ root: host, selector: ".peer-line-open, .peer-line-trying" }),
    cross: viewsOf({ root: host, selector: ".peer-line-cross" }).map((view) => view.classes),
  }).toEqual({ open: [], cross: [["peer-line-cross"]] });
});

test("there is no line while looking", () => {
  const link = { state: "looking" as const };
  const host = renderBody(peerOf("p1", { link }), bodyOptions({}));
  expect(viewsOf({ root: host, selector: "svg line" })).toEqual([]);
});

test("with a side, three words in a row, and the side of the trouble is marked", () => {
  const link = { state: "stuck" as const, trouble: "blocked" as const };
  const host = renderBody(peerOf("p1", { link }), bodyOptions({}));
  const words = viewsOf({ root: host, selector: "p.mt-3 > span" });
  expect(words.map(({ text, isBroke }) => ({ text, isBroke }))).toEqual([
    { text: copy("peers.your_side"), isBroke: false },
    { text: copy("peers.in_between"), isBroke: true },
    { text: copy("peers.their_side", { name: NAME }), isBroke: false },
  ]);
});

test("without a side there is no row of words", () => {
  const link = { state: "stuck" as const, trouble: "unclear" as const };
  const host = renderBody(peerOf("p1", { link }), bodyOptions({}));
  expect(viewsOf({ root: host, selector: "p.mt-3" })).toEqual([]);
});

test("with a trouble, what happened is bold and the help is under it", () => {
  const link = { state: "stuck" as const, trouble: "noAnswer" as const };
  const host = renderBody(peerOf("p1", { link }), bodyOptions({}));
  expect(viewsOf({ root: host, selector: "p.mt-4, p.mt-1" })).toEqual([
    {
      text: copy("peers.no_answer_what", { name: NAME }),
      isBroke: false,
      classes: ["mt-4", "text-sm", "font-semibold"],
    },
    {
      text: copy("peers.open_justus_help", { name: NAME }),
      isBroke: false,
      classes: ["mt-1", "text-sm"],
    },
  ]);
});

test("while a try is being retried, the trouble still shows what and help", () => {
  const link = { state: "trying" as const, trouble: "noAnswer" as const };
  const host = renderBody(peerOf("p1", { link }), bodyOptions({}));
  expect(viewsOf({ root: host, selector: "p.mt-4, p.mt-1" })).toEqual([
    {
      text: copy("peers.no_answer_what", { name: NAME }),
      isBroke: false,
      classes: ["mt-4", "text-sm", "font-semibold"],
    },
    {
      text: copy("peers.open_justus_help", { name: NAME }),
      isBroke: false,
      classes: ["mt-1", "text-sm"],
    },
  ]);
});

test("without a trouble, the status words are bold", () => {
  const link = { state: "looking" as const };
  const host = renderBody(peerOf("p1", { link }), bodyOptions({}));
  expect(viewsOf({ root: host, selector: "p.font-semibold" })).toEqual([
    { text: copy("peers.looking"), isBroke: false, classes: ["mt-4", "text-sm", "font-semibold"] },
  ]);
});

test("not connected, the four steps are an ol, each with its mark and its screen reader word", () => {
  const link = { state: "stuck" as const, trouble: "noAnswer" as const };
  const host = renderBody(peerOf("p1", { link }), bodyOptions({}));
  expect({
    list: viewsOf({ root: host, selector: "ol" }).map((view) => view.classes),
    steps: stepsOf(host),
  }).toEqual({
    list: [["mt-4", "space-y-2"]],
    steps: [
      { state: "done", mark: "✓", text: copy("peers.step_online"), word: copy("peers.step_done") },
      {
        state: "done",
        mark: "✓",
        text: copy("peers.step_found", { name: NAME }),
        word: copy("peers.step_done"),
      },
      {
        state: "stopped",
        mark: "✕",
        text: copy("peers.step_answers", { name: NAME }),
        word: copy("peers.step_stopped"),
      },
      {
        state: "waiting",
        mark: "○",
        text: copy("peers.step_linked"),
        word: copy("peers.step_not_yet"),
      },
    ],
  });
});

test("only found and answers say the peer's name in their steps", () => {
  const link = { state: "looking" as const };
  const host = renderBody(peerOf("p1", { link }), bodyOptions({}));
  expect(stepsOf(host).map((step) => step.text)).toEqual([
    copy("peers.step_online"),
    copy("peers.step_found", { name: NAME }),
    copy("peers.step_answers", { name: NAME }),
    copy("peers.step_linked"),
  ]);
});

test("while trying from one step, the first step is done and the rest waiting", () => {
  const link = { state: "looking" as const };
  const host = renderBody(peerOf("p1", { link }), bodyOptions({}));
  expect(stepsOf(host).map((step) => step.state)).toEqual([
    "done",
    "waiting",
    "waiting",
    "waiting",
  ]);
});

test("a trouble that is being retried does not stop the step at it", () => {
  const link = { state: "trying" as const, trouble: "noAnswer" as const };
  const host = renderBody(peerOf("p1", { link }), bodyOptions({}));
  expect(stepsOf(host).map((step) => step.state)).toEqual(["done", "done", "waiting", "waiting"]);
});

test("connected, there is no list of steps", () => {
  const host = renderBody(peerOf("p1", { albums: ["Trip"] }), bodyOptions({}));
  expect(viewsOf({ root: host, selector: "ol" })).toEqual([]);
});

test("connected, the album names are joined with comma and space in text-muted", () => {
  const host = renderBody(peerOf("p1", { albums: ["Trip", "Family"] }), bodyOptions({}));
  expect(viewsOf({ root: host, selector: "p.text-muted" })).toEqual([
    { text: "Trip, Family", isBroke: false, classes: ["mt-4", "text-sm", "text-muted"] },
  ]);
});

test("connected without albums, no empty paragraph is drawn", () => {
  const host = renderBody(peerOf("p1", { albums: [] }), bodyOptions({}));
  expect(
    viewsOf({ root: host, selector: "p" }).filter((view) => view.classes.includes("text-muted")),
  ).toEqual([]);
});

test("a computer of this person is drawn with the computer face and no initials", () => {
  const host = renderBody(peerOf("p1", {}), bodyOptions({ name: "Mac", isOwnComputer: true }));
  const drawing = findIn({ root: host, selector: "svg.peer-drawing" });
  expect({
    computerFaces: drawing.querySelectorAll("[data-computer-face]").length,
    initials: drawing.querySelectorAll(".peer-initials").length,
  }).toEqual({ computerFaces: 1, initials: 0 });
});

test("a connected computer of this person says what is left to save there, not Connected", () => {
  const connected = peerOf("p1", { link: { state: "connected" } });
  const saves = { photosLeft: 42, albumsLeft: 0 };
  const host = renderBody(connected, bodyOptions({ name: "Mac", isOwnComputer: true, saves }));
  expect(host.textContent).toContain(copy("own_computers.photos_left_here", { n: 42 }));
  expect(host.textContent).not.toContain(copy("peers.connected"));
});

test("a connected peer with no count says Connected, as before", () => {
  const connected = peerOf("p1", { link: { state: "connected" } });
  const host = renderBody(connected, bodyOptions({ name: "Mac", isOwnComputer: true }));
  expect(host.textContent).toContain(copy("peers.connected"));
});

test("a person is drawn with initials and no computer face", () => {
  const host = renderBody(peerOf("p1", {}), bodyOptions({ name: NAME }));
  const drawing = findIn({ root: host, selector: "svg.peer-drawing" });
  expect({
    computerFaces: drawing.querySelectorAll("[data-computer-face]").length,
    initials: drawing.querySelector(".peer-initials")?.textContent,
  }).toEqual({ computerFaces: 0, initials: initialsOf(NAME) });
});

test("a blocked peer on a phone on mobile data is told to switch to WiFi", () => {
  const link = { state: "stuck" as const, trouble: "blocked" as const };
  const onData = renderBody(peerOf("p1", { link }), bodyOptions({ isOnMobileData: true }));
  expect(viewsOf({ root: onData, selector: "p.mt-1" })).toEqual([
    {
      text: copy("peers.blocked_help_wifi"),
      isBroke: false,
      classes: ["mt-1", "text-sm"],
    },
  ]);
  const notKnown = renderBody(peerOf("p1", { link }), bodyOptions({ isOnMobileData: false }));
  expect(viewsOf({ root: notKnown, selector: "p.mt-1" })).toEqual([
    {
      text: copy("peers.blocked_help"),
      isBroke: false,
      classes: ["mt-1", "text-sm"],
    },
  ]);
});

test("a computer of this person that is not reached says to open Justus on it", () => {
  const link = { state: "stuck" as const, trouble: "noAnswer" as const };
  const host = renderBody(
    peerOf("p1", { link }),
    bodyOptions({ name: "Mac", isOwnComputer: true }),
  );
  expect(viewsOf({ root: host, selector: "p.mt-1" })).toEqual([
    {
      text: copy("peers.open_justus_computer_help", { name: "Mac" }),
      isBroke: false,
      classes: ["mt-1", "text-sm"],
    },
  ]);
});

/** How many support buttons the sheet draws. */
function supportCount(host: ParentNode): number {
  return host.querySelectorAll("[data-support]").length;
}

test("a blocked or unclear try has the support button, also while a new try is under way with that trouble", () => {
  const links: PeerLink[] = [
    { state: "stuck", trouble: "blocked" },
    { state: "stuck", trouble: "unclear" },
    { state: "trying", trouble: "blocked" },
    { state: "trying", trouble: "unclear" },
  ];
  const counts = links.map((link) =>
    supportCount(renderBody(peerOf("p1", { link }), bodyOptions({}))),
  );
  expect(counts).toEqual([1, 1, 1, 1]);
});

test("no support button for connected, looking, notFound, noAnswer or mustWait, nor while this phone is offline", () => {
  const links: PeerLink[] = [
    { state: "connected" },
    { state: "looking" },
    { state: "stuck", trouble: "notFound" },
    { state: "stuck", trouble: "noAnswer" },
    { state: "stuck", trouble: "mustWait" },
  ];
  const counts = links.map((link) =>
    supportCount(renderBody(peerOf("p1", { link }), bodyOptions({}))),
  );
  const offlineLinks: PeerLink[] = [
    { state: "stuck", trouble: "blocked" },
    { state: "stuck", trouble: "unclear" },
  ];
  const offline = offlineLinks.map((link) =>
    supportCount(renderBody(peerOf("p1", { link }), bodyOptions({ isOnline: false }))),
  );
  expect([...counts, ...offline]).toEqual([0, 0, 0, 0, 0, 0, 0]);
});

test("tapping the support button asks for support once", () => {
  let asked = 0;
  const link: PeerLink = { state: "stuck", trouble: "blocked" };
  const host = renderBody(
    peerOf("p1", { link }),
    bodyOptions({
      askSupport: () => {
        asked++;
      },
    }),
  );
  findIn({ root: host, selector: "[data-support]" }).click();
  expect(asked).toBe(1);
});
