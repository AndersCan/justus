// @vitest-environment happy-dom
import { render } from "lit-html";
import { expect, test, vi } from "vite-plus/test";

vi.mock("../gateway", () => ({ gateway: {} }));

const { originalsSwitch } = await import("./settings");
const { kidModeCard } = await import("../kid-mode/kid-mode-card");
const { kidModeActor } = await import("../kid-mode/kid-mode");

test.each([
  { row: "Originals albums", draw: originalsSwitch },
  { row: "Kid mode", draw: () => kidModeCard(kidModeActor.snapshot()) },
])("$row is a drawn switch, and says on or off to a screen reader only", ({ draw }) => {
  const host = document.createElement("div");
  render(draw(), host);
  const row = host.querySelector("[role=switch]");
  expect(row?.getAttribute("aria-checked")).toBe("false");
  expect(row?.querySelector("[aria-hidden=true].rounded-full")).not.toBeNull();
  expect(row?.textContent).not.toMatch(/\b(On|Off)\b/);
});
