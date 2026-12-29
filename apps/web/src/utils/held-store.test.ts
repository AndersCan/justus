import type { DevicePrefChange, DevicePrefValues } from "@justus/core";
import { beforeEach, expect, test } from "vite-plus/test";
import { connectDevicePrefs, loadDevicePrefs } from "./device-prefs";
import { heldCameLate, heldStore } from "./held-store";

const NAME = "justus:held-declines";
let file: DevicePrefValues;
let writes: DevicePrefChange[];

beforeEach(() => {
  file = {};
  writes = [];
  connectDevicePrefs((change) => {
    writes.push(change);
    file = { ...file, [change.key]: change.value };
  });
});

/** The page of one start of the app: its storage is empty, as the port is new. */
function emptyPage(): Pick<Storage, "getItem" | "setItem"> {
  const kept = new Map<string, string>();
  return {
    getItem: (name) => kept.get(name) ?? null,
    setItem: (name, value) => void kept.set(name, value),
  };
}

interface StartOptions {
  read: () => Promise<DevicePrefValues | undefined>;
}

async function startApp(options: StartOptions) {
  const storage = emptyPage();
  await loadDevicePrefs({ ...options, storage, waitMs: 10 });
  return heldStore({ key: "held-declines", storage });
}

test("what was held when the app closed is there at the next start", async () => {
  const before = await startApp({ read: () => Promise.resolve(file) });
  before.setItem(NAME, '["ben"]');
  const after = await startApp({ read: () => Promise.resolve(file) });
  expect(after.getItem(NAME)).toBe('["ben"]');
});

test("what was sent or taken back is not there at the next start", async () => {
  const before = await startApp({ read: () => Promise.resolve(file) });
  before.setItem(NAME, '["ben"]');
  before.removeItem(NAME);
  const after = await startApp({ read: () => Promise.resolve(file) });
  expect(after.getItem(NAME)).toBe("[]");
});

test("a start that could not read the file in time does not empty it", async () => {
  file = { "held-declines": '["ben"]' };
  const store = await startApp({ read: () => new Promise(() => {}) });
  store.removeItem(NAME);
  expect(writes).toEqual([]);
});

test("a No that was read too late is over: its request shows again", async () => {
  file = { "held-declines": '["ben"]' };
  heldCameLate(file, { storage: emptyPage() });
  const next = await startApp({ read: () => Promise.resolve(file) });
  expect(next.getItem(NAME)).toBe("[]");
});

test("the same list is saved once", async () => {
  const store = await startApp({ read: () => Promise.resolve(file) });
  store.setItem(NAME, '["ben"]');
  store.setItem(NAME, '["ben"]');
  expect(writes).toHaveLength(1);
});
