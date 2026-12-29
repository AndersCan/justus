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
  expect(host.textContent).toContain("Trying again.");
  expect(host.textContent).not.toContain("secret worker detail");
  // It stands alone: a log that could not be read is not known to be empty.
  expect(host.textContent).not.toContain("No log entries yet.");
  expect(host.textContent?.split("Couldn't load logs")).toHaveLength(2);
});

test("an empty log offers no technical entries", async () => {
  render(logsPage(), host);
  await vi.waitFor(() => expect(host.textContent).toContain("No log entries yet."));
  expect(host.textContent).not.toContain("technical entries");
});

test("Copy takes the technical entries along while they are hidden", async () => {
  const line = { ts: 1000, level: "info", source: "backend" };
  const plain = { ...line, seq: 1, message: "[p2p] connect.open | Connected to the other phone." };
  const technical = { ...line, seq: 2, level: "debug", source: "web", message: "lookup ms=5" };
  view.mockResolvedValue([null, { entries: [plain, technical] }]);
  const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  render(logsPage(), host);
  await vi.waitFor(() => expect(host.textContent).toContain("Show technical entries (1)"));
  expect(host.textContent).not.toContain("lookup ms=5");
  button("Copy").click();
  const time = "1970-01-01T00:00:01.000";
  expect(writeText).toHaveBeenCalledWith(
    `${time} INFO (backend) ${plain.message}\n${time} DEBUG (web) ${technical.message}`,
  );
  writeText.mockRestore();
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

test("the log box scrolls inside a page of the screen's height", () => {
  render(logsPage(), host);
  const box = host.querySelector(".overflow-auto");
  expect(box?.className).not.toContain("max-h-80");
  expect(box?.className).toContain("flex-1");
  // With only a least height the page grows with the log, and the box never scrolls.
  expect(box?.parentElement?.className).toMatch(/(^| )h-\[calc\(100dvh/);
});

test("a scroll down holds the log still, a jump to its top does not", () => {
  render(logsPage(), host);
  const box = host.querySelector(".overflow-auto");
  if (box === null) throw new Error("no log box");
  const held = [0, 40].map((scrollTop) => {
    box.scrollTop = scrollTop;
    box.dispatchEvent(new Event("scroll"));
    return logsController.actor.snapshot().context.paused;
  });
  logsController.setPaused(false);
  expect(held).toEqual([false, true]);
});

test("loads that go on failing are written to the console once", async () => {
  vi.useFakeTimers();
  const written = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    view.mockResolvedValue([null, { entries: [] }]);
    render(logsPage(), host);
    await vi.advanceTimersByTimeAsync(0);
    view.mockResolvedValue([new Error("no answer"), null]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(view.mock.calls.length).toBeGreaterThan(3);
    expect(written).toHaveBeenCalledTimes(1);
  } finally {
    written.mockRestore();
    vi.useRealTimers();
  }
});

test("the log is live again at the next visit, also after a scroll held it still", () => {
  open("/settings/log", { replace: true });
  render(logsPage(), host);
  logsController.setPaused(true);
  open("/settings");
  expect(logsController.actor.snapshot().context.paused).toBe(false);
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
