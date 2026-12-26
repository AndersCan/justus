// @vitest-environment happy-dom
import { expect, test } from "vite-plus/test";
import { VIZ_SCHEMA_VERSION, type VizMachine } from "@mantaq/viz";
import { inspectFile } from "@mantaq/inspect";
import { join } from "node:path";
import { mountViewer } from "@mantaq/viz/viewer";
import { readFileSync } from "node:fs";
import { joinRequestMachine } from "../apps/web/src/machines/sharing/join-request-machine.ts";
import { contextKeyDiff, frame, screensCovered } from "./join-screens-lib.ts";

const root = join(import.meta.dirname, "..");
const manifest: Record<string, string[]> = JSON.parse(
  readFileSync(join(root, "docs/flows/manifest.json"), "utf8"),
);
const machineFiles = [...new Set(Object.values(manifest).flat())];
const joinFile = "apps/web/src/machines/sharing/join-request-machine.ts";
/** A guide at the default 16px root font only: the drawing is rem-sized, so a larger font draws it wider (#1152). */
const barScreens = 15.5;
/** The viewer sizes rem and em at 16px; happy-dom does not run that CSS. */
const pixelsPerRem = 16;

interface PositiveAttr {
  svg: SVGSVGElement;
  name: string;
}

/** A positive number from an attribute; a missing or bad one throws rather than passing as NaN. */
function positiveAttr(options: PositiveAttr): number {
  const raw = options.svg.getAttribute(options.name);
  const number = Number(raw);
  if (!(number > 0)) throw new Error(`svg ${options.name} is not a positive number: ${raw}`);
  return number;
}

/** Mounts one machine in a frame-sized host and returns the graph `<svg>` the viewer draws. */
function drawnSvg(machine: VizMachine): SVGSVGElement {
  const host = document.createElement("div");
  host.style.width = `${frame.width}px`;
  host.style.height = `${frame.height}px`;
  document.body.replaceChildren(host);
  mountViewer(host, { schemaVersion: VIZ_SCHEMA_VERSION, machines: [machine] });
  const svg = host.querySelector<SVGSVGElement>("svg.graph");
  if (svg === null) throw new Error(`${machine.id}: nothing drawn`);
  return svg;
}

test("every manifest machine draws with no overlapping parts", async () => {
  const files = await Promise.all(
    machineFiles.map((file) => inspectFile(join(root, file), { fuzz: false })),
  );
  for (const machine of files.flatMap((file) => file.machines)) {
    const svg = drawnSvg(machine);
    expect({
      machine: machine.id,
      overlaps: svg.getAttribute("data-overlaps") ?? undefined,
    }).toEqual({ machine: machine.id, overlaps: undefined });
  }
}, 120_000);

test("join is drawn within 15.5 screens", async () => {
  const { machines } = await inspectFile(join(root, joinFile), { fuzz: false });
  expect(machines).toHaveLength(1);
  const [machine] = machines;
  if (machine === undefined) throw new Error(`${joinFile}: no machine`);
  const svg = drawnSvg(machine);
  const screens = screensCovered({
    style: svg.getAttribute("style") ?? "",
    svgWidth: positiveAttr({ svg, name: "width" }),
    svgHeight: positiveAttr({ svg, name: "height" }),
    pixelsPerRem,
  });
  expect(screens, `${machine.id}: screens ${screens.toFixed(2)}`).toBeLessThanOrEqual(barScreens);
}, 120_000);

test("join's Context lists error, detail and asks, and no page", async () => {
  const { machines } = await inspectFile(join(root, joinFile), { fuzz: false });
  const [machine] = machines;
  if (machine === undefined) throw new Error(`${joinFile}: no machine`);
  const host = document.createElement("div");
  document.body.replaceChildren(host);
  mountViewer(host, { schemaVersion: VIZ_SCHEMA_VERSION, machines: [machine] });
  const context = host.querySelector<HTMLElement>('[data-tab-panel="context"]');
  if (context === null) throw new Error(`${machine.id}: no Context tab`);
  const names = [...context.querySelectorAll<HTMLElement>("[data-context-key]")].map(
    (row) => row.dataset.contextKey ?? "",
  );
  expect(names).toEqual(["error", "detail", "asks"]);
  const runtime = joinRequestMachine.create().snapshot().context;
  expect(contextKeyDiff(runtime, names)).toEqual({ missing: [], extra: [] });
}, 120_000);
