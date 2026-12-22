// @vitest-environment happy-dom
import type { DevicePrefChange, DevicePrefValues } from "@justus/core";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

/** The app's modules as a new launch loads them, on an origin whose `localStorage` is empty. */
async function launch(phone: DevicePrefValues) {
  localStorage.clear();
  vi.resetModules();
  const devicePrefs = await import("./device-prefs");
  devicePrefs.connectDevicePrefs((change) => {
    phone[change.key] = change.value;
  });
  await devicePrefs.loadDevicePrefs({
    read: () => Promise.resolve({ ...phone }),
    storage: localStorage,
    waitMs: 1_000,
  });
  return import("../machines/prefs-machine");
}

beforeEach(() => localStorage.clear());

describe("device prefs across launches", () => {
  test("choices made in one launch are there in the next, on an empty localStorage", async () => {
    const phone: DevicePrefValues = {};
    const first = await launch(phone);
    expect(first.prefsActor.snapshot().context.termsAccepted).toBeUndefined();
    first.prefs.acceptTerms();
    first.prefs.setTheme("dark");
    first.prefs.setSort("taken");
    first.prefs.setDensity("compact");
    first.prefs.setPicture("data:image/jpeg;base64,AA");
    (await import("../views/welcome")).markWelcomeSeen();

    const second = await launch(phone);
    expect(second.prefsActor.snapshot().context).toEqual({
      termsAccepted: 1,
      theme: "dark",
      sort: "taken",
      density: "compact",
      picture: "data:image/jpeg;base64,AA",
    });
    expect((await import("../views/welcome")).hasSeenWelcome()).toBe(true);
  });

  test("a theme set back to system and a removed picture stay that way", async () => {
    const phone: DevicePrefValues = { theme: "dark", "profile-picture": "data:image/png;base64,A" };
    const first = await launch(phone);
    first.prefs.setTheme("system");
    first.prefs.setPicture("");
    const { theme, picture } = (await launch(phone)).prefsActor.snapshot().context;
    expect({ theme, picture }).toEqual({ theme: "system", picture: "" });
  });
});

describe("loadDevicePrefs", () => {
  test("the phone's choice wins, and one only the page has is sent to the phone", async () => {
    const { connectDevicePrefs, loadDevicePrefs } = await import("./device-prefs");
    const sent: DevicePrefChange[] = [];
    connectDevicePrefs((change) => sent.push(change));
    localStorage.setItem("justus:theme", "light");
    localStorage.setItem("justus:terms-accepted", "1");
    await loadDevicePrefs({
      read: () => Promise.resolve({ theme: "dark" }),
      storage: localStorage,
      waitMs: 1_000,
    });
    expect(localStorage.getItem("justus:theme")).toBe("dark");
    expect(sent).toEqual([{ key: "terms-accepted", value: "1" }]);
  });

  test.each([
    ["fails", () => Promise.resolve(undefined)],
    ["never answers", () => new Promise<undefined>(() => {})],
  ])("a read that %s leaves the page's choices and lets the app start", async (_name, read) => {
    const { loadDevicePrefs } = await import("./device-prefs");
    localStorage.setItem("justus:theme", "light");
    await loadDevicePrefs({ read, storage: localStorage, waitMs: 5 });
    expect(localStorage.getItem("justus:theme")).toBe("light");
  });
});
