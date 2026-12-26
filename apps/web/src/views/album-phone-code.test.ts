// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import type { SyncStatus } from "@justus/core";
import { copy } from "../copy/copy";
import { statusSeen, syncActor } from "../machines/sync-machine";
import { albumView } from "./album";

const toast = vi.hoisted(() => vi.fn());
vi.mock("./toast", () => ({ toast }));
vi.mock("../gateway", () => ({
  gateway: {
    friends: { list: async () => [null, { friends: [] }] },
    requests: async () => [null, { requests: [] }],
    logs: { view: vi.fn(), clear: vi.fn() },
  },
}));

const status = {
  name: "Me",
  peers: 1,
  photos: 0,
  driveKey: "d",
  discoveryKey: "dk",
  members: [{ key: "k0", name: "Me", admin: true, connected: true, color: 0 }],
  folder: { id: "f1", name: "Trip", role: "creator", shareKey: "s", driveKey: "ab12", members: 1 },
} as unknown as SyncStatus;

const writeText = vi.fn<(text: string) => Promise<void>>();

function phoneCode() {
  const host = document.createElement("div");
  document.body.append(host);
  render(albumView("f1"), host);
  return host.querySelector<HTMLElement>("[data-phone-code]")!;
}

function tapCopy(part: HTMLElement) {
  part.querySelector("button")?.click();
}

beforeEach(() => {
  writeText.mockReset().mockResolvedValue();
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  syncActor.send(statusSeen.create({ status }));
});

afterEach(() => {
  document.body.replaceChildren();
  toast.mockReset();
});

test("the phone code stands before the codes that are only for troubleshooting", () => {
  const part = phoneCode();
  const after = part.nextElementSibling?.textContent;
  expect(part.textContent).toContain(copy("album.your_drive_key"));
  expect(after).toContain(copy("album.technical_keys_for_troubleshooting_do"));
});

test("one tap copies the phone code and leaves it covered", async () => {
  const part = phoneCode();
  tapCopy(part);
  await vi.waitFor(() => expect(toast).toHaveBeenCalledWith(copy("album.phone_code_copied")));
  expect(writeText).toHaveBeenCalledWith("ab12");
  expect(part.querySelector("input")?.checked).toBe(false);
});

test("a refused copy uncovers the phone code to select by hand", async () => {
  writeText.mockRejectedValue(new Error("refused"));
  const part = phoneCode();
  tapCopy(part);
  await vi.waitFor(() => expect(toast).toHaveBeenCalledWith(copy("logs.couldn_t_copy_select_and")));
  expect(part.querySelector("input")?.checked).toBe(true);
});
