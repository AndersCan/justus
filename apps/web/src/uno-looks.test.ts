import { expect, it } from "vite-plus/test";
import uno from "../uno.config.ts";

const CARD = "rounded-surface bg-surface ring-1 ring-line";
const shortcuts = new Map(Object.entries(uno.shortcuts ?? {}));
const BTN =
  "inline-flex items-center justify-center gap-2 font-medium rounded-control cursor-pointer select-none transition duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:ring-offset-0 active:scale-98 disabled:pointer-events-none disabled:opacity-50";

it("the shared card, warning card, section heading and coral button look exactly as design builds them", () => {
  expect({
    "ui-card": shortcuts.get("ui-card"),
    "ui-card-warning": shortcuts.get("ui-card-warning"),
    "ui-label": shortcuts.get("ui-label"),
    "ui-btn-action": shortcuts.get("ui-btn-action"),
  }).toEqual({
    "ui-card": CARD,
    "ui-card-warning": `${CARD} border-l-4 border-l-warn`,
    "ui-label": "text-xs font-semibold uppercase tracking-wider text-muted",
    "ui-btn-action": `${BTN} bg-action text-on-action min-h-touch px-4 py-2.5 text-sm`,
  });
});

it("the button shortcuts are primary, ghost and action: ui-btn is gone", () => {
  expect(Object.keys(uno.shortcuts ?? {}).filter((k) => k.startsWith("ui-btn"))).toEqual([
    "ui-btn-primary",
    "ui-btn-ghost",
    "ui-btn-action",
  ]);
});
