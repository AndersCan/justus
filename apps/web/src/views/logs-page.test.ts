// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";

const { view, clear } = vi.hoisted(() => ({ view: vi.fn(), clear: vi.fn() }));
vi.mock("../gateway", () => ({ gateway: { logs: { view, clear, save: vi.fn() }, share: {} } }));
vi.mock("./toast", () => ({ toast: vi.fn() }));
const { logsPage, logsController, logsRow } = await import("./logs");
const { open, parsePath } = await import("../machines/router-machine");

let host: HTMLElement;

beforeEach(() => {
  view.mockReset();
  clear.mockReset();
  view.mockResolvedValue([null, { entries: [] }]);
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(() => {
  logsController.stop();
  host.remove();
});

function button(label: string): HTMLButtonElement {
  const found = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
  if (!found) throw new Error(`no ${label} button`);
  return found;
}

test("/settings/log is the Logs page", () => {
  expect(parsePath("/settings/log")).toEqual({ route: "logs", params: {} });
});

test("the Settings row opens /settings/log and Back returns to Settings", () => {
  render(logsRow(), host);
  const row = host.querySelector("a");
  expect(parsePath(row?.getAttribute("href") ?? "")).toEqual({ route: "logs", params: {} });
  render(logsPage(), host);
  const back = [...host.querySelectorAll("a")].find((a) => a.textContent?.trim() === "← Settings");
  expect(parsePath(back?.getAttribute("href") ?? "")).toEqual({ route: "settings", params: {} });
});

test("a failed load shows plain words and no raw error text", async () => {
  view.mockResolvedValue([new Error("secret worker detail"), null]);
  render(logsPage(), host);
  await vi.waitFor(() => expect(host.textContent).toContain("Couldn't load logs"));
  expect(host.textContent).toContain("Retrying by itself");
  expect(host.textContent).not.toContain("secret worker detail");
});

test("Clear sits outside the Copy and Download group", () => {
  render(logsPage(), host);
  const clearButton = button("Clear log");
  expect(clearButton.parentElement).not.toBe(button("Copy").parentElement);
  expect(clearButton.parentElement).not.toBe(button("Download").parentElement);
  expect(clearButton.className).toContain("text-danger-fg");
});

test("a failed Clear does not show the failed-load text", async () => {
  clear.mockResolvedValue([new Error("disk full"), null]);
  render(logsPage(), host);
  button("Clear log").click();
  await vi.waitFor(() => expect(clear).toHaveBeenCalled());
  await new Promise((r) => setTimeout(r, 0));
  expect(host.textContent).not.toContain("Couldn't load logs");
});

test("Clear log is behind More, not in the open row", () => {
  render(logsPage(), host);
  const clearButton = button("Clear log");
  expect(clearButton.closest("details")).not.toBeNull();
  expect(clearButton.closest("details")?.hasAttribute("open")).toBe(false);
});

test("the log box fills the page instead of a fixed height", () => {
  render(logsPage(), host);
  const box = host.querySelector(".overflow-auto");
  expect(box?.className).not.toContain("max-h-80");
  expect(box?.className).toContain("flex-1");
});

test("leaving the Logs page for Settings stops the polling", async () => {
  vi.useFakeTimers();
  try {
    open("/settings/log", { replace: true });
    render(logsPage(), host);
    await vi.advanceTimersByTimeAsync(0);
    expect(view.mock.calls.length).toBeGreaterThan(0);
    open("/settings");
    const before = view.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(view.mock.calls.length).toBe(before);
  } finally {
    vi.useRealTimers();
  }
});
