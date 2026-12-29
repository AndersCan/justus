// @vitest-environment happy-dom
import { render } from "lit-html";
import { expect, test, vi } from "vite-plus/test";
import type { LockStatus } from "@justus/core";

vi.mock("../gateway", () => ({ gateway: { lock: { status: vi.fn(), setEnabled: vi.fn() } } }));

import { appLockSection, refreshAppLock } from "./app-lock";

const status = (s: LockStatus) => () => Promise.resolve([null, s] as [null, LockStatus]);

test("the App lock switch is drawn on only when it is on", async () => {
  Object.assign(window, { BareShell: true });
  const host = document.createElement("div");
  function look() {
    const row = host.querySelector("[role=switch]");
    const isDrawnOn = row?.querySelector(".bg-accent") !== null;
    return { said: row?.getAttribute("aria-checked"), isDrawnOn };
  }
  await refreshAppLock(status({ available: true, enabled: false }));
  render(appLockSection(), host);
  expect(look()).toEqual({ said: "false", isDrawnOn: false });
  await refreshAppLock(status({ available: true, enabled: true }));
  render(appLockSection(), host);
  expect(look()).toEqual({ said: "true", isDrawnOn: true });
  render(null, host);
});
