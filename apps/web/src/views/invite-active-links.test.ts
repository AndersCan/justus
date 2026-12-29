// @vitest-environment happy-dom
import { beforeEach, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import type { FolderSummary, InviteLinkSummary } from "@justus/core";

interface Question {
  title: string;
  detail: string;
  confirmLabel: string;
  tone: string;
}

interface Recorder {
  /** What the person answers to every question. */
  answer: boolean;
  asked: Question[];
  ended: Array<{ folderId: string; endsAt: number }>;
  turnedOff: Array<{ folderId: string; code: string }>;
}

const fake = vi.hoisted((): Recorder => ({ answer: true, asked: [], ended: [], turnedOff: [] }));

vi.mock("./confirm", () => ({
  confirmAction: (question: Question) => {
    fake.asked.push(question);
    return Promise.resolve(fake.answer);
  },
}));
vi.mock("../machines/sharing/invite-link", () => ({
  inviteLink: {
    endLink: (folderId: string, options: { endsAt: number }) => {
      fake.ended.push({ folderId, endsAt: options.endsAt });
    },
    turnOffLink: (folderId: string, code: string) => {
      fake.turnedOff.push({ folderId, code });
    },
  },
}));

import { copy } from "../copy/copy";
import type { InviteLinkView } from "../machines/sharing/invite-link";
import { linkEndText } from "../utils/time";
import { activeLinksPart, turnOffAll, turnOffOne } from "./invite-active-links";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const now = Date.parse("2026-12-27T10:00:00");

interface FolderOptions {
  invite?: { code: string };
  invitedFriends?: Array<{ id: string }>;
}

interface LinkOptions {
  madeAt?: number;
}

interface DrawOptions {
  links: InviteLinkSummary[];
  view?: InviteLinkView;
  isAlone?: boolean;
}

let host: HTMLElement;

function folderOf(
  options: FolderOptions = { invite: { code: "code-1" }, invitedFriends: [] },
): FolderSummary {
  return { id: "f1", name: "Trip", ...options } as unknown as FolderSummary;
}

function linkOf(endsAt: number, options: LinkOptions = {}): InviteLinkSummary {
  return { endsAt, madeAt: options.madeAt ?? now - MINUTE };
}

function viewOf(extra: Partial<InviteLinkView> = {}): InviteLinkView {
  return { state: "linkMade", folderId: "f1", offCode: "", ...extra } as unknown as InviteLinkView;
}

function draw(folder: FolderSummary, options: DrawOptions) {
  const { links, view = viewOf(), isAlone = true } = options;
  render(activeLinksPart(folder, { links, view, now, isAlone }), host);
}

function rows(): HTMLLIElement[] {
  return [...host.querySelectorAll<HTMLLIElement>("[data-link-row]")];
}

function turnOffAllButton(): HTMLButtonElement | undefined {
  return [...host.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === copy("invite.turn_off_all_links"),
  );
}

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  fake.answer = true;
  fake.asked = [];
  fake.ended = [];
  fake.turnedOff = [];
  host = document.createElement("div");
  document.body.replaceChildren(host);
});

test("no links renders nothing", () => {
  draw(folderOf(), { links: [] });
  expect(host.textContent).toBe("");
});

test("one link shows the heading, one row with its times, and no turn-off-all button", () => {
  const endsAt = now + DAY;
  draw(folderOf(), { links: [linkOf(endsAt)] });
  expect(host.querySelector("h4")?.textContent?.trim()).toBe(copy("invite.active_links"));
  expect(rows()).toHaveLength(1);
  const lines = [...rows()[0].querySelectorAll(".block")].map((el) => el.textContent?.trim());
  expect(lines).toEqual([
    copy("invite.valid_until", { end: linkEndText(endsAt, now) }),
    copy("invite.made_when", { when: linkEndText(now - MINUTE, now) }),
  ]);
  expect(turnOffAllButton()).toBeUndefined();
});

test("two links show rows in the given order and the turn-off-all button", () => {
  const later = now + 3 * DAY;
  const sooner = now + DAY;
  draw(folderOf(), { links: [linkOf(later), linkOf(sooner)] });
  expect(rows().map((r) => r.dataset.endsAt)).toEqual([String(later), String(sooner)]);
  expect(turnOffAllButton()).toBeDefined();
});

test("a row has only its turn-off button: no Copy or Send", () => {
  draw(folderOf(), { links: [linkOf(now + DAY)] });
  const labels = [...rows()[0].querySelectorAll("button")].map((b) => b.textContent?.trim());
  expect(labels).toEqual([copy("invite.turn_off")]);
});

test("a row's button is labelled with when its link stops", () => {
  const endsAt = now + DAY;
  draw(folderOf(), { links: [linkOf(endsAt)] });
  expect(rows()[0].querySelector("button")?.getAttribute("aria-label")).toBe(
    copy("invite.end_the_link_that_works_until", { end: linkEndText(endsAt, now) }),
  );
});

test("the row being ended is disabled; the others are not", () => {
  const ending = now + DAY;
  const other = now + 2 * DAY;
  draw(folderOf(), {
    links: [linkOf(ending), linkOf(other)],
    view: viewOf({ state: "turningOffLinks", endingEndsAt: ending }),
  });
  const [endingRow, otherRow] = rows();
  expect(endingRow.querySelector("button")?.disabled).toBe(true);
  expect(otherRow.querySelector("button")?.disabled).toBe(false);
});

test("while turning off, every button is disabled", () => {
  draw(folderOf(), {
    links: [linkOf(now + DAY), linkOf(now + 2 * DAY)],
    view: viewOf({ state: "turningOffLinks", isTurningOffAll: true }),
  });
  const disabled = [...host.querySelectorAll("button")].map((b) => b.disabled);
  expect(disabled).toEqual([true, true, true]);
});

test("turnOffOne asks, then ends only that link", async () => {
  await turnOffOne(folderOf(), { endsAt: 123 });
  expect(fake.asked).toEqual([
    {
      title: copy("invite.end_this_link_title"),
      detail: copy("invite.end_link_detail"),
      cancelLabel: copy("invite.cancel"),
      confirmLabel: copy("invite.turn_off"),
      tone: "danger",
    },
  ]);
  expect(fake.ended).toEqual([{ folderId: "f1", endsAt: 123 }]);
});

test("turnOffOne with Keep does nothing", async () => {
  fake.answer = false;
  await turnOffOne(folderOf(), { endsAt: 123 });
  expect(fake.ended).toEqual([]);
});

test("turnOffAll alone: detail is only the folder line", async () => {
  await turnOffAll(folderOf(), { isAlone: true });
  expect(fake.asked.map((q) => q.detail)).toEqual([
    copy("invite.turn_off_all_detail", { name: "Trip" }),
  ]);
});

test("turnOffAll with others in the album: detail adds 'take out one person'", async () => {
  await turnOffAll(folderOf(), { isAlone: false });
  expect(fake.asked.map((q) => q.detail)).toEqual([
    [copy("invite.turn_off_all_detail", { name: "Trip" }), copy("invite.take_out_one_person")].join(
      " ",
    ),
  ]);
});

test("turnOffAll with invited friends: detail adds 'Invites waiting for friends are cancelled too.'", async () => {
  await turnOffAll(folderOf({ invite: { code: "code-1" }, invitedFriends: [{ id: "p1" }] }), {
    isAlone: true,
  });
  expect(fake.asked.map((q) => q.detail)).toEqual([
    [
      copy("invite.turn_off_all_detail", { name: "Trip" }),
      "Invites waiting for friends are cancelled too.",
    ].join(" "),
  ]);
});

test("turnOffAll confirmed: turns off the link by id and code", async () => {
  await turnOffAll(folderOf(), { isAlone: true });
  expect(fake.turnedOff).toEqual([{ folderId: "f1", code: "code-1" }]);
});

test("turnOffAll with Keep does nothing", async () => {
  fake.answer = false;
  await turnOffAll(folderOf(), { isAlone: true });
  expect(fake.turnedOff).toEqual([]);
});

test("turnOffAll without an invite asks nothing", async () => {
  await turnOffAll(folderOf({ invite: undefined }), { isAlone: true });
  expect(fake.asked).toEqual([]);
  expect(fake.turnedOff).toEqual([]);
});

test("clicking a row's button ends that link", async () => {
  draw(folderOf(), { links: [linkOf(now + DAY)] });
  rows()[0].querySelector("button")?.click();
  await settle();
  expect(fake.ended).toEqual([{ folderId: "f1", endsAt: now + DAY }]);
});
