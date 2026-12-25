// @vitest-environment happy-dom
import { beforeEach, expect, test, vi } from "vite-plus/test";

vi.mock("../gateway", () => ({ gateway: { lock: {}, prefs: { write: vi.fn() } } }));

/** The page as a new start of the app loads it. */
async function start(wasOn: boolean) {
  vi.resetModules();
  document.body.replaceChildren();
  history.replaceState(null, "", "/albums");
  if (wasOn) localStorage.setItem("justus:kid-mode", "on");
  const { kidMode, kidModeActor } = await import("./kid-mode");
  const { invitesNow, startKidMode } = await import("./start-kid-mode");
  const opened: string[] = [];
  startKidMode({ openInvite: (link) => opened.push(link) });
  async function turnOff() {
    kidMode.switchTapped();
    await kidModeActor.settled();
    kidMode.slidToTheEnd();
  }
  return { opened, invitesNow, turnOff };
}

function invite(link: string) {
  window.dispatchEvent(new CustomEvent("justus:invite", { detail: link }));
}

beforeEach(() => localStorage.clear());

test("an invite link opened while Kid mode is on waits, also over a restart, and opens when it is off", async () => {
  const first = await start(true);
  const heard = vi.fn();
  window.addEventListener("justus:invite", heard, { once: true });
  invite("justus://join/abc");
  expect(heard).not.toHaveBeenCalled();
  expect(first.opened).toEqual([]);

  const second = await start(true);
  expect(second.opened).toEqual([]);
  await second.turnOff();
  expect(second.opened).toEqual(["justus://join/abc"]);
  expect((await start(false)).opened).toEqual([]);
});

test("an invite link that started the app waits too", async () => {
  const { invitesNow, opened, turnOff } = await start(true);
  Object.assign(window, { __justusInvite: "justus://join/cold" });
  expect(invitesNow(undefined)).toBeUndefined();
  expect("__justusInvite" in window).toBe(false);
  await turnOff();
  expect(opened).toEqual(["justus://join/cold"]);
});

test("with Kid mode off an invite link goes straight on", async () => {
  const { invitesNow } = await start(false);
  expect(invitesNow("justus://join/now")).toBe("justus://join/now");
});

interface Tap {
  href: string;
  attributes?: Record<string, string>;
}

/** Whether a tap on this link is stopped before the page or the phone sees it. */
function isStopped(tap: Tap) {
  const link = document.createElement("a");
  link.href = tap.href;
  for (const [name, value] of Object.entries(tap.attributes ?? {})) link.setAttribute(name, value);
  document.body.append(link);
  const reached = vi.fn((event: Event) => event.preventDefault());
  link.addEventListener("click", reached);
  link.click();
  return reached.mock.calls.length === 0;
}

test("links out of the app and downloads do nothing, links inside work", async () => {
  await start(true);
  const tapped = {
    store: isStopped({ href: "https://example.com/" }),
    window: isStopped({ href: "/albums", attributes: { target: "_blank" } }),
    download: isStopped({ href: "/albums", attributes: { download: "" } }),
    album: isStopped({ href: "/albums/a" }),
  };
  expect(tapped).toEqual({ store: true, window: true, download: true, album: false });
});

test("a long press offers no menu", async () => {
  await start(true);
  const press = new Event("contextmenu", { bubbles: true, cancelable: true });
  document.body.dispatchEvent(press);
  expect(press.defaultPrevented).toBe(true);
});

test("Back to a page with things to change leads to Photos", async () => {
  await start(true);
  const { open } = await import("../machines/router-machine");
  open("/sharing");
  await vi.waitFor(() => expect(location.pathname).toBe("/albums"));
  open("/settings");
  await Promise.resolve();
  expect(location.pathname).toBe("/settings");
});
