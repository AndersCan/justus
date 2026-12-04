// @vitest-environment happy-dom
import { expect, test } from "vite-plus/test";
import { inspectFile } from "@mantaq/inspect";
import { join } from "node:path";
import { mountViewer } from "@mantaq/viz/viewer";
import { VIZ_SCHEMA_VERSION } from "@mantaq/viz";

const root = join(import.meta.dirname, "..");
const joinFile = "apps/web/src/machines/sharing/join-request-machine.ts";
const screen = { width: 632, height: 464 };
const barScreens = 15.5;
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

test("join is drawn within 15.5 screens with no overlapping parts", async () => {
  const loaded = await inspectFile(join(root, joinFile), { fuzz: false });
  const host = document.createElement("div");
  host.style.width = `${screen.width}px`;
  host.style.height = `${screen.height}px`;
  document.body.append(host);
  for (const machine of loaded.machines) {
    mountViewer(host, { schemaVersion: VIZ_SCHEMA_VERSION, machines: [machine] });
    const svg = host.querySelector("svg");
    if (svg === null) throw new Error(`${machine.id}: nothing drawn`);
    const screens = screensOf(drawingOf(svg));
    const overlaps = svg.getAttribute("data-overlaps") ?? "0";
    expect(`${machine.id}: ${overlaps} overlaps`).toBe(`${machine.id}: 0 overlaps`);
    expect(
      screens > barScreens ? `${machine.id}: ${screens} screens, bar ${barScreens}` : "ok",
    ).toBe("ok");
    host.replaceChildren();
  }
}, 120_000);
