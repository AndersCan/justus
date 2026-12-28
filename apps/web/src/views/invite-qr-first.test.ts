// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import type { FolderSummary, InviteLinkSummary } from "@justus/core";

const DAY = 86_400_000;
const NOW = Date.now();
const SOON = Math.floor((NOW + DAY) / 1000) * 1000;

type Outcome = [unknown, unknown];
const OK: Outcome = [undefined, { ok: true }];

/** Handwritten gateway port: records the calls and answers from queues the test fills. */
interface Port {
  saves: { folderId: string; expiresAt: number }[];
  turnOffs: string[];
  saveQueue: Promise<Outcome>[];
  turnOffQueue: Promise<Outcome>[];
}
const port: Port = { saves: [], turnOffs: [], saveQueue: [], turnOffQueue: [] };

function folder(links: InviteLinkSummary[]) {
  return {
    id: "f1",
    name: "Album",
    role: "creator",
    invite: { code: "c", owner: "o", links },
  } as unknown as FolderSummary;
}

import type * as InviteSheetModule from "./invite-sheet";
import type * as PeopleModule from "../machines/people-machine";
import type * as InviteLinkModule from "../machines/sharing/invite-link";

let mod: typeof InviteSheetModule;
let people: typeof PeopleModule.people;
let peopleActor: typeof PeopleModule.peopleActor;
let inviteLink: typeof InviteLinkModule.inviteLink;
let inviteLinkActor: typeof InviteLinkModule.inviteLinkActor;

beforeEach(async () => {
  vi.resetModules();
  const { gateway } = await import("../gateway");
  port.saves = [];
  port.turnOffs = [];
  port.saveQueue = [];
  port.turnOffQueue = [];
  // The gateway is a plain object; swap its calls for the fake port before the actors run.
  Object.assign(gateway, {
    friends: () => Promise.resolve([undefined, { friends: [] }]),
    folders: () => Promise.resolve([undefined, { folders: [] }]),
    requests: () => Promise.resolve([undefined, { requests: [] }]),
    status: () => Promise.resolve([undefined, {}]),
    saveInviteLink: (folderId: string, expiresAt: number) => {
      port.saves.push({ folderId, expiresAt });
      return port.saveQueue.shift() ?? Promise.resolve(OK);
    },
    turnOffInvite: (folderId: string) => {
      port.turnOffs.push(folderId);
      return port.turnOffQueue.shift() ?? Promise.resolve(OK);
    },
    endInviteLink: () => Promise.resolve(OK),
  });
  mod = await import("./invite-sheet");
  ({ people, peopleActor } = await import("../machines/people-machine"));
  ({ inviteLink, inviteLinkActor } = await import("../machines/sharing/invite-link"));
  people.open();
  people.openInvite();
});

afterEach(() => {
  document.body.replaceChildren();
});

function button(host: HTMLElement, label: RegExp) {
  return [...host.querySelectorAll("button")].find((b) => label.test(b.textContent ?? ""));
}

const QR_BUTTON = /Show QR code/;

function hasQr(host: HTMLElement) {
  return Boolean(host.querySelector('svg[role="img"]'));
}

/** The invite sheet, painted again from the people sheet's invite part. */
function sheet(album: FolderSummary) {
  const host = document.createElement("div");
  document.body.append(host);
  function paint() {
    return render(
      mod.inviteSheet(album, {
        part: peopleActor.snapshot().context.invitePart,
        myName: "Nils",
        memberIdentities: [],
        friends: {},
        requests: [],
        isAlone: true,
      }),
      host,
    );
  }
  paint();
  return { host, paint };
}

describe("the QR button on the invite sheet before a link exists", () => {
  test("a: with no link, the button is there", () => {
    const { host } = sheet(folder([]));
    expect(button(host, QR_BUTTON)).toBeTruthy();
    expect(hasQr(host)).toBe(false);
  });

  test("b: a tap with no link makes one link with the picked time, then the QR shows", async () => {
    inviteLink.chooseLinkTime("f1", "1d");
    const { host, paint } = sheet(folder([]));
    button(host, QR_BUTTON)?.click();
    await inviteLinkActor.settled();
    expect(port.saves).toHaveLength(1);
    expect(Math.abs((port.saves[0]?.expiresAt ?? 0) - (Date.now() + DAY))).toBeLessThan(60_000);
    paint();
    expect(hasQr(host)).toBe(true);
    expect(port.saves).toHaveLength(1);
  });

  test("c: a link the album already lists is reused, the QR shows, no link is made", () => {
    const { host, paint } = sheet(folder([{ madeAt: NOW, endsAt: SOON }]));
    button(host, QR_BUTTON)?.click();
    paint();
    expect(hasQr(host)).toBe(true);
    expect(port.saves).toHaveLength(0);
  });

  test("d: a failed save keeps the button; a second tap tries again and shows the QR", async () => {
    port.saveQueue.push(Promise.resolve([{ message: "offline" }, undefined]));
    const { host, paint } = sheet(folder([]));
    button(host, QR_BUTTON)?.click();
    await inviteLinkActor.settled();
    paint();
    expect(hasQr(host)).toBe(false);
    expect(button(host, QR_BUTTON)).toBeTruthy();

    button(host, QR_BUTTON)?.click();
    await inviteLinkActor.settled();
    paint();
    expect(port.saves).toHaveLength(2);
    expect(hasQr(host)).toBe(true);
  });

  test("e: the button is disabled while links are being turned off", async () => {
    port.turnOffQueue.push(new Promise(() => {}));
    inviteLink.turnOffLink("f1", "c");
    await new Promise((r) => setTimeout(r, 0));
    expect(port.turnOffs).toEqual(["f1"]);
    const { host } = sheet(folder([]));
    expect(button(host, QR_BUTTON)?.disabled).toBe(true);
  });

  test("f: a sheet closed while the link is being made shows no QR when opened again", async () => {
    let release: (outcome: Outcome) => void = () => {};
    port.saveQueue.push(new Promise((r) => (release = r)));
    const { host } = sheet(folder([]));
    button(host, QR_BUTTON)?.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(port.saves).toHaveLength(1);

    people.close();
    release(OK);
    await inviteLinkActor.settled();

    people.open();
    people.openInvite();
    expect({
      part: peopleActor.snapshot().context.invitePart,
      qrOnReopen: hasQr(sheet(folder([])).host),
    }).toEqual({ part: "link", qrOnReopen: false });
    expect(hasQr(host)).toBe(false);
  });
});
