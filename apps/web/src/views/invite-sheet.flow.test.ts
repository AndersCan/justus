// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { html, render } from "lit-html";
import { watch } from "@mantaq/lit";
import type { FolderSummary, InviteLinkSummary } from "@justus/core";

const mock = vi.hoisted(() => ({
  endInviteLink: vi.fn(),
  saveInviteLink: vi.fn(),
  turnOffInvite: vi.fn(),
  confirm: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("../gateway", () => ({
  gateway: {
    friends: { list: async () => [null, { friends: [] }] },
    turnOffInvite: mock.turnOffInvite,
    saveInviteLink: mock.saveInviteLink,
    endInviteLink: mock.endInviteLink,
    folders: async () => [null, { folders: [] }],
    requests: async () => [null, { requests: [] }],
    status: async () => [null, {}],
  },
}));
vi.mock("./toast", () => ({ toast: mock.toast }));
vi.mock("./confirm", () => ({ confirmAction: mock.confirm }));

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

let host: HTMLElement;
let writeText: ReturnType<typeof vi.fn>;
let links: InviteLinkSummary[];
let code: string;
let draw: () => void;

/** The album as the backend lists it: saving, ending and turning off change its links. */
beforeEach(async () => {
  vi.resetModules();
  links = [];
  code = "code-1";
  mock.saveInviteLink.mockReset().mockImplementation(async (_id: string, endsAt: number) => {
    links = [{ madeAt: Date.now(), endsAt }, ...links];
    return [null, { ok: true }];
  });
  mock.endInviteLink.mockReset().mockImplementation(async (_id: string, endsAt: number) => {
    links = links.filter((link) => link.endsAt !== endsAt);
    return [null, { ok: true }];
  });
  mock.turnOffInvite.mockReset().mockImplementation(async () => {
    links = [];
    code = "code-2";
    return [null, { ok: true }];
  });
  mock.confirm.mockReset().mockResolvedValue(true);
  mock.toast.mockReset();
  writeText = vi.fn(async () => {});
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const { inviteSheet } = await import("./invite-sheet");
  const { people, peopleActor } = await import("../machines/people-machine");
  host = document.createElement("div");
  document.body.append(host);
  draw = () => {
    const album = {
      id: "f1",
      name: "Summer",
      role: "creator",
      invite: { code, owner: "o", links },
    };
    const sheet = watch(peopleActor, ({ context }) =>
      inviteSheet(album as unknown as FolderSummary, {
        part: context.invitePart,
        uncopiedEndsAt: context.uncopiedEndsAt,
        myName: "Ada",
        memberIdentities: [],
        friends: {},
        requests: [],
        isAlone: true,
      }),
    );
    render(html`${sheet}`, host);
  };
  people.open();
  people.openInvite();
  draw();
});

afterEach(() => {
  render(null, host);
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function tap(label: string) {
  const button = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
  if (!button) throw new Error(`no button ${label} in: ${host.textContent}`);
  button.click();
}

function topKind() {
  return host.querySelector("[data-invite-top]")?.getAttribute("data-invite-top");
}

/** The end time inside the link that was copied last. */
function copiedEnd(): number {
  const text = String(writeText.mock.calls.at(-1)?.[0]);
  return Number(/[?&#]e=(\d+)/.exec(text)?.[1]) * 1000;
}

test("a long link then a short one: the time shown and the link copied are the long one's", async () => {
  const long = Math.floor((Date.now() + 7 * DAY) / 1000) * 1000;
  const short = Math.floor((Date.now() + 10 * MINUTE) / 1000) * 1000;
  links = [
    { madeAt: Date.now(), endsAt: short },
    { madeAt: Date.now() - MINUTE, endsAt: long },
  ];
  draw();
  const { linkEndText } = await import("../utils/time");
  expect(host.querySelector("[data-invite-top]")?.textContent).toContain(linkEndText(long));
  tap("Copy invite link");
  await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  expect(copiedEnd()).toBe(long);
  expect(mock.saveInviteLink).not.toHaveBeenCalled();
});

test("Ada copies a link, turns it off, picks 7 days, and copies a new one", async () => {
  expect(topKind()).toBe("nothingSent");
  expect(mock.saveInviteLink).not.toHaveBeenCalled();
  tap("Copy invite link");
  await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  draw();
  expect(topKind()).toBe("live");
  const first = copiedEnd();

  tap("Turn off");
  await vi.waitFor(() => expect(topKind()).toBe("turnedOff"));
  draw();
  tap("Change");
  host.querySelector<HTMLInputElement>('input[value="7d"]')?.click();
  tap("Close");
  tap("Copy invite link");
  await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
  draw();
  expect(topKind()).toBe("live");
  expect(copiedEnd()).toBeGreaterThan(first + 5 * DAY);
  expect(host.querySelectorAll("[data-link-row]")).toHaveLength(1);
});

test("Ada turns off two links at once", async () => {
  links = [
    { madeAt: Date.now(), endsAt: Date.now() + DAY },
    { madeAt: Date.now(), endsAt: Date.now() + 7 * DAY },
  ];
  draw();
  expect(host.querySelectorAll("[data-link-row]")).toHaveLength(2);
  tap("Turn off all links");
  await vi.waitFor(() => expect(mock.turnOffInvite).toHaveBeenCalledTimes(1));
  await vi.waitFor(() => expect(topKind()).toBe("turnedOff"));
  draw();
  expect(topKind()).toBe("turnedOff");
  expect(host.querySelectorAll("[data-link-row]")).toHaveLength(0);
});

test("turning off the only link says the link is off, and the QR code makes a new one", async () => {
  tap("Copy invite link");
  await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  draw();
  tap("Turn off");
  await vi.waitFor(() => expect(topKind()).toBe("turnedOff"));
  expect(mock.endInviteLink).toHaveBeenCalledWith("f1", copiedEnd());
  draw();
  tap("Show QR code");
  await vi.waitFor(() => expect(host.querySelector("svg[role='img']")).not.toBeNull());
  tap("Close");
  expect(topKind()).toBe("live");
});
