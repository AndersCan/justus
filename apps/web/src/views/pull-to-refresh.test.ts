// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { render } from "lit-html";
import { copy } from "../copy/copy";
import { refreshActor } from "../machines/refresh-machine";
import { open } from "../machines/router-machine";
import { statusRegion } from "./announce";
import { refreshButton, startPullToRefresh } from "./pull-to-refresh";
import { sharingView } from "./sharing";

const hoisted = vi.hoisted(() => ({
  gateway: {},
  refreshEverything: vi.fn(async (): Promise<[unknown, unknown]> => [null, true]),
  reconnect: vi.fn<() => void>(),
}));
vi.mock("../transport", () => ({ reconnect: hoisted.reconnect }));
vi.mock("../gateway", () => ({ gateway: hoisted.gateway }));
vi.mock("../machines/refresh-everything", () => ({ refreshEverything: hoisted.refreshEverything }));

interface PullOptions {
  toY: number;
}

/** A finger pulls from (100, 100) down to `toY`, then lets go. */
function pullDown(page: HTMLElement, options: PullOptions): void {
  const { toY } = options;
  const points = (y: number) => [{ clientX: 100, clientY: y }];
  for (const [type, y] of [
    ["touchstart", 100],
    ["touchmove", toY],
    ["touchend", toY],
  ] as const) {
    const event = new Event(type, { cancelable: true, bubbles: true });
    Object.defineProperty(event, "touches", { value: type === "touchend" ? [] : points(y) });
    page.dispatchEvent(event);
  }
}

function statusText(): string | null | undefined {
  return document.querySelector("[data-announce]")?.textContent;
}

async function waitForRefreshToEnd(): Promise<void> {
  await vi.waitFor(() => expect(refreshActor.snapshot().path[0]).toBe("resting"), {
    timeout: 3000,
  });
}

let page: HTMLElement;

beforeEach(() => {
  hoisted.refreshEverything.mockClear();
  hoisted.reconnect.mockClear();
  open("/", { replace: true });
  render(statusRegion(), document.body.appendChild(document.createElement("div")));
  page = document.createElement("div");
  document.body.appendChild(page);
  Object.defineProperty(window, "innerHeight", { value: 844, configurable: true, writable: true });
  Object.defineProperty(window, "scrollY", { value: 0, configurable: true, writable: true });
});

afterEach(async () => {
  await waitForRefreshToEnd();
  document.body.innerHTML = "";
});

describe("refreshButton", () => {
  it("brings a stopped connection back before it reads the lists again", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(refreshButton({ disabled: false }), host);
    await vi.waitFor(() => expect(host.querySelector("button")).not.toBeNull());
    host.querySelector("button")?.click();
    await vi.waitFor(() => expect(hoisted.refreshEverything).toHaveBeenCalledTimes(1));
    expect(hoisted.reconnect).toHaveBeenCalledTimes(1);
    expect(hoisted.reconnect).toHaveBeenCalledBefore(hoisted.refreshEverything);
  });

  it("renders a button labelled Refresh", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(refreshButton({ disabled: false }), host);
    await vi.waitFor(() => expect(host.querySelector("button")).not.toBeNull());
    const button = host.querySelector("button");
    expect(button?.getAttribute("aria-label")).toBe("Refresh");
    expect(button?.getAttribute("aria-label")).toBe(copy("gallery.refresh"));
  });

  it("is disabled when the option says so", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(refreshButton({ disabled: true }), host);
    await vi.waitFor(() => expect(host.querySelector("button")).not.toBeNull());
    expect(host.querySelector("button")?.disabled).toBe(true);
  });

  it("a click asks for a refresh", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(refreshButton({ disabled: false }), host);
    await vi.waitFor(() => expect(host.querySelector("button")).not.toBeNull());
    host.querySelector<HTMLButtonElement>("button")?.click();
    expect(refreshActor.snapshot().path[0]).toBe("refreshing");
    expect(hoisted.refreshEverything).toHaveBeenCalledTimes(1);
    await waitForRefreshToEnd();
  });

  it("says Refreshing once for three presses during one refresh", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(refreshButton({ disabled: false }), host);
    await vi.waitFor(() => expect(host.querySelector("button")).not.toBeNull());
    const line = document.querySelector("[data-announce]");
    if (line === null) throw new Error("no status line");
    let announced = 0;
    let text = "";
    Object.defineProperty(line, "textContent", {
      configurable: true,
      get: () => text,
      set: (value: string) => {
        if (value === copy("refresh.refreshing")) announced += 1;
        text = value;
      },
    });
    const button = host.querySelector<HTMLButtonElement>("button");
    button?.click();
    button?.click();
    button?.click();
    await new Promise((done) => requestAnimationFrame(done));
    Reflect.deleteProperty(line, "textContent");
    expect(announced).toBe(1);
    await waitForRefreshToEnd();
  });
});

describe("Sharing page Refresh button", () => {
  it("is on the albums tab", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(sharingView("albums"), host);
    await vi.waitFor(() => expect(host.querySelector("[data-refresh-button]")).not.toBeNull());
    expect(host.querySelectorAll("[data-refresh-button]")).toHaveLength(1);
  });

  it("is not on the join tab", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(sharingView("join"), host);
    await vi.waitFor(() => expect(host.querySelector("h1")).not.toBeNull());
    expect(host.querySelector("[data-refresh-button]")).toBeNull();
  });
});

describe("startPullToRefresh", () => {
  it("says Refreshed on the status line when the refresh ends well", async () => {
    startPullToRefresh(page);
    pullDown(page, { toY: 400 });
    await vi.waitFor(() => expect(statusText()).toBe("Refreshed"), { timeout: 3000 });
  });

  it("toasts that it could not refresh when the refresh fails", async () => {
    hoisted.refreshEverything.mockResolvedValueOnce([new Error("a list did not load"), null]);
    startPullToRefresh(page);
    pullDown(page, { toY: 400 });
    await vi.waitFor(
      () => expect(document.body.textContent).toContain(copy("refresh.could_not_refresh")),
      { timeout: 3000 },
    );
    expect(statusText()).not.toBe("Refreshed");
  });

  it("refuses a pull on the settings page", async () => {
    open("/settings");
    startPullToRefresh(page);
    pullDown(page, { toY: 400 });
    expect(page.dataset.pull).toBeUndefined();
    expect(hoisted.refreshEverything).not.toHaveBeenCalled();
  });

  it("refuses a pull with an open dialog", async () => {
    const dialog = document.createElement("dialog");
    dialog.setAttribute("open", "");
    document.body.appendChild(dialog);
    startPullToRefresh(page);
    pullDown(page, { toY: 400 });
    expect(page.dataset.pull).toBeUndefined();
    expect(hoisted.refreshEverything).not.toHaveBeenCalled();
  });

  it("refuses a pull when the page is scrolled down", async () => {
    Object.defineProperty(window, "scrollY", { value: 40, configurable: true, writable: true });
    startPullToRefresh(page);
    pullDown(page, { toY: 400 });
    expect(page.dataset.pull).toBeUndefined();
    expect(hoisted.refreshEverything).not.toHaveBeenCalled();
  });

  it("allows a pull on the gallery page", async () => {
    open("/");
    startPullToRefresh(page);
    pullDown(page, { toY: 400 });
    expect(hoisted.refreshEverything).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(statusText()).toBe("Refreshed"), { timeout: 3000 });
  });

  it("a second pull while the first one refreshes is taken from the browser and asks nothing more", async () => {
    startPullToRefresh(page);
    pullDown(page, { toY: 400 });
    expect(page.dataset.pull).toBe("holding");
    const points = (y: number) => [{ clientX: 100, clientY: y }];
    const start = new Event("touchstart", { bubbles: true });
    Object.defineProperty(start, "touches", { value: points(100) });
    page.dispatchEvent(start);
    const move = new Event("touchmove", { bubbles: true, cancelable: true });
    Object.defineProperty(move, "touches", { value: points(200) });
    page.dispatchEvent(move);
    expect(move.defaultPrevented).toBe(true);
    expect(page.dataset.pull).toBe("holding");
    expect(hoisted.refreshEverything).toHaveBeenCalledTimes(1);
    await waitForRefreshToEnd();
  });

  it("allows a pull on the sharing page", async () => {
    open("/sharing");
    startPullToRefresh(page);
    pullDown(page, { toY: 400 });
    expect(hoisted.refreshEverything).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(statusText()).toBe("Refreshed"), { timeout: 3000 });
  });
});
