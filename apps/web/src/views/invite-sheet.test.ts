// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { html, render } from "lit-html";
import type { FolderSummary, InviteLinkSummary } from "@justus/core";
import { peopleActor, people } from "../machines/people-machine";
import type { InviteTop } from "../utils/invite-state";
import type { RequestRow } from "../utils/people";
import {
  inviteSheet,
  sendButtons,
  timeRow,
  uncopiedLink,
  wantsToJoinRow,
  type SheetPartOptions,
  type SheetState,
} from "./invite-sheet";
import { inviteLinkFor } from "./invite";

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

const DAY = 24 * 60 * 60_000;
const now = Date.now();
let host: HTMLElement;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
});

afterEach(() => {
  render(null, host);
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function draw(template: unknown) {
  render(html`${template}`, host);
}

interface FolderOptions {
  ready?: boolean;
}

function folderOf(links: InviteLinkSummary[] = [], options: FolderOptions = {}): FolderSummary {
  return {
    id: "f1",
    name: "Summer",
    role: "creator",
    shareKey: "s",
    driveKey: "d",
    members: 1,
    addedAt: now,
    invite: { code: "code-1", owner: "o", links },
    ...(options.ready
      ? {
          helper: { identity: "ann", connected: true, state: "ready" as const, answersOnTheWay: 0 },
        }
      : {}),
  };
}

function stateOf(top: InviteTop, extra: Partial<SheetState> = {}): SheetState {
  return {
    view: { state: "noLinkYet", folderId: "", validFor: "1d", offCode: "" },
    now,
    top,
    isBlocked: false,
    hasComputer: false,
    ...extra,
  };
}

function optionsOf(extra: Partial<SheetPartOptions> = {}): SheetPartOptions {
  return {
    part: "link",
    myName: "Ada",
    memberIdentities: [],
    friends: {},
    requests: [],
    isAlone: true,
    state: stateOf({ kind: "nothingSent" }),
    ...extra,
  };
}

function requestOf(name: string, requestedAt: number): RequestRow {
  return {
    requesterKey: "k",
    requesterName: name,
    folderId: "f1",
    folderName: "Summer",
    shareKey: "s",
    requestedAt,
    name,
    friend: false,
  };
}

function buttonWith(label: string): HTMLButtonElement | undefined {
  return [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
}

function setShareable(canShare: boolean) {
  vi.stubGlobal("navigator", canShare ? { share: vi.fn() } : {});
}

test("wantsToJoinRow draws nothing without requests", () => {
  draw(wantsToJoinRow([]));
  expect(host.querySelector("[data-invite-request]")).toBeNull();
});

test("wantsToJoinRow names one requester with a chevron", () => {
  draw(wantsToJoinRow([requestOf("Bo", now)]));
  const row = host.querySelector("[data-invite-request]");
  expect(row?.textContent).toContain("Bo wants to join");
  expect(row?.textContent).toContain("›");
});

test("wantsToJoinRow counts several requesters", () => {
  draw(wantsToJoinRow([requestOf("Bo", now), requestOf("Cy", now + 1), requestOf("Di", now + 2)]));
  expect(host.querySelector("[data-invite-request]")?.textContent).toContain(
    "3 people want to join",
  );
});

test("a tap on wantsToJoinRow closes the invite sheet", () => {
  people.open();
  people.openInvite();
  expect(peopleActor.snapshot().context.invitePart).toBe("link");
  draw(wantsToJoinRow([requestOf("Bo", now)]));
  host.querySelector<HTMLButtonElement>("[data-invite-request]")?.click();
  expect(peopleActor.snapshot().context.invitePart).toBeUndefined();
});

test.each<[string, InviteTop, string]>([
  ["nothingSent", { kind: "nothingSent" }, "Send invite link"],
  ["live", { kind: "live", endsAt: now + DAY }, "Send invite link"],
  ["turnedOff", { kind: "turnedOff" }, "Send new invite link"],
  ["ranOut", { kind: "ranOut", endsAt: now + DAY }, "Send new invite link"],
])("main send button reads correctly when %s, with sharing", (_kind, top, label) => {
  setShareable(true);
  const folder = folderOf();
  draw(sendButtons(folder, optionsOf({ state: stateOf(top) })));
  expect(buttonWith(label)?.className).toContain("ui-btn-primary");
});

test.each<[string, InviteTop]>([
  ["nothingSent", { kind: "nothingSent" }],
  ["live", { kind: "live", endsAt: now + DAY }],
  ["turnedOff", { kind: "turnedOff" }],
  ["ranOut", { kind: "ranOut", endsAt: now + DAY }],
])("main button copies the link when %s, without sharing", (_kind, top) => {
  setShareable(false);
  draw(sendButtons(folderOf(), optionsOf({ state: stateOf(top) })));
  expect(buttonWith("Copy invite link")?.className).toContain("ui-btn-primary");
  expect(buttonWith("Copy link")).toBeUndefined();
});

test("sendButtons puts Show QR code and Copy link beside the main button", () => {
  setShareable(true);
  draw(sendButtons(folderOf(), optionsOf()));
  expect(buttonWith("Show QR code")?.className).toContain("ui-btn-ghost");
  expect(buttonWith("Copy link")?.className).toContain("ui-btn-ghost");
});

test("sendButtons turns the main button ghost while somebody waits, still enabled", () => {
  setShareable(true);
  draw(sendButtons(folderOf(), optionsOf({ requests: [requestOf("Bo", now)] })));
  const main = buttonWith("Send invite link");
  expect(main?.className).toContain("ui-btn-ghost");
  expect(main?.className).not.toContain("ui-btn-primary");
  expect(main?.disabled).toBe(false);
});

test("sendButtons disables every button while blocked", () => {
  setShareable(true);
  draw(
    sendButtons(
      folderOf(),
      optionsOf({ state: stateOf({ kind: "nothingSent" }, { isBlocked: true }) }),
    ),
  );
  for (const label of ["Send invite link", "Show QR code", "Copy link"]) {
    expect(buttonWith(label)?.disabled).toBe(true);
  }
});

test("uncopiedLink draws nothing without an uncopied end", () => {
  draw(uncopiedLink(folderOf(), optionsOf()));
  expect(host.querySelector("[data-uncopied-link]")).toBeNull();
});

test("uncopiedLink draws nothing when the end is not a listed link", () => {
  draw(uncopiedLink(folderOf(), optionsOf({ uncopiedEndsAt: now + DAY })));
  expect(host.querySelector("[data-uncopied-link]")).toBeNull();
});

test("uncopiedLink shows the text of the listed link", () => {
  const endsAt = now + DAY;
  const folder = folderOf([{ madeAt: now, endsAt }]);
  draw(uncopiedLink(folder, optionsOf({ uncopiedEndsAt: endsAt })));
  const box = host.querySelector("[data-uncopied-link]");
  expect(box?.textContent).toContain(inviteLinkFor(folder, "Ada", endsAt));
});

test("timeRow draws nothing while a link is live", () => {
  draw(html`${timeRow(folderOf(), stateOf({ kind: "live", endsAt: now + DAY }))}`);
  expect(host.querySelector("button")).toBeNull();
  expect(host.textContent?.trim()).toBe("");
});

test("the time part shows while no link is live, and gives way to the link once one is", () => {
  function shownPart(): string | null | undefined {
    return host.querySelector("[data-invite-part]")?.getAttribute("data-invite-part");
  }
  draw(inviteSheet(folderOf(), optionsOf({ part: "time" })));
  expect(shownPart()).toBe("time");
  const folder = folderOf([{ madeAt: now, endsAt: now + DAY }]);
  draw(inviteSheet(folder, optionsOf({ part: "time" })));
  expect(shownPart()).toBe("link");
});

test("timeRow names the validity and offers Change otherwise", () => {
  draw(timeRow(folderOf(), stateOf({ kind: "nothingSent" })));
  expect(host.textContent).toContain("Link valid for 1 day");
  expect(buttonWith("Change")).toBeDefined();
});

test("timeRow names a time picked for this album, not one picked for another", () => {
  function viewPickedFor(pickedFor: string): SheetState["view"] {
    return { state: "noLinkYet", folderId: "", validFor: "7d", pickedFor, offCode: "" };
  }
  draw(timeRow(folderOf(), stateOf({ kind: "nothingSent" }, { view: viewPickedFor("f1") })));
  expect(host.textContent).toContain("Link valid for 7 days");
  draw(timeRow(folderOf(), stateOf({ kind: "nothingSent" }, { view: viewPickedFor("f2") })));
  expect(host.textContent).toContain("Link valid for 1 day");
});

test("a tap on timeRow opens the time part", () => {
  people.open();
  people.openInvite();
  draw(timeRow(folderOf(), stateOf({ kind: "nothingSent" })));
  buttonWith("Change")?.click();
  expect(peopleActor.snapshot().context.invitePart).toBe("time");
});

test("timeRow is disabled while blocked", () => {
  draw(timeRow(folderOf(), stateOf({ kind: "nothingSent" }, { isBlocked: true })));
  expect(buttonWith("Change")?.disabled).toBe(true);
});

test("inviteSheet says both need Justus open only without a helper computer", () => {
  people.open();
  people.openInvite();
  draw(inviteSheet(folderOf([], { ready: true }), optionsOf({ part: "link" })));
  expect(host.textContent).not.toContain("You both need Justus open");
  draw(inviteSheet(folderOf(), optionsOf({ part: "link" })));
  expect(host.textContent).toContain("You both need Justus open");
});

test("inviteSheet says how long the link is valid above the main button", () => {
  draw(inviteSheet(folderOf(), optionsOf({ part: "link" })));
  const labels = [...host.querySelectorAll("button")].map((button) => button.textContent?.trim());
  expect(labels.slice(0, 2)).toEqual(["Change", "Copy invite link"]);
});
