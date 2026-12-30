// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vite-plus/test";

const phone = vi.hoisted(() => ({ file: Promise.withResolvers<unknown>() }));

vi.mock("./main", () => ({}));
vi.mock("./utils/app-start", () => ({ isAppStart: () => true }));
vi.mock("./gateway", () => ({
  gateway: {
    prefs: { read: () => phone.file.promise, write: () => Promise.resolve([undefined, {}]) },
  },
}));

import { shownTheme } from "./utils/theme";

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

test("a theme read after the app has started is shown then, so the Android app is told it too", async () => {
  vi.useFakeTimers();
  await import("./boot");
  await vi.advanceTimersByTimeAsync(2_000);
  expect(shownTheme()).toBe("system");
  vi.useRealTimers();
  phone.file.resolve([undefined, { values: { theme: "dark" } }]);
  await vi.waitFor(() => expect(shownTheme()).toBe("dark"));
});
