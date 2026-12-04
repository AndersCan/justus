// @vitest-environment happy-dom
import { expect, test } from "vite-plus/test";
import { VIZ_SCHEMA_VERSION, type VizMachine } from "@mantaq/viz";
import { inspectFile } from "@mantaq/inspect";
import { join } from "node:path";
import { mountViewer } from "@mantaq/viz/viewer";
import { readFileSync } from "node:fs";

const root = join(import.meta.dirname, "..");
const manifest: Record<string, string[]> = JSON.parse(
  readFileSync(join(root, "docs/flows/manifest.json"), "utf8"),
);
const machineFiles = [...new Set(Object.values(manifest).flat())];
const joinFile = "apps/web/src/machines/sharing/join-request-machine.ts";
const screen = { width: 632, height: 464 };
const barScreens = 15.5;
/** Machines that already draw overlapping parts on main, pinned to their count; a new overlap or a grown count fails. */
const knownOverlaps: Record<string, string> = { people: "1" };
/** The viewer's CSS sizes rem and em at 16px; happy-dom does not run that CSS. */
const pixelsPerRem = 16;

interface Drawing {
  floor: number;
  cap: number;
  natural: { width: number; height: number };
}

interface StyleLength {
  style: string;
  name: string;
}

function lengthIn(options: StyleLength): number {
  const match = new RegExp(`--${options.name}:\\s*([\\d.]+)(rem|em|px)`).exec(options.style);
  if (match === null) throw new Error(`no --${options.name} in the drawing's style`);
  return Number(match[1]) * (match[2] === "px" ? 1 : pixelsPerRem);
}

function drawingOf(svg: SVGSVGElement): Drawing {
  const style = svg.getAttribute("style") ?? "";
  return {
    floor: lengthIn({ style, name: "graph-floor" }),
    cap: lengthIn({ style, name: "graph-cap" }),
    natural: {
      width: Number(svg.getAttribute("width")),
      height: Number(svg.getAttribute("height")),
    },
  };
}

/**
 * Screens the drawing covers: the viewer's `clamp(floor, 100%, cap)` width, with
 * the window as the 100%, at the drawing's own aspect ratio.
 */
function screensOf(drawing: Drawing): number {
  const width = Math.max(drawing.floor, Math.min(screen.width, drawing.cap));
  const height = (width * drawing.natural.height) / drawing.natural.width;
  return Math.round(((width * height) / (screen.width * screen.height)) * 100) / 100;
}

function mountHost(): HTMLDivElement {
  const host = document.createElement("div");
  host.style.width = `${screen.width}px`;
  host.style.height = `${screen.height}px`;
  document.body.append(host);
  return host;
}

function drawnSvg(host: HTMLElement, machine: VizMachine): SVGSVGElement {
  host.replaceChildren();
  mountViewer(host, { schemaVersion: VIZ_SCHEMA_VERSION, machines: [machine] });
  const svg = host.querySelector("svg");
  if (svg === null) throw new Error(`${machine.id}: nothing drawn`);
  return svg;
}

test("every manifest machine draws with no overlapping parts, bar the pinned ones", async () => {
  const loaded = await Promise.all(
    machineFiles.map((file) => inspectFile(join(root, file), { fuzz: false })),
  );
  const host = mountHost();
  const found: Record<string, string> = {};
  for (const machine of loaded.flatMap((file) => file.machines)) {
    found[machine.id] = drawnSvg(host, machine).getAttribute("data-overlaps") ?? "none";
  }
  const expected = Object.fromEntries(
    Object.keys(found).map((id) => [id, knownOverlaps[id] ?? "none"]),
  );
  expect(found).toEqual(expected);
}, 120_000);

test("join is drawn within 15.5 screens", async () => {
  const loaded = await inspectFile(join(root, joinFile), { fuzz: false });
  const [machine] = loaded.machines;
  if (machine === undefined) throw new Error(`${joinFile}: no machine`);
  const screens = screensOf(drawingOf(drawnSvg(mountHost(), machine)));
  expect(screens > barScreens ? `${machine.id}: ${screens} screens, bar ${barScreens}` : "ok").toBe(
    "ok",
  );
}, 120_000);
