// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { inviteLinkFor, invitePanel, shareInvite } from "./invite";
import { OWN_PROTOCOL } from "../utils/invite-link";
import { render } from "lit-html";
import type { FolderSummary } from "@justus/core";
import { linkEndText } from "../utils/time";

const send = vi.hoisted(() => vi.fn(async (_text: string) => [null, { shown: true }]));
const save = vi.hoisted(() => vi.fn(async () => [null, { ok: true }]));
const toast = vi.hoisted(() => vi.fn());
vi.mock("./toast", () => ({ toast }));

vi.mock("../gateway", () => ({
  gateway: {
    friends: { list: async () => [null, { friends: [] }] },
    turnOffInvite: vi.fn(),
    saveInviteLink: save,
    share: { send },
  },
}));

const folder = {
  id: "f1",
  name: "Lisbon trip",
  role: "creator",
  invite: { code: "c", owner: "o" },
} as unknown as FolderSummary;

const DAY = 86_400_000;
const SOON = Math.floor((Date.now() + DAY) / 1000) * 1000;
const LATER = Math.floor((Date.now() + 7 * DAY) / 1000) * 1000;
const withLinks = {
  ...folder,
  invite: {
    code: "c",
    owner: "o",
    links: [
      { madeAt: Date.now(), endsAt: LATER },
      { madeAt: Date.now(), endsAt: SOON },
    ],
  },
} as unknown as FolderSummary;

const setStore = (on: boolean) =>
  Object.defineProperty(window, "BareShell", { value: on ? true : undefined, configurable: true });
const setWebShare = (on: boolean) =>
  Object.defineProperty(navigator, "share", {
    value: on ? vi.fn(async () => {}) : undefined,
    configurable: true,
  });

const buttons = () => {
  const host = document.createElement("div");
  render(invitePanel(folder, { myName: "Nils", admin: "Nils", qrShown: false }), host);
  return [...host.querySelectorAll("button")].map((b) => b.textContent?.trim());
};

const mountRows = () => {
  const host = document.createElement("div");
  document.body.append(host);
  render(invitePanel(withLinks, { myName: "Nils", admin: "Nils", qrShown: false }), host);
  return [...host.querySelectorAll<HTMLElement>("[data-link-row]")];
};
const rowButtons = (row: HTMLElement) => [...row.querySelectorAll("button")];

afterEach(() => {
  document.body.replaceChildren();
  setStore(false);
  setWebShare(false);
  vi.clearAllMocks();
});

describe("Send invite link in the store apps", () => {
  test("opens the phone's sheet with the message and copies nothing", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    setStore(true);
    await shareInvite(folder, "Nils");
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0]).toMatch(
      /^Join my photo album “Lisbon trip” on Justus: https:\/\/anderscan\.github\.io\/justus\/join\/#\S*\nText me when you have tapped Join, so I can let you in\.$/,
    );
    expect(writeText).not.toHaveBeenCalled();
  });

  test("Send shows when the phone hosts the page", () => {
    setStore(true);
    expect(buttons()).toContain("Send invite link");
  });

  test("Send is hidden without a host or Web Share", () => {
    expect(buttons()).not.toContain("Send invite link");
  });
});

test("the link of an album says which peer protocol its phone speaks", () => {
  const link = inviteLinkFor(withLinks, "Nils", SOON) ?? "";
  expect(new URLSearchParams(link.split("#")[1]).get("v")).toBe(String(OWN_PROTOCOL));
});

describe("Send on a live link's row", () => {
  const writeText = vi.fn(async () => {});
  const rowLink = inviteLinkFor(withLinks, "Nils", SOON);

  test("the row has Send before Copy and Turn off, and Send names its end", () => {
    setStore(true);
    const row = mountRows()[1]!;
    expect(rowButtons(row).map((b) => b.textContent?.trim())).toEqual([
      "Send",
      "Copy",
      "Turn off link",
    ]);
    expect(rowButtons(row)[0]!.getAttribute("aria-label")).toBe(
      `Send the link valid until ${linkEndText(SOON)}`,
    );
  });

  test("without a host or Web Share the row has Copy and Turn off only", () => {
    const row = mountRows()[1]!;
    expect(rowButtons(row).map((b) => b.textContent?.trim())).toEqual(["Copy", "Turn off link"]);
  });

  test("in the store apps Send on the older row sends that row's link and saves nothing", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    setStore(true);
    rowButtons(mountRows()[1]!)[0]!.click();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]![0]).toBe(
      `Join my photo album “Lisbon trip” on Justus: ${rowLink}\nText me when you have tapped Join, so I can let you in.`,
    );
    expect(rowLink).toContain(`e=${SOON / 1000}`);
    expect(rowLink).not.toContain(`e=${LATER / 1000}`);
    expect(save).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  });

  test("in a browser Send opens its share menu with the row's link and says nothing", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    setWebShare(true);
    rowButtons(mountRows()[1]!)[0]!.click();
    await vi.waitFor(() => expect(navigator.share).toHaveBeenCalledTimes(1));
    expect(navigator.share).toHaveBeenCalledWith({
      title: "Justus album “Lisbon trip”",
      text: `Join my photo album “Lisbon trip” on Justus: ${rowLink}\nText me when you have tapped Join, so I can let you in.`,
    });
    expect(save).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  });

  test("closing the browser's share menu copies nothing and says nothing, on the row and on Send invite link", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const closed = vi.fn(async () => {
      throw new DOMException("closed", "AbortError");
    });
    Object.defineProperty(navigator, "share", { value: closed, configurable: true });
    rowButtons(mountRows()[1]!)[0]!.click();
    await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
    await shareInvite(folder, "Nils");
    expect(closed).toHaveBeenCalledTimes(2);
    expect(writeText).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  test("a share that fails for another reason still copies the link and says so", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    Object.defineProperty(navigator, "share", {
      value: vi.fn(async () => {
        throw new DOMException("no", "NotAllowedError");
      }),
      configurable: true,
    });
    rowButtons(mountRows()[1]!)[0]!.click();
    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith("Invite link copied"));
    expect(writeText).toHaveBeenCalledWith(rowLink);
  });
});
