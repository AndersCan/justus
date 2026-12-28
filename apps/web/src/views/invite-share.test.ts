// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { copyMadeLink, inviteLinkFor, shareInvite } from "./invite";
import { inviteSheet } from "./invite-sheet";
import { inviteLink, inviteLinkActor } from "../machines/sharing/invite-link";
import { OWN_PROTOCOL } from "../utils/invite-link";
import { render } from "lit-html";
import type { FolderSummary } from "@justus/core";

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
const sheetOptions = {
  part: "link" as const,
  myName: "Nils",
  memberIdentities: [],
  friends: {},
  requests: [],
  isAlone: true,
};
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
  render(inviteSheet(folder, sheetOptions), host);
  return [...host.querySelectorAll("button")].map((b) => b.textContent?.trim());
};

const mountSheet = () => {
  const host = document.createElement("div");
  document.body.append(host);
  render(inviteSheet(withLinks, sheetOptions), host);
  return host;
};
const mainSend = (host: HTMLElement) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Send invite link");

async function setSentBefore(endsAt: number) {
  inviteLink.makeLongerLink(folder.id, { code: "c", validFor: "7d", sentBefore: endsAt });
  await inviteLinkActor.settled();
  expect(inviteLinkActor.snapshot().context.sentBefore).toEqual({ folderId: "f1", endsAt });
}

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

describe("Send on a live link", () => {
  const writeText = vi.fn(async () => {});
  const liveLink = inviteLinkFor(withLinks, "Nils", LATER);
  const text = `Join my photo album “Lisbon trip” on Justus: ${liveLink}\nText me when you have tapped Join, so I can let you in.`;

  test("in the store apps Send sends the link that ends last and saves nothing", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    setStore(true);
    mainSend(mountSheet())!.click();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]![0]).toBe(text);
    expect(liveLink).toContain(`e=${LATER / 1000}`);
    expect(liveLink).not.toContain(`e=${SOON / 1000}`);
    expect(save).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  });

  test("in a browser Send opens its share menu with the live link and says nothing", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    setWebShare(true);
    mainSend(mountSheet())!.click();
    await vi.waitFor(() => expect(navigator.share).toHaveBeenCalledTimes(1));
    expect(navigator.share).toHaveBeenCalledWith({
      title: "Justus album “Lisbon trip”",
      text,
    });
    expect(save).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  });

  test("closing the browser's share menu copies nothing and says nothing, on the button and on shareInvite", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const closed = vi.fn(async () => {
      throw new DOMException("closed", "AbortError");
    });
    Object.defineProperty(navigator, "share", { value: closed, configurable: true });
    mainSend(mountSheet())!.click();
    await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
    await shareInvite(folder, "Nils");
    expect(closed).toHaveBeenCalledTimes(2);
    expect(writeText).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  test("a closed share menu keeps the longer link's sentBefore", async () => {
    setWebShare(true);
    const closed = vi.fn(async () => {
      throw new DOMException("closed", "AbortError");
    });
    Object.defineProperty(navigator, "share", { value: closed, configurable: true });
    await setSentBefore(SOON);
    mainSend(mountSheet())!.click();
    await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
    await inviteLinkActor.settled();
    expect(inviteLinkActor.snapshot().context.sentBefore).toEqual({ folderId: "f1", endsAt: SOON });
  });

  test("a sent store link clears sentBefore", async () => {
    setStore(true);
    await setSentBefore(SOON);
    mainSend(mountSheet())!.click();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    await inviteLinkActor.settled();
    expect(inviteLinkActor.snapshot().context.sentBefore).toBeUndefined();
  });

  test("a share sent in a browser clears sentBefore", async () => {
    setWebShare(true);
    await setSentBefore(SOON);
    mainSend(mountSheet())!.click();
    await vi.waitFor(() => expect(navigator.share).toHaveBeenCalledTimes(1));
    await inviteLinkActor.settled();
    expect(inviteLinkActor.snapshot().context.sentBefore).toBeUndefined();
  });

  test("a share that fails for another reason still copies the link, says so, and clears sentBefore", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    Object.defineProperty(navigator, "share", {
      value: vi.fn(async () => {
        throw new DOMException("no", "NotAllowedError");
      }),
      configurable: true,
    });
    await setSentBefore(SOON);
    mainSend(mountSheet())!.click();
    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith("Invite link copied"));
    // sentBefore made a new, longer link, so its end time differs from liveLink
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("/join/#"));
    await inviteLinkActor.settled();
    expect(inviteLinkActor.snapshot().context.sentBefore).toBeUndefined();
  });
});

describe("Send and Copy while a longer link is being made", () => {
  const withShort = {
    ...withLinks,
    invite: { code: "c", owner: "o", links: [{ madeAt: Date.now(), endsAt: SOON }] },
  } as unknown as FolderSummary;

  /** The end time in the link that `text` holds, in ms. */
  const endIn = (text: string) => Number(/[#&]e=(\d+)/.exec(text)?.[1]) * 1000;

  /** Picks 7 days; the save waits for the returned function. */
  function pickLonger() {
    let finish = (_outcome: unknown[]) => {};
    save.mockImplementationOnce(() => new Promise((r) => (finish = r as typeof finish)));
    inviteLink.makeLongerLink("f1", { code: "c", validFor: "7d", sentBefore: SOON });
    return (outcome: unknown[]) => finish(outcome);
  }

  test("Send waits for the longer link and sends that one", async () => {
    setStore(true);
    const finish = pickLonger();
    const sent = shareInvite(withShort, "Nils");
    await Promise.resolve();
    expect(send).not.toHaveBeenCalled();
    finish([null, { ok: true }]);
    await sent;
    expect(endIn(send.mock.calls[0]![0])).toBeGreaterThan(SOON + 5 * DAY);
  });

  test("Copy copies the longer link", async () => {
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const finish = pickLonger();
    const copied = copyMadeLink(withShort, "Nils");
    finish([null, { ok: true }]);
    await copied;
    expect(endIn(writeText.mock.calls[0]![0])).toBeGreaterThan(SOON + 5 * DAY);
  });

  test("when the longer link can't be made, nothing is sent, and the next Send sends the link that works", async () => {
    setStore(true);
    const finish = pickLonger();
    const sent = shareInvite(withShort, "Nils");
    finish([new Error("no"), null]);
    await sent;
    expect(send).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith("Couldn't make the link. Try again.");
    await shareInvite(withShort, "Nils");
    expect(endIn(send.mock.calls[0]![0])).toBe(SOON);
  });
});
