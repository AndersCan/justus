// @vitest-environment happy-dom
import { focusOnArrival } from "./arrival-focus";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  type MockInstance,
  onTestFinished,
  test,
  vi,
} from "vite-plus/test";
import { html, nothing, render } from "lit-html";
import type {
  DeclinedAsk,
  JoinRequest,
  KeepAll,
  Photo,
  PhotoHolders,
  SyncStatus,
} from "@justus/core";
import { copy } from "../copy/copy";
import { fakePhoneClock } from "../utils/phone-clock.fake";
import { linkEndText, linkMadeAtText } from "../utils/time";
import { friends, friendsActor } from "../machines/friends-machine";
import { people, peopleActor } from "../machines/people-machine";
import { prefs, prefsActor } from "../machines/prefs-machine";
import { statusSeen, syncActor } from "../machines/sync-machine";
import { membersChanged, presenceClockActor } from "../machines/presence-clock-machine";
import { requests, requestsActor } from "../machines/requests-machine";
import { folders } from "../machines/folders-machine";
import { gateway } from "../gateway";
import { gallery, galleryActor, galleryViewModel } from "../machines/gallery-machine";
import { acceptAllToast, albumView, declinedToast, requestIdentity, removeDetail } from "./album";
// As in the app: the Sharing list keeps the join requests up to date.
import "./albums";
import {
  albumMenu,
  albumMenuItems,
  countSaved,
  keepItems,
  savedText,
  deleteSheet,
  leaveDetail,
  removedDeleteSheet,
} from "./album-menu";
import { open } from "../machines/router-machine";
import { VALID_FOR_MS } from "../machines/sharing/invite-link-machine";
import { memberColor } from "../utils/palette";
import { inviteLink, inviteLinkActor, inviteLinkViewOf } from "../machines/sharing/invite-link";
import { toast } from "./toast";
import { confirmAction } from "./confirm";

/** A press and release on the dim area: the dialog itself is the target. */
function tapOutside(dialog: Element) {
  dialog.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  dialog.dispatchEvent(new Event("click", { bubbles: true }));
}

vi.mock("./toast", () => ({ toast: vi.fn() }));
vi.mock("./confirm", () => ({ confirmAction: vi.fn().mockResolvedValue(true) }));

vi.mock("../gateway", () => ({
  gateway: {
    friends: {
      list: vi.fn(async () => [null, { friends: [] }]),
      add: vi.fn(async (identity: string, name: string) => [null, { friend: { identity, name } }]),
    },
    folders: vi.fn(),
    restoreAlbum: vi.fn().mockResolvedValue([null, { ok: true }]),
    archiveAlbum: vi.fn().mockResolvedValue([null, { ok: true }]),
    requests: vi.fn().mockResolvedValue([null, { requests: [] }]),
    removeMember: vi.fn(),
    putAskAway: vi.fn().mockResolvedValue([null, { ok: true }]),
    saveInviteLink: vi.fn().mockResolvedValue([null, { ok: true }]),
    makeMember: vi.fn().mockResolvedValue([null, { ok: true }]),
    makeViewer: vi.fn().mockResolvedValue([null, { ok: true }]),
    takeBackOffer: vi.fn().mockResolvedValue([null, { ok: true }]),
    respond: vi.fn().mockResolvedValue([null, { ok: true }]),
    setSharing: vi.fn().mockResolvedValue([null, { ok: true }]),
    logs: { view: vi.fn(), clear: vi.fn() },
    media: { pickMedia: vi.fn() },
    list: vi.fn().mockResolvedValue([null, { photos: [] }]),
    add: vi.fn(),
    upload: vi.fn(),
    remove: vi.fn(),
  },
}));

/** Text of an element with whitespace runs collapsed, as a browser lays it out. */
const flat = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ");

const status = {
  name: "Me",
  peers: 1,
  photos: 0,
  driveKey: "d",
  discoveryKey: "dk",
  members: [
    { key: "k0", name: "Me", admin: true, connected: true, color: 0 },
    { key: "k1", name: "Kim", admin: false, connected: true, identity: "i1", color: 1 },
    { key: "k2", name: "Zed", admin: false, connected: false, identity: "i2", color: 2 },
  ],
  folder: { id: "f1", name: "Trip", role: "creator", shareKey: "s", driveKey: "d", members: 3 },
} as unknown as SyncStatus;

const memberRows = (host: HTMLElement) => [
  ...host.querySelectorAll<HTMLLIElement>("ul.divide-y > li"),
];

const controls = (row: Element) => [...row.querySelectorAll("button")].map((b) => flat(b).trim());
afterEach(() => friends.close());
function openPeoplePage() {
  open("/sharing/f1");
}

interface PersonOptions {
  name: string;
}
/** Taps a person's row and gives their sheet. */
function openPersonSheet(host: ParentNode, options: PersonOptions): Promise<HTMLDialogElement> {
  const { name } = options;
  const rows = [...host.querySelectorAll("ul.divide-y > li")];
  const personRow = rows.find((row) => row.textContent?.includes(name));
  // Opening a sheet reads the album list again; these tests are about the sheet, not the list.
  const refresh = vi.spyOn(folders, "refresh").mockImplementation(() => {});
  personRow?.querySelector("button")?.click();
  refresh.mockRestore();
  return vi.waitFor(() => {
    const sheet = host.querySelector("dialog");
    if (!sheet) throw new Error(`no sheet for ${name}`);
    return sheet;
  });
}
interface PersonTap extends PersonOptions {
  button: RegExp;
}
/** Taps one of the Admin's buttons in a person's sheet. */
async function tapInPersonSheet(host: ParentNode, options: PersonTap) {
  const sheet = await openPersonSheet(host, options);
  buttonNamed(sheet, options.button)?.click();
}
/** What the buttons the eye goes to first say. */
function coloured(host: ParentNode) {
  const buttons = [...host.querySelectorAll(".ui-btn-primary")];
  return buttons.map((button) => flat(button).trim());
}
/** What a screen reader says: its own text when the button has one, else the visible text. */
function spokenText(button: HTMLButtonElement) {
  return (button.querySelector(".sr-only")?.textContent ?? flat(button)).trim();
}
function buttonNamed(host: ParentNode, name: RegExp) {
  return [...host.querySelectorAll("button")].find((button) => name.test(spokenText(button)));
}
const ADMIN_SHEET = [
  "Can add photos and videos",
  "Can take screenshots on phones",
  "Add to friends",
  "Remove from Trip",
  "Report",
  "Block",
  "Close",
];
/** The Admin's switch in a person's sheet. */
const ADDING_SWITCH = /^Can add photos and videos$/;
function addingSwitch(sheet: ParentNode) {
  return sheet.querySelector<HTMLButtonElement>("[data-person-adding]");
}

describe("Stop adding photos and videos", () => {
  beforeEach(openPeoplePage);
  const viewerStatus = {
    ...status,
    members: [
      { key: "k0", name: "Me", admin: true, connected: true, color: 0 },
      { key: "k1", name: "Nils", admin: false, connected: false, identity: "i1", color: 1 },
      { key: "k2", name: "Vi", admin: false, connected: false, identity: "i2", viewer: true },
    ],
  } as unknown as SyncStatus;
  const open = () => {
    syncActor.send(statusSeen.create({ status: viewerStatus }));
    const host = document.createElement("div");
    render(albumView("f1"), host);
    return host;
  };

  test("a Collaborator's sheet has the adding switch on, and Remove from Trip; the row has neither", async () => {
    const host = open();
    const sheet = await openPersonSheet(host, { name: "Nils" });
    expect(controls(sheet)).toEqual(ADMIN_SHEET);
    expect(addingSwitch(sheet)?.getAttribute("aria-checked")).toBe("true");
    const row = memberRows(host).find((line) => line.textContent?.includes("Nils"));
    expect(row?.querySelectorAll("button")).toHaveLength(1);
  });

  test("a person the phone cannot open a sheet for keeps both in the row", () => {
    const [me] = viewerStatus.members;
    const old = { key: "k9", name: "Oda", admin: false, connected: false, color: 3 };
    const oldStatus = { ...viewerStatus, members: [me, old] } as unknown as SyncStatus;
    syncActor.send(statusSeen.create({ status: oldStatus }));
    const host = document.createElement("div");
    render(albumView("f1"), host);
    expect(controls(memberRows(host)[1])).toEqual([
      "Stop Oda adding photos and videos",
      "Remove Oda",
    ]);
  });

  test.each([
    { name: "Nils", now: "on", person: {}, checked: "true", isOn: false },
    { name: "Vi", now: "off", person: { isSharingOff: true }, checked: "false", isOn: true },
  ])(
    "$name's sheet has the sharing switch $now, and a tap turns it over",
    async ({ name, person, checked, isOn }) => {
      vi.mocked(gateway.setSharing).mockClear();
      const members = viewerStatus.members.map((each) =>
        each.name === name ? { ...each, ...person } : each,
      );
      const host = open();
      syncActor.send(statusSeen.create({ status: { ...viewerStatus, members } as never }));
      render(albumView("f1"), host);
      const sheet = await openPersonSheet(host, { name });
      const sharing = sheet.querySelector<HTMLButtonElement>("[data-person-sharing]");
      expect(sharing?.getAttribute("aria-checked")).toBe(checked);
      sharing?.click();
      const memberKey = name === "Nils" ? "k1" : "k2";
      await vi.waitFor(() =>
        expect(gateway.setSharing).toHaveBeenCalledWith({ folderId: "f1", memberKey, isOn }),
      );
      expect(host.querySelector("dialog")).not.toBeNull();
    },
  );

  test("in an Originals album the sharing switch is about saving and sharing", async () => {
    const folder = { ...viewerStatus.folder, kind: "originals" };
    const host = open();
    syncActor.send(statusSeen.create({ status: { ...viewerStatus, folder } as never }));
    render(albumView("f1"), host);
    const sheet = await openPersonSheet(host, { name: "Nils" });
    const sharing = sheet.querySelector("[data-person-sharing]");
    expect(sharing?.textContent?.trim()).toBe("Can save and share others' photos");
  });

  test("a sharing change that fails says so in the sheet, and Retry makes it again", async () => {
    vi.mocked(gateway.setSharing).mockClear();
    vi.mocked(gateway.setSharing).mockResolvedValueOnce([new Error("offline"), null] as never);
    const host = open();
    const sheet = await openPersonSheet(host, { name: "Nils" });
    sheet.querySelector<HTMLButtonElement>("[data-person-sharing]")?.click();
    await vi.waitFor(() => expect(sheet.querySelector("[role=alert]")).not.toBeNull());
    buttonNamed(sheet, /^Retry$/)?.click();
    const again = { folderId: "f1", memberKey: "k1", isOn: false };
    await vi.waitFor(() =>
      expect(vi.mocked(gateway.setSharing).mock.calls).toEqual([[again], [again]]),
    );
    await vi.waitFor(() => expect(sheet.querySelector("[role=alert]")).toBeNull());
  });

  test("confirm copy names the person", async () => {
    vi.mocked(confirmAction).mockResolvedValueOnce(false);
    await tapInPersonSheet(open(), {
      name: "Nils",
      button: ADDING_SWITCH,
    });
    await vi.waitFor(() =>
      expect(confirmAction).toHaveBeenCalledWith({
        title: "Stop Nils adding photos and videos?",
        detail: "Nils keeps seeing the album but can't add more. What Nils already added stays.",
        confirmLabel: "Stop adding photos and videos",
        cancelLabel: "Keep adding photos and videos",
      }),
    );
  });

  test("confirming calls makeViewer; cancelling does not", async () => {
    vi.mocked(confirmAction).mockResolvedValueOnce(false);
    const host = open();
    const stop = { name: "Nils", button: ADDING_SWITCH };
    await tapInPersonSheet(host, stop);
    await vi.waitFor(() => expect(confirmAction).toHaveBeenCalled());
    expect(gateway.makeViewer).not.toHaveBeenCalled();
    expect(host.querySelector("dialog")).toBeNull();
    await tapInPersonSheet(host, stop);
    await vi.waitFor(() => expect(gateway.makeViewer).toHaveBeenCalledWith("f1", "k1"));
  });

  test.each([ADDING_SWITCH, /^Remove /])(
    "a yes to %s after the page was left changes nobody",
    async (button) => {
      vi.mocked(gateway.makeViewer).mockClear();
      vi.mocked(gateway.removeMember).mockClear();
      let answer: (yes: boolean) => void = () => {};
      vi.mocked(confirmAction)
        .mockClear()
        .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
      await tapInPersonSheet(open(), { name: "Nils", button });
      await vi.waitFor(() => expect(confirmAction).toHaveBeenCalled());
      history.pushState(null, "", "/sharing/f2");
      dispatchEvent(new PopStateEvent("popstate"));
      answer(true);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(gateway.makeViewer).not.toHaveBeenCalled();
      expect(gateway.removeMember).not.toHaveBeenCalled();
    },
  );

  test("a Viewer row and the Admin's own row have no Make a Viewer button", () => {
    const rows = memberRows(open());
    for (const name of ["Vi", "Me"]) {
      const row = rows.find((r) => r.querySelector("p")?.textContent?.trim().startsWith(name));
      expect(buttonNamed(row!, /^Make .* a Viewer$/)).toBeUndefined();
    }
  });

  test("an Admin can do nothing with another Admin but what anyone can", async () => {
    syncActor.send(
      statusSeen.create({
        status: {
          ...viewerStatus,
          members: [
            { key: "k0", name: "Me", admin: true, connected: true, color: 0 },
            { key: "k3", name: "Ada", admin: true, connected: true, identity: "i3" },
            { key: "k1", name: "Nils", admin: false, connected: false, identity: "i1", color: 1 },
          ],
        } as unknown as SyncStatus,
      }),
    );
    const host = document.createElement("div");
    render(albumView("f1"), host);
    const rows = memberRows(host);
    for (const name of ["Me", "Ada"]) {
      const row = rows.find((r) => r.querySelector("p")?.textContent?.trim().startsWith(name));
      expect(row!.childElementCount).toBe(1);
    }
    const sheet = await openPersonSheet(host, { name: "Ada" });
    expect(buttonNamed(sheet, /^(Remove|Can add) /)).toBeUndefined();
  });

  test("no member-row button has an aria-label", () => {
    const host = open();
    expect(memberRows(host).flatMap((r) => [...r.querySelectorAll("button[aria-label]")])).toEqual(
      [],
    );
  });

  test("Remove is red; the adding switch is not", async () => {
    const sheet = await openPersonSheet(open(), { name: "Nils" });
    const red = [...sheet.querySelectorAll(".text-danger-fg")].map((row) => flat(row).trim());
    expect(red).toEqual(["Remove from Trip", "Block"]);
  });

  test("each row's avatar is the colour of that person's header dot", () => {
    syncActor.send(statusSeen.create({ status }));
    const host = document.createElement("div");
    render(albumView("f1"), host);
    const fills = memberRows(host).map((r) =>
      r.querySelector("span[style]")?.getAttribute("style"),
    );
    expect(fills).toEqual([0, 1, 2].map((c) => `background:${memberColor(c)}`));
  });

  test("a member with a colour has a filled avatar, not the outline", () => {
    syncActor.send(statusSeen.create({ status }));
    const host = document.createElement("div");
    render(albumView("f1"), host);
    const badge = memberRows(host)[1].querySelector("span[aria-hidden]")!;
    expect(badge.className.split(" ")).toContain("ui-avatar");
    expect(badge.className).not.toContain("ui-avatar-outline");
  });

  test("a member without a colour has an outlined avatar and no style", () => {
    const members = status.members.map((m, i) => (i === 1 ? { ...m, color: undefined } : m));
    syncActor.send(statusSeen.create({ status: { ...status, members } }));
    const host = document.createElement("div");
    render(albumView("f1"), host);
    const badge = memberRows(host)[1].querySelector("span[aria-hidden]")!;
    expect(badge.getAttribute("style")).toBeNull();
    expect(badge.className).toContain("ui-avatar-outline");
  });

  test("naming a friend changes that row's label and keeps every row element", async () => {
    syncActor.send(statusSeen.create({ status }));
    const host = document.createElement("div");
    render(albumView("f1"), host);
    const before = memberRows(host);
    expect(before).toHaveLength(3);
    expect(before[1].textContent).toContain("Kim");

    friends.open({ identity: "i1", ownName: "Kim" });
    friends.add();
    friends.type("Kimmy");
    friends.save();
    await friendsActor.settled();
    await vi.waitFor(() => expect(memberRows(host)[1].textContent).toContain("Kimmy"));
    const after = memberRows(host);
    expect(after).toHaveLength(3);
    after.forEach((row, i) => expect(row).toBe(before[i]));
  });

  test("a row that opens a sheet ends in an arrow, and only that row", () => {
    const members = [
      { key: "k0", name: "Me", admin: true, connected: true, identity: "id-me" },
      { key: "k1", name: "Qux", admin: false, connected: true, identity: "id-q" },
      { key: "k2", name: "Nox", admin: false, connected: true },
    ];
    syncActor.send(statusSeen.create({ status: { ...status, members } as never }));
    const host = document.createElement("div");
    render(albumView("f1"), host);
    const hasArrow = memberRows(host).map((row) => flat(row).trim().includes("›"));
    expect(hasArrow).toEqual([false, true, false]);
  });

  test("a member with a saved friend's name, not saved themselves, is marked", async () => {
    friends.open({ identity: "id-ben", ownName: "Ben" });
    friends.add();
    friends.type("Dad");
    friends.save();
    await friendsActor.settled();
    syncActor.send(
      statusSeen.create({
        status: {
          ...status,
          members: [
            { key: "k0", name: "Me", admin: true, connected: true, color: 0 },
            { key: "k1", name: "dad", admin: false, connected: true, identity: "id-x" },
          ],
        },
      }),
    );
    const host = document.createElement("div");
    render(albumView("f1"), host);
    await vi.waitFor(() => expect(host.textContent).toContain("Not your friend Dad"));
    expect(memberRows(host)[1].textContent).toContain("Not your friend Dad");
    expect(memberRows(host)[0].textContent).not.toContain("Not your friend");
  });

  test("asking for the QR code sets the part the invite sheet reads", () => {
    people.leavePage("f1");
    people.openInvite();
    const host = document.createElement("div");
    render(albumView("f1"), host);
    expect(peopleActor.snapshot().context.invitePart).toBe("link");
    people.showInvitePart("qr");
    expect(peopleActor.snapshot().context.invitePart).toBe("qr");
    people.leavePage("f1");
    expect(peopleActor.snapshot().context.invitePart).toBeUndefined();
  });
});

describe("same-name people", () => {
  const twoBens = {
    ...status,
    members: [
      status.members[0],
      { key: "k1", name: "Ben", admin: false, connected: true, identity: "ib1", color: 1 },
      { key: "k2", name: "Ben", admin: false, connected: false, identity: "ib2", color: 2 },
    ],
  } as unknown as SyncStatus;
  const rows = (s: SyncStatus) => {
    syncActor.send(statusSeen.create({ status: s }));
    const host = document.createElement("div");
    render(albumView("f1"), host);
    return memberRows(host);
  };

  test("two Ben rows each show their presence; a unique name shows none", () => {
    const [, a, b] = rows(twoBens);
    const lines = (r: Element) => [...r.querySelectorAll("p")].map((x) => x.textContent);
    expect(lines(a!)).toContain(copy("people.connected"));
    expect(lines(b!)).toContain(copy("people.not_connected_yet"));
    const plain = rows(status);
    expect(lines(plain[1]!)).not.toContain(copy("people.connected"));
  });

  test("the own row draws no presence line when it shares a name", () => {
    const own = {
      ...twoBens,
      members: twoBens.members.map((m, i) => (i === 0 ? { ...m, name: "Ben" } : m)),
    } as unknown as SyncStatus;
    expect(rows(own)[0]!.textContent).not.toContain(copy("people.connected"));
  });
});

describe("album people motion", () => {
  type Call = { el: Element; keyframes: any; options: any };
  let calls: Call[];
  const saved = {
    animate: Element.prototype.animate,
    getAnimations: Element.prototype.getAnimations,
    rect: Element.prototype.getBoundingClientRect,
    matchMedia: window.matchMedia,
  };

  beforeEach(() => {
    calls = [];
    Element.prototype.animate = function (this: Element, keyframes: any, options: any) {
      calls.push({ el: this, keyframes, options });
      return { finished: Promise.resolve() } as any;
    };
    Element.prototype.getAnimations = (() => []) as any;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const i = this.parentElement ? [...this.parentElement.children].indexOf(this) : 0;
      return { left: 0, top: i * 56, width: 300, height: 56 } as any;
    };
    window.matchMedia = (() => ({ matches: false })) as any;
    window.innerWidth = 400;
    window.innerHeight = 800;
  });

  afterEach(() => {
    Element.prototype.animate = saved.animate;
    Element.prototype.getAnimations = saved.getAnimations;
    Element.prototype.getBoundingClientRect = saved.rect;
    window.matchMedia = saved.matchMedia;
    document.body.replaceChildren();
  });

  const withMembers = (members: unknown[]) =>
    ({
      ...status,
      members,
      folder: { ...status.folder, members: members.length },
    }) as unknown as SyncStatus;

  const mountAlbum = () => {
    syncActor.send(statusSeen.create({ status }));
    const host = document.createElement("div");
    document.body.append(host);
    render(albumView("f1"), host);
    const before = memberRows(host);
    calls = [];
    return { host, before };
  };

  test("a member who joins fades in and the rows already there keep their elements", async () => {
    const { host, before } = mountAlbum();
    const ana = { key: "k3", name: "Ana", admin: false, connected: true, identity: "i3" };
    syncActor.send(statusSeen.create({ status: withMembers([...status.members, ana]) }));
    await vi.waitFor(() => expect(memberRows(host)).toHaveLength(4));
    await Promise.resolve();
    memberRows(host)
      .slice(0, 3)
      .forEach((row, i) => expect(row).toBe(before[i]));
    // Hosts from earlier tests stay subscribed to the shared actors.
    const mine = calls.filter((c) => host.contains(c.el));
    expect(mine).toHaveLength(1);
    expect((mine[0].el as HTMLElement).dataset.motionKey).toBe("k3");
    expect(mine[0].keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  });

  test("a removed member fades out in place and the rows below slide up", async () => {
    const { host, before } = mountAlbum();
    const [k0, , k2] = status.members;
    syncActor.send(statusSeen.create({ status: withMembers([k0, k2]) }));
    await vi.waitFor(() => expect(memberRows(host)).toHaveLength(2));
    expect(memberRows(host)[1]).toBe(before[2]);
    expect(before[1].parentElement).toBe(document.body);
    expect(before[1].inert).toBe(true);
    const fade = calls.find((c) => c.el === before[1])!;
    expect(fade.keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    const slide = calls.find((c) => c.el === before[2])!;
    expect(slide.keyframes).toEqual([{ transform: "translate(0px, 56px)" }, { transform: "none" }]);
    expect(slide.options.delay).toBe(150);
    await Promise.resolve();
    await Promise.resolve();
    expect(before[1].isConnected).toBe(false);
  });
});

describe("album join requests", () => {
  const ask = (requesterKey: string, viaInvite: boolean, checkCode?: string) => ({
    declinedEarlier: undefined as boolean | undefined,
    removedEarlier: undefined as JoinRequest["removedEarlier"],
    requesterIdentity: `id-${requesterKey}` as string | undefined,
    folderId: "f1",
    folderName: "Trip",
    requesterKey,
    requesterName: requesterKey,
    shareKey: "s",
    requestedAt: Date.now(),
    ...(viaInvite ? { viaInvite } : {}),
    ...(checkCode ? { checkCode } : {}),
  });

  /** Lets the loads a test held back finish, or the next test waits for them. */
  const heldReloads: (() => void)[] = [];

  afterEach(async () => {
    for (const release of heldReloads.splice(0)) release();
    requests.forgetLetIn();
    if (requests.state() === "confirmingAcceptAll") requests.cancelAcceptAll();
    // An open friend sheet from an earlier test renders into the next album and takes focus (autofocus).
    friends.close();
    await friendsActor.settled();
    await requestsActor.settled();
    for (const h of requestsActor.snapshot().context.heldDeclines) {
      vi.mocked(gateway.respond).mockResolvedValueOnce([null, { ok: true }] as never);
      await requests.sendDecline(h.request.folderId, h.request.requesterKey);
    }
  });

  async function show(list: ReturnType<typeof ask>[], shown: SyncStatus = status) {
    vi.mocked(gateway.requests).mockResolvedValue([null, { requests: list }] as never);
    vi.mocked(gateway.respond).mockClear();
    syncActor.send(statusSeen.create({ status: shown }));
    requests.refresh();
    const host = document.createElement("div");
    render(albumView("f1"), host);
    await vi.waitFor(() => expect(host.textContent).toContain("wants to join"));
    return host;
  }
  const name = (b: HTMLElement) => {
    const c = b.cloneNode(true) as HTMLElement;
    for (const h of c.querySelectorAll('[aria-hidden="true"]')) h.remove();
    return c.textContent?.trim();
  };
  const button = (host: HTMLElement, text: string) =>
    [...host.querySelectorAll("button")].find((b) => name(b) === text);

  test("the closing toast of an old No does not send the No to a newer ask", async () => {
    const first = { ...ask("Ben", true), requestedAt: 100 };
    await show([first]);
    requests.holdDecline("f1", "Ben");
    await show([{ ...first, requestedAt: 200 }]);
    requests.holdDecline("f1", "Ben");
    await requests.sendDecline("f1", "Ben", 100);
    expect(gateway.respond).not.toHaveBeenCalled();
    vi.mocked(gateway.respond).mockResolvedValueOnce([null, { ok: true }] as never);
    await requests.sendDecline("f1", "Ben", 200);
    expect(gateway.respond).toHaveBeenCalledTimes(1);
  });

  test("the card says a same-name person is already in; a new name has no such line", async () => {
    const withBen = {
      ...status,
      members: [
        ...status.members,
        { key: "kb", name: "Ben", admin: false, connected: true, identity: "ib", color: 3 },
      ],
    } as unknown as SyncStatus;
    const host = await show(
      [
        { ...ask("a", false), requesterName: "Ben", requesterIdentity: "ia" },
        { ...ask("b", false), requesterName: "Cy" },
      ],
      withBen,
    );
    const lines = host.querySelectorAll('[data-copy-id="album.same_name_in"]');
    expect(lines).toHaveLength(1);
    expect(lines[0]!.textContent).toBe(
      copy("album.same_name_in", {
        name: "Ben",
        folderName: "Trip",
        presence: copy("people.connected"),
      }),
    );
  });

  test("the Accept all sheet shows the same-name line on the matching person only", async () => {
    const withBen = {
      ...status,
      members: [
        ...status.members,
        { key: "kb", name: "Ben", admin: false, connected: true, identity: "ib", color: 3 },
      ],
    } as unknown as SyncStatus;
    const host = await show(
      [
        { ...ask("a", true, "maple river stone"), requesterName: "Ben", requesterIdentity: "ia" },
        ask("b", true, "lamp ocean tiger"),
      ],
      withBen,
    );
    button(host, "Accept all 2, can only look")!.click();
    await vi.waitFor(() =>
      expect(host.querySelector('dialog[aria-label^="Accept these"]')).not.toBeNull(),
    );
    const lines = host
      .querySelector('dialog[aria-label^="Accept these"]')!
      .querySelectorAll('[data-copy-id="album.same_name_in"]');
    expect(lines).toHaveLength(1);
    expect(lines[0]!.textContent).toBe(
      copy("album.same_name_in", {
        name: "Ben",
        folderName: "Trip",
        presence: copy("people.connected"),
      }),
    );
  });

  test("rows show their six words and the section says what it is for", async () => {
    const host = await show([
      { ...ask("a", true, "maple river stone"), requesterName: "Ben" },
      { ...ask("b", true, "lamp ocean tiger"), requesterName: "Ben" },
    ]);
    const rows = [...host.querySelectorAll<HTMLElement>('li[data-motion-key^="request:"]')];
    expect(flat(rows[0]!)).toContain("ID of the phone maple river stone");
    expect(flat(rows[1]!)).toContain("ID of the phone lamp ocean tiger");
    expect(flat(rows[0]!)).toContain(copy("album.ask_for_the_words", { name: "Ben" }));
    expect(flat(rows[1]!)).toContain(copy("album.ask_for_the_words", { name: "Ben" }));
    expect(rows[0]!.querySelector(".text-lg")?.textContent?.trim()).toBe("maple river stone");
    expect(rows[1]!.querySelector(".text-lg")?.textContent?.trim()).toBe("lamp ocean tiger");
    expect(host.textContent).not.toContain("Not sure who it is?");
    expect(flat(host).toLowerCase()).not.toContain("check code");
  });

  test("two link asks say how many want to join, in the hint paragraph above Accept all", async () => {
    const host = await show([ask("nils", true, "a b c"), ask("ola", true, "d e f")]);
    const hint =
      [...host.querySelectorAll("p.text-muted")]
        .map((x) => x.textContent?.trim() ?? "")
        .find((t) => t.includes("people want to join")) ?? "";
    expect(hint).toBe(
      "2 people want to join with your invite link. Decline anyone you don't know.",
    );
    const one = await show([ask("nils", true)]);
    expect(one.textContent).not.toContain("people want to join with your invite link");
    const mixed = await show([ask("nils", true), ask("ola", false)]);
    expect(mixed.textContent).not.toContain("people want to join with your invite link");
  });

  test("the identity line alone has name, six words and no wants to join", () => {
    const host = document.createElement("div");
    const row = {
      ...ask("a", true, "maple river stone"),
      name: "Dad",
      friend: true,
      requesterName: "Ben",
    };
    render(requestIdentity(row, null), host);
    const text = flat(host);
    expect(text).toContain("Dad");
    expect(text).toContain("· Friend");
    expect(text).toContain("Ben");
    expect(text).toContain("ID of the phone maple river stone");
    expect(text).not.toContain("· ID of the phone");
    expect(text).not.toContain("Then it's");
    expect(text).not.toContain("wants to join");
    render(requestIdentity(row, html`wants to join Trip`), host);
    expect(flat(host)).toContain("Dad wants to join Trip");
  });

  test("the names on a request are isolated with bdi so they keep their own direction", () => {
    const host = document.createElement("div");
    const row = {
      ...ask("a", true, "maple river stone"),
      name: "דני",
      friend: true,
      requesterName: "שרה",
    };
    render(requestIdentity(row, null), host);
    const bdis = [...host.querySelectorAll("bdi")].map((el) => el.textContent);
    expect(bdis).toEqual(["דני", "שרה"]);
  });

  test("a request through a link says its kind and the time it was made", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 19, 15, 0));
    const undoClock = fakePhoneClock("en-GB");
    try {
      const host = document.createElement("div");
      const base = ask("a", true, "maple river stone");
      const row = (kind: keyof typeof VALID_FOR_MS, madeAt: Date) => ({
        ...base,
        name: "Dad",
        friend: false,
        link: { madeAt: madeAt.getTime(), endsAt: madeAt.getTime() + VALID_FOR_MS[kind] },
      });
      const cases = [
        [row("1d", new Date(2026, 10, 19, 8, 10)), "1\u2011day link you made at 08:10"],
        [
          {
            ...row("1d", new Date(2026, 10, 19, 8, 10)),
            link: { ...row("1d", new Date(2026, 10, 19, 8, 10)).link, madeBy: "Ada" },
          },
          "1\u2011day link Ada made at 08:10",
        ],
        [row("10m", new Date(2026, 10, 19, 14, 55)), "10\u2011minute link you made at 14:55"],
        [row("1h", new Date(2026, 10, 18, 19)), "1\u2011hour link you made yesterday at 19:00"],
        [
          row("7d", new Date(2026, 10, 12, 23, 59)),
          "7\u2011day link you made on 12\u00a0Nov at 23:59",
        ],
        [
          row("7d", new Date(2025, 11, 31, 9)),
          "7\u2011day link you made on 31\u00a0Dec\u00a02025 at 09:00",
        ],
      ] as const;
      for (const [r] of cases) {
        render(requestIdentity(r, null), host);
        const line = host.querySelector('[data-copy-id="album.asked"]');
        expect(line?.textContent).toBe("just now");
      }
      const odd = {
        ...base,
        name: "Dad",
        friend: false,
        link: { madeAt: 1, endsAt: 1 + 30 * 60_000 },
      };
      for (const plain of [{ ...base, name: "Dad", friend: false }, odd]) {
        render(requestIdentity(plain, null), host);
        expect(host.querySelector('[data-copy-id="album.asked"]')).not.toBeNull();
        expect(host.querySelector('[data-copy-id="album.asked_with_link"]')).toBeNull();
      }
    } finally {
      undoClock();
      vi.useRealTimers();
    }
  });

  test("a request from a saved friend shows your name for them and Friend", async () => {
    friends.open({ identity: "id-ben", ownName: "Ben" });
    friends.add();
    friends.type("Dad");
    friends.save();
    await friendsActor.settled();
    const host = await show([
      { ...ask("a", true), requesterName: "Ben", requesterIdentity: "id-ben" },
    ]);
    await vi.waitFor(() => expect(flat(host)).toContain("Dad wants to join"));
    const row = host.querySelector<HTMLElement>('li[data-motion-key^="request:"]')!;
    expect(row.textContent).toContain("Friend");
    expect(row.textContent).toContain("Ben");
  });

  test("a stranger with a saved friend's name is marked and left out of Accept all", async () => {
    friends.open({ identity: "id-ben", ownName: "Ben" });
    friends.add();
    friends.type("Dad");
    friends.save();
    await friendsActor.settled();
    const host = await show([
      {
        ...ask("a", true, "maple river stone"),
        requesterName: "Ben",
        requesterIdentity: "id-ben",
      },
      { ...ask("b", true, "lamp ocean tiger"), requesterName: "dad", requesterIdentity: "id-x" },
    ]);
    await vi.waitFor(() => expect(host.textContent).toContain("Not your friend Dad"));
    const rows = [...host.querySelectorAll<HTMLElement>('li[data-motion-key^="request:"]')];
    const rowB = rows.find((r) => flat(r).includes("ID of the phone lamp ocean tiger"))!;
    const rowA = rows.find((r) => flat(r).includes("ID of the phone maple river stone"))!;
    expect(rowB.textContent).toContain("Not your friend Dad");
    expect(rowA.textContent).not.toContain("Not your friend");
    expect(rowB.textContent).toContain("typed a friend's name.");
    expect(rowB.textContent).not.toContain("Then it's");
    expect(rowA.textContent).toContain(copy("album.ask_for_the_words", { name: "Dad" }));
    expect(host.textContent).not.toContain("Not sure who it is?");
    expect(button(host, "Accept all 1, can only look")).toBeUndefined();
    expect(
      [...host.querySelectorAll("button")].some((b) => name(b)?.startsWith("Accept all")),
    ).toBe(false);
    expect(
      [...host.querySelectorAll("button")].filter((b) => name(b) === "Accept, can look"),
    ).toHaveLength(2);
  });

  test("without codes there is no six words text", async () => {
    const host = await show([ask("nils", true)]);
    expect(host.textContent).not.toContain("ID of the phone");
    expect(host.textContent).not.toContain("same words");
    expect(host.textContent).not.toContain("Not sure who it is?");
  });

  test("a link card has one primary button and Decline looks like the second Accept", async () => {
    const host = await show([ask("nils", true, "a b c")]);
    const rows = [...host.querySelectorAll<HTMLElement>('li[data-motion-key^="request:"]')];
    expect(rows).toHaveLength(1);
    for (const row of rows) {
      expect(row.querySelectorAll(".ui-btn-primary")).toHaveLength(1);
      const by = (text: string) =>
        [...row.querySelectorAll("button")].find((b) => name(b)?.startsWith(text))!;
      expect(by("Decline").className).toBe(by("Accept, can add photos and videos").className);
      expect(by("Decline").className).toContain("w-full");
    }
  });

  test("a request not from a link has Decline and Accept sharing the row", async () => {
    const host = await show([ask("nils", false)]);
    const row = host.querySelector<HTMLElement>('li[data-motion-key^="request:"]')!;
    const buttons = [...row.querySelectorAll("button")].filter(
      (b) => b.getAttribute("role") !== "switch",
    );
    expect(row.querySelector("[role=switch]")?.getAttribute("aria-checked")).toBe("true");
    expect(buttons.map(name)).toEqual(["Decline", "Accept"]);
    for (const b of buttons) expect(b.className).toContain("flex-1");
  });

  test("the request has the sharing switch, on by default; a tap turns it off, and Accept sends that", async () => {
    const host = await show([ask("nils", false)]);
    const row = host.querySelector<HTMLElement>('li[data-motion-key^="request:"]')!;
    const sharing = row.querySelector<HTMLElement>("[data-person-sharing]");
    expect(sharing?.getAttribute("aria-checked")).toBe("true");
    sharing?.click();
    expect(row.querySelector("[data-person-sharing]")?.getAttribute("aria-checked")).toBe("false");
    const accept = [...row.querySelectorAll("button")].find((b) => name(b) === "Accept");
    accept?.click();
    await vi.waitFor(() =>
      expect(gateway.respond).toHaveBeenCalledWith("f1", "nils", true, "member", "id-nils", true),
    );
  });

  test("an invite request offers Accept, can look, Accept, can add photos and videos and Decline; Viewer sends reader", async () => {
    const host = await show([ask("nils", true)]);
    expect(
      [...host.querySelectorAll<HTMLElement>('li[data-motion-key^="request:"] button')]
        .filter((b) => b.getAttribute("role") !== "switch")
        .map(name),
    ).toEqual(["Accept, can look", "Accept, can add photos and videos", "Decline"]);
    expect(button(host, "Accept")).toBeUndefined();
    expect(button(host, "Accept, can look")!.className).toContain("ui-btn-primary");
    for (const n of ["Accept, can add photos and videos", "Decline"]) {
      expect(button(host, n)!.className).toContain("ui-btn-ghost");
      expect(button(host, n)!.className).not.toContain("ui-btn-primary");
    }
    expect(host.querySelectorAll('li[data-motion-key^="request:"] .ui-btn-primary')).toHaveLength(
      1,
    );
    button(host, "Accept, can look")!.click();
    await vi.waitFor(() =>
      expect(gateway.respond).toHaveBeenCalledWith("f1", "nils", true, "reader", "id-nils"),
    );
  });

  /** The toast that says who is in shows, once. */
  async function saysIn(text: string) {
    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith(text));
    expect(vi.mocked(toast).mock.calls).toEqual([[text]]);
  }

  test("after Accept a toast says who is in, and Invite people is the page's one button again", async () => {
    const host = await onPeoplePage([ask("nils", true)]);
    const folder = { ...status.folder, invite: { code: "c1", owner: "o" } };
    syncActor.send(statusSeen.create({ status: { ...status, folder } }));
    button(host, "Accept, can look")!.click();
    await saysIn("nils is in");
    await vi.waitFor(() => expect(host.textContent).not.toContain("wants to join"));
    expect(coloured(host)).toEqual([]);
  });

  test.each([
    ["Accept, can look", "1 person is in and can only look"],
    ["Accept, can add photos and videos", "1 person is in and can add photos and videos"],
  ])("%s for somebody without a name says one person is in", async (accept, text) => {
    const host = await onPeoplePage([{ ...ask("nils", true), requesterName: "" }]);
    button(host, accept)!.click();
    await saysIn(text);
  });

  test("the row of somebody just let in opens their sheet at once, before the album list knows who they are", async () => {
    const host = await show([ask("nils", true)]);
    const [admin] = status.members;
    const nils = { ...admin!, key: "nils", name: "nils", admin: false, viewer: true };
    const joined = { ...status, members: [admin!, { ...nils, identity: undefined }] };
    let answer: (outcome: unknown) => void = () => {};
    vi.mocked(gateway.respond).mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve)) as never,
    );
    heldReloads.push(() => answer([null, { ok: true }]));
    const row = () => host.querySelector<HTMLElement>('[data-member-key="nils"]');
    button(host, "Accept, can look")!.click();
    syncActor.send(statusSeen.create({ status: joined }));
    await vi.waitFor(() => expect(row()).not.toBeNull());
    expect(row()!.querySelectorAll("button")).toHaveLength(1);
    expect(row()!.querySelector("[data-person-open]")).not.toBeNull();
    answer([null, { ok: true }]);
    await vi.waitFor(() => expect(requests.state()).toBe("showingRequests"));
    expect(row()!.querySelectorAll("button")).toHaveLength(1);
  });

  test("the rows of everybody Accept all just let in open their sheets at once too", async () => {
    const host = await show([ask("nils", true), ask("ola", true)]);
    const [admin] = status.members;
    const joined = ["nils", "ola"].map((key) => {
      return { ...admin!, key, name: key, admin: false, viewer: true, identity: undefined };
    });
    const answers: ((outcome: unknown) => void)[] = [];
    const answer = () => new Promise((resolve) => answers.push(resolve)) as never;
    vi.mocked(gateway.respond).mockImplementationOnce(answer).mockImplementationOnce(answer);
    heldReloads.push(() => answers.forEach((resolve) => resolve([null, { ok: true }])));
    const rows = () => [
      ...host.querySelectorAll('[data-member-key="nils"], [data-member-key="ola"]'),
    ];
    const areAsTheyStay = () =>
      rows().map((row) => {
        return (
          row.querySelectorAll("button").length === 1 && !!row.querySelector("[data-person-open]")
        );
      });
    button(host, "Accept all 2, can only look")!.click();
    await vi.waitFor(() => expect(requests.state()).toBe("confirmingAcceptAll"));
    requests.confirmAcceptAll();
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    syncActor.send(statusSeen.create({ status: { ...status, members: [admin!, joined[0]!] } }));
    await vi.waitFor(() => expect(areAsTheyStay()).toEqual([true]));

    answers[0]!([null, { ok: true }]);
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    syncActor.send(statusSeen.create({ status: { ...status, members: [admin!, ...joined] } }));
    await vi.waitFor(() => expect(areAsTheyStay()).toEqual([true, true]));

    vi.mocked(gateway.requests).mockResolvedValue([null, { requests: [] }] as never);
    answers[1]!([null, { ok: true }]);
    await vi.waitFor(() => expect(requests.state()).toBe("showingRequests"));
    expect(areAsTheyStay()).toEqual([true, true]);
  });

  /** The People page of f1 on screen, with these people asking. */
  async function onPeoplePage(list: ReturnType<typeof ask>[]) {
    vi.mocked(toast).mockClear();
    open("/sharing/f1");
    const host = await show(list);
    document.body.append(host);
    onTestFinished(() => {
      host.remove();
      open("/");
    });
    return host;
  }
  function accept(host: HTMLElement) {
    button(host, "Accept, can look")!.focus();
    button(host, "Accept, can look")!.click();
  }

  test("after Accept focus goes to those still asking, and after the last to the way back", async () => {
    const host = await onPeoplePage([ask("nils", true), ask("ola", true)]);
    accept(host);
    const heading = host.querySelector("[data-requests-heading]")!;
    await vi.waitFor(() => expect(document.activeElement).toBe(heading));
    accept(host);
    const back = host.querySelector("[data-back-link]")!;
    await vi.waitFor(() => expect(document.activeElement).toBe(back));
  });

  test("after Accept focus that is already elsewhere stays there", async () => {
    const host = await onPeoplePage([ask("nils", true)]);
    accept(host);
    const elsewhere = document.createElement("button");
    host.append(elsewhere);
    elsewhere.focus();
    await saysIn("nils is in");
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(document.activeElement).toBe(elsewhere);
  });

  test("the toast names a saved friend by your name for them", async () => {
    friends.open({ identity: "id-ben", ownName: "Ben" });
    friends.add();
    friends.type("Dad");
    friends.save();
    await friendsActor.settled();
    const host = await onPeoplePage([
      { ...ask("a", true), requesterName: "Ben", requesterIdentity: "id-ben" },
    ]);
    button(host, "Accept, can look")!.click();
    await saysIn("Dad is in");
  });

  test.each([
    { page: "another album's People", path: "/sharing/f9", says: [] },
    { page: "another album's photos", path: "/albums/f9", says: [] },
    { page: "this album's photos", path: "/albums/f1", says: [["nils is in"]] },
  ])("an Accept that lands on $page says $says", async ({ path, says }) => {
    const host = await onPeoplePage([ask("nils", true)]);
    let answer: (outcome: unknown) => void = () => {};
    vi.mocked(gateway.respond).mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve)) as never,
    );
    accept(host);
    open(path);
    answer([null, { ok: true }]);
    await requestsActor.settled();
    expect(requests.state()).toBe("showingRequests");
    expect(vi.mocked(toast).mock.calls).toEqual(says);
  });

  test("while two people ask, no Accept is coloured, by link or in an album from before links", async () => {
    const byLink = await show([ask("nils", true), ask("ola", true)]);
    const mixed = await show([ask("nils", false), ask("ola", true)]);
    expect([coloured(byLink), coloured(mixed)]).toEqual([[], []]);
  });

  test("while another request waits, its Accept is the only coloured button", async () => {
    const host = await show([ask("nils", true), ask("ola", true)]);
    button(host, "Accept, can look")!.click();
    await vi.waitFor(() => expect(requests.state()).toBe("showingRequests"));
    expect(coloured(host)).toEqual(["Accept, can look"]);
  });

  test("Accept, can add photos and videos sends the member role", async () => {
    const host = await show([ask("nils", true)]);
    button(host, "Accept, can add photos and videos")!.click();
    await vi.waitFor(() =>
      expect(gateway.respond).toHaveBeenCalledWith("f1", "nils", true, "member", "id-nils"),
    );
  });

  const declineToast = () => {
    const call = vi.mocked(toast).mock.calls.find(([m]) => m.startsWith("Declined"))!;
    return call[1] as { action: { label: string; run: () => void }; onClose: () => void };
  };

  /** What the row said goes with the No, for a phone that has not read the ask since it started. */
  const shownAsk = { requesterName: "nils", requestedAt: expect.any(Number), viaInvite: true };
  const NO_TO_NILS: Parameters<typeof gateway.respond> = [
    "f1",
    "nils",
    false,
    undefined,
    "id-nils",
    undefined,
    expect.objectContaining(shownAsk),
  ];

  test("Decline takes the card away, names who, and sends nothing until the toast closes", async () => {
    vi.mocked(toast).mockClear();
    vi.mocked(gateway.respond).mockClear();
    const host = await show([ask("nils", true), ask("ola", true)]);
    button(host, "Decline")!.click();
    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith("Declined nils", expect.anything()));
    expect(declineToast().action.label).toBe("Undo");
    expect(flat(host)).not.toContain("nils wants");
    expect(host.textContent).toContain("ola");
    expect(gateway.respond).not.toHaveBeenCalled();
    storeKeeps([], [ask("ola", true)]);
    declineToast().onClose();
    await vi.waitFor(() => expect(gateway.respond).toHaveBeenCalledWith(...NO_TO_NILS));
    await requestsActor.settled();
    expect(flat(host)).not.toContain("nils wants");
  });

  const lineText = (host: HTMLElement) =>
    [...host.querySelectorAll("[data-declined-line] p")].map((p) => p.textContent!.trim());
  const kept = (requesterName: string, options: Partial<DeclinedAsk> = {}): DeclinedAsk => ({
    folderId: "f1",
    requesterKey: requesterName || "unnamed",
    requesterName,
    declinedAt: Date.now(),
    ...options,
  });
  const keptText = (requesterName: string, declinedAt: number) =>
    copy("album.declined_at", { requesterName, when: linkMadeAtText(declinedAt) });
  /** The phone's store once the No is sent: the card is gone and the No is kept. */
  function storeKeeps(declined: DeclinedAsk[], waiting: ReturnType<typeof ask>[] = []) {
    vi.mocked(gateway.requests).mockResolvedValue([null, { requests: waiting, declined }] as never);
  }

  test("the Declined line stays after the toast closes, with the time, and after the page changes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => void vi.useRealTimers());
    vi.setSystemTime(new Date(2026, 11, 2, 9, 40));
    vi.mocked(toast).mockClear();
    const host = await show([ask("nils", true)]);
    expect(host.querySelector("[data-declined-line]")).toBeNull();
    button(host, "Decline")!.click();
    await vi.waitFor(() => expect(host.querySelector("[data-declined-line]")).not.toBeNull());
    expect(lineText(host)).toEqual(["Declined nils"]);
    storeKeeps([kept("nils")]);
    declineToast().onClose();
    await vi.waitFor(() => expect(lineText(host)).toEqual([keptText("nils", Date.now())]));
    open("/help");
    open("/");
    await requestsActor.settled();
    expect(lineText(host)).toEqual([keptText("nils", Date.now())]);
  });

  test("a load already running when the No is sent does not lose the kept line", async () => {
    // The line names the minute, and the clock may move on to the next one before the check.
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => void vi.useRealTimers());
    vi.setSystemTime(new Date(2026, 11, 2, 9, 40));
    const host = await show([ask("nils", true)]);
    button(host, "Decline")!.click();
    await vi.waitFor(() => expect(lineText(host)).toEqual(["Declined nils"]));
    // A push reload starts before the No is stored, so it returns without it.
    let staleLoad!: (v: unknown) => void;
    vi.mocked(gateway.requests).mockReturnValueOnce(
      new Promise((resolve) => (staleLoad = resolve)) as never,
    );
    requests.refresh();
    storeKeeps([kept("nils")]);
    declineToast().onClose();
    await vi.waitFor(() => expect(gateway.respond).toHaveBeenCalledWith(...NO_TO_NILS));
    await new Promise((r) => setTimeout(r, 50));
    staleLoad([null, { requests: [], declined: [] }]);
    await requestsActor.settled();
    await vi.waitFor(() => expect(lineText(host)).toEqual([keptText("nils", Date.now())]), {
      timeout: 2000,
    });
  });

  test("after a reload the line comes from the phone's store, for this album only", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => void vi.useRealTimers());
    vi.setSystemTime(new Date(2026, 11, 2, 9, 40));
    const yesterday = new Date(2026, 11, 1, 9, 40).getTime();
    const host = await show([ask("ola", true)]);
    storeKeeps(
      [kept("nils", { declinedAt: yesterday }), kept(""), kept("other", { folderId: "f2" })],
      [ask("ola", true)],
    );
    requests.refresh();
    await vi.waitFor(() =>
      expect(lineText(host)).toEqual([
        keptText("nils", yesterday),
        keptText(copy("requests.them"), Date.now()),
      ]),
    );
  });

  describe("the declined line says they can try again", () => {
    const soon = Date.now() + 3_600_000;
    const viaLink = (key: string, endsAt: number) => ({
      ...ask(key, true),
      link: { madeAt: Date.now() - 1000, endsAt },
    });
    const withLinks = (ends: number[]) =>
      ({
        ...status,
        folder: {
          ...status.folder,
          invite: {
            code: "c1",
            owner: "o",
            links: ends.map((endsAt) => ({ madeAt: Date.now() - 2000, endsAt })),
          },
        },
      }) as unknown as SyncStatus;
    const sentence = (endsAt: number) =>
      copy("album.declined_can_ask_again", { end: linkEndText(endsAt) });
    const keptAt = (name: string) => expect.stringMatching(`^Declined ${name} at `);

    test("once the No went out, the declined line says they can try again with their own link of two; one with no listed link reads only Declined", async () => {
      vi.mocked(toast).mockClear();
      const host = await show(
        [viaLink("ola", soon), viaLink("kim", soon + 5000)],
        withLinks([soon + 60_000, soon]),
      );
      button(host, "Decline")!.click();
      await vi.waitFor(() => expect(toast).toHaveBeenCalled());
      expect(lineText(host)).toEqual(["Declined ola"]);
      storeKeeps(
        [kept("ola", { linkEnd: soon }), kept("kim", { linkEnd: soon + 5000 }), kept("per")],
        [],
      );
      declineToast().onClose();
      await vi.waitFor(() =>
        expect(lineText(host)).toEqual([
          keptAt("ola"),
          sentence(soon),
          keptAt("kim"),
          keptAt("per"),
        ]),
      );
    });

    test("ending the link takes the sentence away and leaves Declined", async () => {
      vi.mocked(toast).mockClear();
      const host = await show([viaLink("nils", soon)], withLinks([soon]));
      button(host, "Decline")!.click();
      await vi.waitFor(() => expect(toast).toHaveBeenCalled());
      storeKeeps([kept("nils", { linkEnd: soon })]);
      declineToast().onClose();
      await vi.waitFor(() => expect(lineText(host)).toEqual([keptAt("nils"), sentence(soon)]));
      syncActor.send(statusSeen.create({ status: withLinks([]) }));
      await vi.waitFor(() => expect(lineText(host)).toEqual([keptAt("nils")]));
    });
  });

  test("another album's page shows no line for a held Decline", async () => {
    vi.mocked(toast).mockClear();
    const host = await show([ask("nils", true)]);
    button(host, "Decline")!.click();
    await vi.waitFor(() => expect(host.querySelector("[data-declined-line]")).not.toBeNull());
    const f9 = { ...status, folder: { ...status.folder, id: "f9", name: "Cabin" } };
    syncActor.send(statusSeen.create({ status: f9 as unknown as SyncStatus }));
    const other = document.createElement("div");
    render(albumView("f9"), other);
    await vi.waitFor(() => expect(other.textContent).toContain("Cabin"));
    expect(other.querySelector("[data-declined-line]")).toBeNull();
  });

  test("Decline, Undo, then Accept lets the person in and nothing was declined", async () => {
    vi.mocked(toast).mockClear();
    vi.mocked(gateway.respond).mockClear();
    const host = await show([ask("nils", true), ask("ola", true)]);
    button(host, "Decline")!.click();
    await vi.waitFor(() => expect(toast).toHaveBeenCalled());
    declineToast().action.run();
    await vi.waitFor(() => expect(flat(host)).toContain("nils wants"));
    declineToast().onClose();
    await requestsActor.settled();
    expect(gateway.respond).not.toHaveBeenCalled();
    button(host, "Accept, can look")!.click();
    await vi.waitFor(() =>
      expect(gateway.respond).toHaveBeenCalledWith("f1", "nils", true, "reader", "id-nils"),
    );
    expect(gateway.respond).toHaveBeenCalledTimes(1);
    await requestsActor.settled();
  });

  test("a Decline that cannot be sent brings the card back", async () => {
    vi.mocked(toast).mockClear();
    const host = await show([ask("nils", true)]);
    vi.mocked(gateway.respond).mockResolvedValueOnce([new Error("offline"), null] as never);
    button(host, "Decline")!.click();
    await vi.waitFor(() => expect(toast).toHaveBeenCalled());
    vi.mocked(gateway.requests).mockClear();
    declineToast().onClose();
    await vi.waitFor(() => expect(flat(host)).toContain("nils wants"));
    expect(toast).toHaveBeenCalledWith("Couldn't decline nils. The request is back.");
    await requestsActor.settled();
    expect(gateway.requests).not.toHaveBeenCalled();
    expect(host.querySelector("[data-declined-line]")).toBeNull();
  });

  test("a Decline without a name that cannot be sent says 'them' in lower case", async () => {
    vi.mocked(toast).mockClear();
    const host = await show([{ ...ask("k9", true), requesterName: "" }]);
    vi.mocked(gateway.respond).mockResolvedValueOnce([new Error("offline"), null] as never);
    button(host, "Decline")!.click();
    await vi.waitFor(() => expect(toast).toHaveBeenCalled());
    declineToast().onClose();
    await vi.waitFor(() =>
      expect(toast).toHaveBeenCalledWith("Couldn't decline them. The request is back."),
    );
    await requestsActor.settled();
  });

  test("a Decline answered with 'request cancelled' keeps the card gone, with no failure toast", async () => {
    vi.mocked(toast).mockClear();
    const host = await show([ask("nils", true)]);
    vi.mocked(gateway.respond).mockResolvedValueOnce([
      { code: "justus.photos/request-cancelled", message: "cancelled" },
      null,
    ] as never);
    button(host, "Decline")!.click();
    await vi.waitFor(() => expect(toast).toHaveBeenCalled());
    storeKeeps([]);
    declineToast().onClose();
    await requestsActor.settled();
    await vi.waitFor(() => expect(requestsActor.snapshot().context.heldDeclines).toEqual([]));
    expect(flat(host)).not.toContain("nils wants");
    expect(toast).not.toHaveBeenCalledWith(expect.stringContaining("Couldn't send your No"));
  });

  test("a failed answer shows why on that card, with no toast; Retry sends it again and says who is in", async () => {
    const host = await onPeoplePage([ask("nils", true), ask("ola", true)]);
    vi.mocked(gateway.respond)
      .mockResolvedValueOnce([new Error("invoke timeout for x"), null] as never)
      .mockResolvedValueOnce([null, { ok: true }] as never);
    const card = (k: string) =>
      [...host.querySelectorAll("li")].find((li) => flat(li).includes(`${k} wants`))!;
    [...card("nils").querySelectorAll("button")]
      .find((b) => name(b) === "Accept, can look")!
      .click();
    await vi.waitFor(() =>
      expect(card("nils").textContent).toContain("Couldn't answer nils. Try again."),
    );
    expect(card("nils").querySelector("[role=alert]")).not.toBeNull();
    expect(card("ola").querySelector("[role=alert]")).toBeNull();
    expect(toast).not.toHaveBeenCalled();
    [...card("nils").querySelectorAll("button")].find((b) => name(b) === "Retry")!.click();
    await vi.waitFor(() => expect(gateway.respond).toHaveBeenCalledTimes(2));
    await saysIn("nils is in");
    expect(gateway.respond).toHaveBeenLastCalledWith("f1", "nils", true, "reader", "id-nils");
    await requestsActor.settled();
    await vi.waitFor(() => expect(card("nils")).toBeUndefined());
  });

  test("a phone declined earlier says so and is left out of Accept all", async () => {
    const host = await show([
      ask("nils", true),
      { ...ask("bo", true), declinedEarlier: true },
      ask("ola", true),
    ]);
    const rows = [...host.querySelectorAll<HTMLElement>('li[data-motion-key^="request:"]')];
    const flagged = rows.filter((r) => r.textContent?.includes("Declined earlier"));
    expect(flagged).toHaveLength(1);
    expect(flagged[0]!.textContent).toContain("bo");
    expect(button(host, "Accept all 2, can only look")).toBeDefined();
  });

  test("a request from someone removed says who removed them and when, and is left out of Accept all", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 19, 15, 0));
    try {
      const host = await show([
        ask("nils", true),
        {
          ...ask("bo", true),
          removedEarlier: { name: "Bo", at: new Date(2026, 10, 19, 8, 10).getTime() },
        },
        {
          ...ask("ola", true),
          removedEarlier: { name: "Ola", at: new Date(2026, 10, 12, 9, 0).getTime(), by: "Ada" },
        },
        ask("kim", true),
      ]);
      const card = (key: string) =>
        [...host.querySelectorAll<HTMLElement>("li")].find((li) =>
          flat(li).includes(`${key} wants`),
        )!;
      const text = (key: string, id: string) =>
        card(key).querySelector(`[data-copy-id="${id}"]`)?.textContent;
      expect(text("bo", "album.removed_by_you")).toBe("You removed Bo this morning");
      expect(text("ola", "album.removed_by")).toBe("Ada removed Ola on 12 Nov");
      expect(text("nils", "album.removed_by_you")).toBeUndefined();
      expect(text("nils", "album.removed_by")).toBeUndefined();
      expect(button(host, "Accept all 2, can only look")).toBeDefined();
    } finally {
      vi.useRealTimers();
    }
  });

  test("two invite requests show Accept all 2, can only look below the list", async () => {
    const host = await show([ask("nils", true), ask("ola", true)]);
    const all = button(host, "Accept all 2, can only look")!;
    expect(all).toBeDefined();
    expect(
      host.querySelector("ul")!.compareDocumentPosition(all) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      [all, button(host, "Accept all 2, can add photos and videos")].map((b) => b?.className),
    ).toEqual([
      "ui-link disabled:pointer-events-none disabled:opacity-50",
      "ui-link disabled:pointer-events-none disabled:opacity-50",
    ]);
    expect(all.className).not.toContain("ui-btn");
    expect(host.textContent).not.toContain("They can see the photos");
    for (const list of [[ask("nils", true)], [ask("nils", true), ask("ola", false)]]) {
      const h = await show(list);
      expect([...h.querySelectorAll("button")].some((b) => name(b)?.startsWith("Accept all"))).toBe(
        false,
      );
    }
  });

  test("Accept all sends a Viewer answer to each, disables the buttons, then one toast", async () => {
    vi.mocked(toast).mockClear();
    const host = await show([ask("nils", true), ask("ola", true)]);
    const resolvers: ((v: unknown) => void)[] = [];
    vi.mocked(gateway.respond).mockImplementation(
      () => new Promise((r) => resolvers.push(r)) as never,
    );
    button(host, "Accept all 2, can only look")!.click();
    await vi.waitFor(() => expect(button(host, "Accept 2, can only look")).toBeDefined());
    button(host, "Accept 2, can only look")!.click();
    await vi.waitFor(() => expect(resolvers).toHaveLength(1));
    await vi.waitFor(() => {
      expect(button(host, "Accept all 2, can only look")?.disabled).toBe(true);
      const rowButtons = [
        ...host.querySelectorAll<HTMLButtonElement>('li[data-motion-key^="request:"] button'),
      ];
      expect(rowButtons.every((b) => b.disabled)).toBe(true);
    });
    resolvers[0]([null, { ok: true }]);
    await vi.waitFor(() => expect(resolvers).toHaveLength(2));
    expect(toast).not.toHaveBeenCalled();
    resolvers[1]([null, { ok: true }]);
    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith("2 people are in and can only look"));
    expect(toast).toHaveBeenCalledTimes(1);
    expect(vi.mocked(gateway.respond).mock.calls).toEqual([
      ["f1", "nils", true, "reader", "id-nils"],
      ["f1", "ola", true, "reader", "id-ola"],
    ]);
    await requestsActor.settled();
    vi.mocked(gateway.respond).mockResolvedValue([null, { ok: true }] as never);
  });

  test("Accept all as Collaborators says so on the sheet and lets everyone in as Collaborators", async () => {
    vi.mocked(toast).mockClear();
    vi.mocked(gateway.respond).mockClear();
    const host = await show([ask("nils", true), ask("ola", true)]);
    button(host, "Accept all 2, can add photos and videos")?.click();
    await vi.waitFor(() =>
      expect(button(host, "Accept 2, can add photos and videos")).toBeDefined(),
    );
    const dialog = host.querySelector('dialog[aria-label^="Accept these"]');
    expect({
      title: dialog?.getAttribute("aria-label"),
      body: dialog?.querySelector('[data-copy-id="album.accept_all_sheet_body_collaborators"]')
        ?.textContent,
    }).toEqual({
      title: "Accept these 2 people? They can add photos and videos.",
      body: "They'll see everything in “Trip”, including what's already there. They can add photos and videos. Anyone you don't know: cancel, then decline them.",
    });
    button(host, "Accept 2, can add photos and videos")?.click();
    await vi.waitFor(() =>
      expect(toast).toHaveBeenCalledWith("2 people are in and can add photos and videos"),
    );
    expect(vi.mocked(gateway.respond).mock.calls).toEqual([
      ["f1", "nils", true, "member", "id-nils"],
      ["f1", "ola", true, "member", "id-ola"],
    ]);
    await requestsActor.settled();
  });

  test("a dropped connection stops Accept all: reason and Retry, no toast; Retry finishes with one toast", async () => {
    vi.mocked(toast).mockClear();
    const host = await show([ask("nils", true), ask("ola", true)]);
    vi.mocked(gateway.respond)
      .mockResolvedValueOnce([null, { ok: true }] as never)
      .mockResolvedValueOnce([new Error("invoke timeout for x"), null] as never)
      .mockResolvedValueOnce([null, { ok: true }] as never);
    button(host, "Accept all 2, can only look")!.click();
    await vi.waitFor(() => expect(button(host, "Accept 2, can only look")).toBeDefined());
    button(host, "Accept 2, can only look")!.click();
    await vi.waitFor(() => expect(button(host, "Retry")).toBeDefined());
    expect(host.querySelector("[role=alert]")?.textContent).toContain(
      "Couldn't answer ola. Try again.",
    );
    expect(toast).not.toHaveBeenCalled();
    button(host, "Retry")!.click();
    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith("2 people are in and can only look"));
    expect(toast).toHaveBeenCalledTimes(1);
    await requestsActor.settled();
  });

  test("Accept all opens a sheet naming everyone and answers nobody until Accept", async () => {
    vi.mocked(gateway.respond).mockClear();
    const host = await show([
      ask("nils", true, "maple river stone"),
      ask("ola", true, "lamp ocean tiger"),
    ]);
    button(host, "Accept all 2, can only look")!.click();
    await vi.waitFor(() =>
      expect(host.querySelector('dialog[aria-label^="Accept these"]')).not.toBeNull(),
    );
    const dialog = host.querySelector('dialog[aria-label^="Accept these"]')!;
    expect(dialog.getAttribute("aria-label")).toBe("Accept these 2 people? They can only look.");
    expect(flat(dialog)).toContain("nils");
    expect(flat(dialog)).toContain("ola");
    expect(flat(dialog)).toContain("just now");
    expect(flat(dialog)).toContain("ID of the phone maple river stone");
    expect(flat(dialog)).toContain("ID of the phone lamp ocean tiger");
    expect(flat(dialog)).not.toContain("Then it's");
    expect([...dialog.querySelectorAll(".text-lg")].map((x) => x.textContent?.trim())).toEqual([
      "maple river stone",
      "lamp ocean tiger",
    ]);
    expect(flat(dialog)).toContain("everything in “Trip”");
    expect(gateway.respond).not.toHaveBeenCalled();
    await requestsActor.settled();
  });

  const sheetOf = (host: HTMLElement) => host.querySelector('dialog[aria-label^="Accept these"]');
  const openSheet = async (host: HTMLElement, n: number) => {
    button(host, `Accept all ${n}, can only look`)!.click();
    await vi.waitFor(() => expect(sheetOf(host)).not.toBeNull());
  };

  test("a sheet with three people says three and lists them", async () => {
    const host = await show([ask("nils", true), ask("ola", true), ask("kim", true)]);
    await vi.waitFor(() => expect(button(host, "Accept all 3, can only look")).toBeDefined());
    await openSheet(host, 3);
    expect(sheetOf(host)!.getAttribute("aria-label")).toBe(
      "Accept these 3 people? They can only look.",
    );
    expect(sheetOf(host)!.querySelectorAll("li")).toHaveLength(3);
    expect(buttonNamed(sheetOf(host)!, /^Accept 3, can only look$/)).toBeDefined();
    await requestsActor.settled();
  });

  test("a tap on a name inside the sheet does not close it", async () => {
    const host = await show([ask("nils", true), ask("ola", true)]);
    await openSheet(host, 2);
    (sheetOf(host)!.querySelector("li") as HTMLElement).click();
    await requestsActor.settled();
    expect(sheetOf(host)).not.toBeNull();
    expect(requests.state()).toBe("confirmingAcceptAll");
  });

  /** The next load of the list waits until the test lets it through. */
  function holdReload() {
    let finish: (answer: unknown) => void = () => {};
    const held = new Promise((resolve) => {
      finish = resolve;
    });
    vi.mocked(gateway.requests).mockReturnValueOnce(held as never);
    heldReloads.push(() => finish([null, { requests: [] }]));
    return { resolve: finish };
  }

  test("a tap on Accept while the list reloads lets in the person on that card", async () => {
    const host = await show([ask("nils", true), ask("ola", true)]);
    const nils = button(host, "Accept, can look")!;
    const reload = holdReload();
    requests.refresh();
    reload.resolve([null, { requests: [ask("ola", true), ask("nils", true)] }]);
    await requestsActor.settled();
    await vi.waitFor(() => expect(button(host, "Accept, can look")).not.toBe(nils));
    holdReload();
    requests.refresh();
    await vi.waitFor(() => expect(requests.state()).toBe("loadingRequests"));
    vi.mocked(gateway.respond).mockClear();
    nils.click();
    await vi.waitFor(() =>
      expect(vi.mocked(gateway.respond).mock.calls).toEqual([
        ["f1", "nils", true, "reader", "id-nils"],
      ]),
    );
  });

  test("closing the Accept all sheet puts focus on its button while the list still reloads", async () => {
    document.body.replaceChildren();
    const host = await show([ask("nils", true), ask("ola", true)]);
    document.body.append(host);
    await openSheet(host, 2);
    holdReload();
    host.querySelector<HTMLButtonElement>("[data-accept-all-cancel]")!.click();
    await vi.waitFor(() => expect(sheetOf(host)).toBeNull());
    expect(requests.state()).toBe("loadingRequests");
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(button(host, "Accept all 2, can only look")),
    );
  });

  test("focus lands on Cancel when the sheet opens and stays on Accept after a re-render", async () => {
    document.body.replaceChildren();
    friends.close();
    await new Promise((r) => setTimeout(r, 50));
    const host = await show([ask("nils", true), ask("ola", true)]);
    document.body.append(host);
    await openSheet(host, 2);
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(host.querySelector("[data-accept-all-cancel]")),
    );
    const accept = buttonNamed(sheetOf(host)!, /^Accept 2, can only look$/)!;
    accept.focus();
    syncActor.send(statusSeen.create({ status }));
    await new Promise((r) => setTimeout(r, 20));
    expect(flat(document.activeElement!).trim()).toBe("Accept 2, can only look");
    await requestsActor.settled();
  });

  test("closing the Collaborators sheet puts focus back on its own Accept all button", async () => {
    document.body.replaceChildren();
    const host = await show([ask("nils", true), ask("ola", true)]);
    document.body.append(host);
    button(host, "Accept all 2, can add photos and videos")?.click();
    await vi.waitFor(() => expect(sheetOf(host)).not.toBeNull());
    sheetOf(host)?.dispatchEvent(new Event("cancel", { cancelable: true }));
    await requestsActor.settled();
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(button(host, "Accept all 2, can add photos and videos")),
    );
  });

  test("Accept all is not stuck when the sheet is open in another album", async () => {
    const host = await show([ask("nils", true), ask("ola", true)]);
    await openSheet(host, 2);
    const other = document.createElement("div");
    const f2 = {
      ...status,
      folder: { ...status.folder, id: "f2", name: "Other" },
    } as unknown as SyncStatus;
    syncActor.send(statusSeen.create({ status: f2 }));
    render(albumView("f2"), other);
    await vi.waitFor(() => expect(other.textContent).toBeDefined());
    expect(sheetOf(other)).toBeNull();
  });

  test("leaving the page closes the sheet, lets nobody in and reloads the list", async () => {
    vi.mocked(gateway.respond).mockClear();
    const host = await show([ask("nils", true), ask("ola", true)]);
    await openSheet(host, 2);
    open("/help");
    await vi.waitFor(() => expect(requests.state()).not.toBe("confirmingAcceptAll"));
    await requestsActor.settled();
    expect(gateway.respond).not.toHaveBeenCalled();
    expect(sheetOf(host)).toBeNull();
    open("/");
  });

  test.each([
    [
      "Cancel",
      (host: HTMLElement) =>
        (host.querySelector("[data-accept-all-cancel]") as HTMLElement).click(),
    ],
    [
      "Escape",
      (host: HTMLElement) =>
        host
          .querySelector('dialog[aria-label^="Accept these"]')!
          .dispatchEvent(new Event("cancel", { cancelable: true })),
    ],
    [
      "a tap outside",
      (host: HTMLElement) => tapOutside(host.querySelector('dialog[aria-label^="Accept these"]')!),
    ],
  ])("%s closes the Accept all sheet, lets nobody in and keeps both cards", async (_n, close) => {
    vi.mocked(gateway.respond).mockClear();
    const host = await show([ask("nils", true), ask("ola", true)]);
    button(host, "Accept all 2, can only look")!.click();
    await vi.waitFor(() =>
      expect(host.querySelector('dialog[aria-label^="Accept these"]')).not.toBeNull(),
    );
    close(host);
    await vi.waitFor(() =>
      expect(host.querySelector('dialog[aria-label^="Accept these"]')).toBeNull(),
    );
    await requestsActor.settled();
    expect(gateway.respond).not.toHaveBeenCalled();
    expect(host.querySelectorAll('li[data-motion-key^="request:"]')).toHaveLength(2);
  });

  test("Decline lowers the count and the button goes at one", async () => {
    const host = await show([ask("nils", true), ask("ola", true), ask("kim", true)]);
    vi.mocked(gateway.respond).mockResolvedValue([null, { ok: true }] as never);
    const decline = (k: string) =>
      [...host.querySelectorAll("li")]
        .find((li) => flat(li).includes(`${k} wants`))!
        .querySelectorAll("button");
    [...decline("nils")].find((b) => name(b) === "Decline")!.click();
    await vi.waitFor(() => expect(button(host, "Accept all 2, can only look")).toBeDefined());
    [...decline("ola")].find((b) => name(b) === "Decline")!.click();
    await vi.waitFor(() => expect(button(host, "Accept all 2, can only look")).toBeUndefined());
    expect(
      [...host.querySelectorAll("button")].some((b) => name(b)?.startsWith("Accept all")),
    ).toBe(false);
    await requestsActor.settled();
    vi.mocked(gateway.respond).mockResolvedValue([null, { ok: true }] as never);
  });

  test("acceptAllToast: singular and plural, for each role", () => {
    expect(acceptAllToast({ count: 1, role: "reader", folderId: "f1" })).toBe(
      "1 person is in and can only look",
    );
    expect(acceptAllToast({ count: 13, role: "reader", folderId: "f1" })).toBe(
      "13 people are in and can only look",
    );
    expect(acceptAllToast({ count: 1, role: "member", folderId: "f1" })).toBe(
      "1 person is in and can add photos and videos",
    );
    expect(acceptAllToast({ count: 13, role: "member", folderId: "f1" })).toBe(
      "13 people are in and can add photos and videos",
    );
  });

  test("declinedToast names who was declined", () => {
    expect(declinedToast("Nils")).toBe("Declined Nils");
    expect(declinedToast("")).toBe("Declined that request");
    expect(declinedToast(copy("requests.they"))).toBe("Declined that request");
  });

  test("a plain request keeps a single Accept that sends the member role", async () => {
    const host = await show([ask("ola", false)]);
    expect(host.textContent).not.toContain("Sees every photo");
    expect(button(host, "Accept, can look")).toBeUndefined();
    button(host, "Accept")!.click();
    await vi.waitFor(() =>
      expect(gateway.respond).toHaveBeenCalledWith("f1", "ola", true, "member", "id-ola"),
    );
  });
});

describe("album viewer rows", () => {
  beforeEach(openPeoplePage);
  test("a Viewer row says Viewer with a presence dot, and the sheet has the adding switch off, and Remove", async () => {
    const viewerStatus = {
      ...status,
      members: [
        { key: "k0", name: "Me", admin: true, connected: true, color: 0 },
        { key: "k1", name: "Nils", admin: false, connected: true, identity: "i1", viewer: true },
      ],
    } as unknown as SyncStatus;
    syncActor.send(statusSeen.create({ status: viewerStatus }));
    const host = document.createElement("div");
    render(albumView("f1"), host);
    const row = memberRows(host)[1];
    expect(row.querySelector('[data-copy-id="member.role_viewer"]')).not.toBeNull();
    expect(row.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe(
      copy("people.connected"),
    );
    const sheet = await openPersonSheet(host, { name: "Kimmy" });
    expect(controls(sheet)).toEqual(ADMIN_SHEET.with(2, "Rename"));
    expect(addingSwitch(sheet)?.getAttribute("aria-checked")).toBe("false");
  });

  /** A status with the Admin and one Viewer, Kimmy, who has the given ask fields. */
  const kimmyViewer = (ask: Record<string, unknown>) =>
    ({
      ...status,
      members: [
        { key: "k0", name: "Me", admin: true, connected: true, color: 0 },
        {
          key: "k1",
          name: "Kimmy",
          admin: false,
          connected: true,
          identity: "i1",
          viewer: true,
          ...ask,
        },
      ],
    }) as unknown as SyncStatus;

  test("a Viewer's waiting ask reads on their row, with Let and Not now", () => {
    const asking = kimmyViewer({ askedToAdd: 5 });
    syncActor.send(statusSeen.create({ status: asking }));
    const host = document.createElement("div");
    render(albumView("f1"), host);
    const row = memberRows(host)[1];
    expect(flat(row.querySelector("[data-row-ask]")!).trim()).toBe(
      "Kimmy asked to add photos and videos",
    );
    expect(controls(row).slice(1)).toEqual(["Let Kimmy add photos and videos", "Not now"]);
  });

  test("a Viewer whose ask the Admin put away reads that, with the adding switch off in the sheet and no Not now", async () => {
    const putAway = kimmyViewer({ askPutAway: true });
    syncActor.send(statusSeen.create({ status: putAway }));
    const host = document.createElement("div");
    render(albumView("f1"), host);
    const row = memberRows(host)[1];
    expect(flat(row.querySelector("[data-row-ask]")!).trim()).toBe(
      "Kimmy asked to add photos and videos. You said not now.",
    );
    expect(row.querySelectorAll("button")).toHaveLength(1);
    const sheet = await openPersonSheet(host, { name: "Kimmy" });
    expect(controls(sheet)).toEqual(ADMIN_SHEET.with(2, "Rename"));
    expect(addingSwitch(sheet)?.getAttribute("aria-checked")).toBe("false");
  });

  test("a Viewer with no ask has no ask line and no Not now", () => {
    const plainViewer = {
      ...status,
      members: [
        { key: "k0", name: "Me", admin: true, connected: true, color: 0 },
        { key: "k1", name: "Nils", admin: false, connected: true, identity: "i1", viewer: true },
      ],
    } as unknown as SyncStatus;
    syncActor.send(statusSeen.create({ status: plainViewer }));
    const host = document.createElement("div");
    render(albumView("f1"), host);
    const row = memberRows(host)[1];
    expect(row.querySelector("[data-row-ask]")).toBeNull();
    expect(controls(row)).not.toContain("Not now");
  });

  test("while Not now on the row saves, the row's Not now waits", async () => {
    let answer!: (r: unknown) => void;
    vi.mocked(gateway.putAskAway).mockReturnValueOnce(new Promise((r) => (answer = r)) as never);
    const asking = kimmyViewer({ askedToAdd: 5 });
    syncActor.send(statusSeen.create({ status: asking }));
    const host = document.createElement("div");
    render(albumView("f1"), host);
    buttonNamed(host, /^Not now$/)?.click();
    await vi.waitFor(() => expect(peopleActor.snapshot().path[0]).toBe("savingChange"));
    const waited = host.querySelector<HTMLButtonElement>('[data-row-not-now="k1"]')?.disabled;
    answer([null, { ok: true }]);
    await vi.waitFor(() => expect(peopleActor.snapshot().path[0]).toBe("resting"));
    expect(waited).toBe(true);
  });

  test("Not now on the row puts the ask away and keeps the sheet open", async () => {
    const asking = kimmyViewer({ askedToAdd: 5 });
    syncActor.send(statusSeen.create({ status: asking }));
    const host = document.createElement("div");
    render(albumView("f1"), host);
    buttonNamed(host, /^Not now$/)?.click();
    await vi.waitFor(() =>
      expect(gateway.putAskAway).toHaveBeenCalledWith("f1", { memberKey: "k1", askedAt: 5 }),
    );
    await vi.waitFor(() => expect(peopleActor.snapshot().path[0]).toBe("resting"));
  });

  test("Remove on a Collaborator says what their phone keeps and whose photos leave", async () => {
    const holders = (others: unknown[]) => ({
      kind: "inAlbum",
      here: true,
      previewHere: false,
      others,
      quiet: [],
      unsure: [],
      waiting: [],
      previews: [],
      former: [],
      left: [],
    });
    const ben = { key: "k1", name: "Kimmy", connected: true };
    vi.mocked(gateway.list).mockResolvedValue([
      null,
      {
        photos: [
          { id: "a", folderId: "f1", mine: true, member: { key: "k0" }, holders: holders([ben]) },
          { id: "b", folderId: "f1", mine: false, member: ben, holders: holders([ben]) },
          { id: "c", folderId: "f2", mine: false, member: ben, holders: holders([ben]) },
        ],
      },
    ] as never);
    await gallery.load();
    await vi.waitFor(() =>
      expect(galleryViewModel(galleryActor.snapshot(), null).state).toBe("showingPhotos"),
    );
    vi.mocked(confirmAction).mockResolvedValueOnce(false);
    const host = document.createElement("div");
    syncActor.send(statusSeen.create({ status }));
    render(albumView("f1"), host);
    await tapInPersonSheet(host, { name: "Kimmy", button: /^Remove / });
    await vi.waitFor(() =>
      expect(confirmAction).toHaveBeenLastCalledWith({
        title: "Remove Kimmy?",
        detail:
          "Kimmy gets nothing new, but keeps the 2 photos they have.\nThe 1 photo Kimmy added leaves this album on your phone now.",
        confirmLabel: "Remove",
        tone: "danger",
      }),
    );
  });

  test("the Admin taps Let add photos on a Viewer and gets a toast", async () => {
    const viewerStatus = {
      ...status,
      members: [
        { key: "k0", name: "Me", admin: true, connected: true, color: 0 },
        { key: "k1", name: "Nils", admin: false, connected: false, identity: "i1", viewer: true },
      ],
    } as unknown as SyncStatus;
    syncActor.send(statusSeen.create({ status: viewerStatus }));
    const host = document.createElement("div");
    render(albumView("f1"), host);
    const sheet = await openPersonSheet(host, { name: "Kimmy" });
    addingSwitch(sheet)?.click();
    await vi.waitFor(() => expect(gateway.makeMember).toHaveBeenCalledWith("f1", "k1"));
    await vi.waitFor(() =>
      expect(toast).toHaveBeenCalledWith("Kimmy can add photos and videos now"),
    );
  });

  test("a let with no name says They can add photos and videos now", async () => {
    people.letViewerAddPhotos("f1", "k1");
    await vi.waitFor(() =>
      expect(toast).toHaveBeenCalledWith("They can add photos and videos now"),
    );
  });

  test("the Admin removes a Collaborator and gets a toast naming them", async () => {
    vi.mocked(gateway.removeMember).mockResolvedValue([null, { ok: true }] as any);
    vi.mocked(confirmAction).mockResolvedValueOnce(true);
    const host = document.createElement("div");
    syncActor.send(statusSeen.create({ status }));
    render(albumView("f1"), host);
    await tapInPersonSheet(host, { name: "Kimmy", button: /^Remove / });
    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith("Kimmy is no longer in Trip."));
  });

  test("a removed person whose row read not connected gets the next-connect toast", async () => {
    vi.mocked(gateway.removeMember).mockResolvedValue([null, { ok: true }] as any);
    vi.mocked(toast).mockClear();
    vi.mocked(confirmAction).mockResolvedValueOnce(true);
    const host = document.createElement("div");
    syncActor.send(statusSeen.create({ status }));
    render(albumView("f1"), host);
    await tapInPersonSheet(host, { name: "Zed", button: /^Remove / });
    await vi.waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        "Zed is no longer in Trip. They'll see that the next time they connect.",
      ),
    );
  });

  test("the toast keeps what the row read at the tap when presence flips during the call", async () => {
    let finish: (v: unknown) => void = () => {};
    vi.mocked(gateway.removeMember).mockReturnValue(
      new Promise((r) => {
        finish = r;
      }) as any,
    );
    vi.mocked(toast).mockClear();
    vi.mocked(confirmAction).mockResolvedValueOnce(true);
    const host = document.createElement("div");
    syncActor.send(statusSeen.create({ status }));
    render(albumView("f1"), host);
    await tapInPersonSheet(host, { name: "Kimmy", button: /^Remove / });
    await vi.waitFor(() => expect(gateway.removeMember).toHaveBeenCalled());
    const away = {
      ...status,
      members: (status as unknown as { members: object[] }).members.map((m) =>
        (m as { key: string }).key === "k1"
          ? { ...m, connected: false, lastSeenAt: Date.now() - 2 * 3600_000 }
          : m,
      ),
    } as unknown as SyncStatus;
    syncActor.send(statusSeen.create({ status: away }));
    finish([null, { ok: true }]);
    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith("Kimmy is no longer in Trip."));
  });

  test("a removal leaves the shown invite link as it is", async () => {
    vi.mocked(gateway.removeMember).mockResolvedValue([null, { ok: true }] as any);
    vi.mocked(toast).mockClear();
    vi.mocked(confirmAction).mockResolvedValueOnce(true);
    const withInvite = {
      ...status,
      folder: { ...status.folder, invite: { code: "c1", owner: "o" } },
    } as unknown as SyncStatus;
    const host = document.createElement("div");
    syncActor.send(statusSeen.create({ status: withInvite }));
    render(albumView("f1"), host);
    inviteLink.createLink("f1", { code: "c1" });
    await inviteLinkActor.settled();
    const before = inviteLinkViewOf(inviteLinkActor.snapshot());
    expect(before.state).toBe("linkMade");
    await tapInPersonSheet(host, { name: "Kimmy", button: /^Remove / });
    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith("Kimmy is no longer in Trip."));
    expect(inviteLinkViewOf(inviteLinkActor.snapshot())).toEqual(before);
  });

  test("a failed removal sends no toast", async () => {
    vi.mocked(gateway.removeMember).mockResolvedValue([new Error("no"), null] as any);
    vi.mocked(toast).mockClear();
    vi.mocked(confirmAction).mockResolvedValueOnce(true);
    const host = document.createElement("div");
    syncActor.send(statusSeen.create({ status }));
    render(albumView("f1"), host);
    await tapInPersonSheet(host, { name: "Kimmy", button: /^Remove / });
    await vi.waitFor(() => expect(gateway.removeMember).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(toast).not.toHaveBeenCalled();
    const shown = () => host.querySelector('[data-motion-key="section:members"] [role="alert"]');
    expect(shown()).not.toBeNull();
    people.leavePage("f1");
    expect(shown()).toBeNull();
  });

  test("both member buttons are disabled while Let add photos is in progress", async () => {
    vi.mocked(gateway.makeMember).mockReturnValue(new Promise(() => {}));
    const busyStatus = {
      ...status,
      members: [
        { key: "k0", name: "Me", admin: true, connected: true, color: 0 },
        { key: "k1", name: "Nils", admin: false, connected: false, identity: "i1", viewer: true },
        { key: "k2", name: "Ada", admin: false, connected: false, identity: "i2", color: 2 },
      ],
    } as unknown as SyncStatus;
    syncActor.send(statusSeen.create({ status: busyStatus }));
    const host = document.createElement("div");
    render(albumView("f1"), host);
    const letButton = () => addingSwitch(host);
    const removeButton = () => buttonNamed(host, /^Remove from Trip$/);
    await openPersonSheet(host, { name: "Nils" });
    expect(letButton()?.disabled).toBe(false);
    expect(removeButton()?.disabled).toBe(false);
    letButton()?.click();
    await vi.waitFor(() => expect(gateway.makeMember).toHaveBeenCalled());
    render(albumView("f1"), host);
    await openPersonSheet(host, { name: "Nils" });
    expect(letButton()?.disabled).toBe(true);
    expect(removeButton()?.disabled).toBe(true);
  });

  test("non-Viewers have no Let add photos button", () => {
    syncActor.send(statusSeen.create({ status }));
    const host = document.createElement("div");
    render(albumView("f1"), host);
    expect(host.textContent).not.toContain("Let add photos");
  });
});

describe("album requests motion", () => {
  type Call = { el: Element; keyframes: any; options: any };
  let calls: Call[];
  const saved = {
    animate: Element.prototype.animate,
    getAnimations: Element.prototype.getAnimations,
    rect: Element.prototype.getBoundingClientRect,
    matchMedia: window.matchMedia,
  };

  beforeEach(() => {
    calls = [];
    Element.prototype.animate = function (this: Element, keyframes: any, options: any) {
      calls.push({ el: this, keyframes, options });
      return { finished: Promise.resolve() } as any;
    };
    Element.prototype.getAnimations = (() => []) as any;
    // The requests card is one row of 56px per request plus its heading. A
    // `contents` wrapper has no box of its own: it is as tall as its children.
    const height = (el: Element): number =>
      el.classList.contains("contents")
        ? [...el.children].reduce((n, e) => n + height(e), 0)
        : el.matches('[data-motion-key="section:requests"]')
          ? 56 * (1 + el.querySelectorAll("li").length)
          : el.matches("[data-declined-line]")
            ? 20 * el.querySelectorAll("p").length
            : 56;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      let box: Element = this;
      while (box.parentElement?.classList.contains("contents")) box = box.parentElement;
      const parent = box.parentElement;
      const before = parent ? [...parent.children].indexOf(box) : 0;
      const top = parent
        ? [...parent.children].slice(0, before).reduce((n, e) => n + height(e), 0)
        : 0;
      return { left: 0, top, width: 300, height: height(this) } as any;
    };
    window.matchMedia = (() => ({ matches: false })) as any;
    window.innerWidth = 400;
    window.innerHeight = 800;
  });

  afterEach(() => {
    Element.prototype.animate = saved.animate;
    Element.prototype.getAnimations = saved.getAnimations;
    Element.prototype.getBoundingClientRect = saved.rect;
    window.matchMedia = saved.matchMedia;
    document.body.replaceChildren();
    vi.mocked(gateway.requests).mockResolvedValue([null, { requests: [] }] as never);
  });

  const ask = (requesterKey: string) => ({
    folderId: "f1",
    folderName: "Trip",
    requesterKey,
    requesterName: requesterKey,
    shareKey: "s",
    requestedAt: Date.now(),
  });
  const sections = ["invite", "members", "advanced"];
  const byKey = (host: HTMLElement, key: string) =>
    host.querySelector<HTMLElement>(`[data-motion-key="${key}"]`)!;
  const mine = (host: HTMLElement) =>
    calls.filter((c) => host.contains(c.el) || c.el.parentElement === document.body);
  const load = async (list: ReturnType<typeof ask>[]) => {
    vi.mocked(gateway.requests).mockResolvedValue([null, { requests: list }] as never);
    requests.refresh();
    await requestsActor.settled();
  };
  const mountWith = async (list: ReturnType<typeof ask>[]) => {
    await load([]);
    syncActor.send(statusSeen.create({ status }));
    const host = document.createElement("div");
    document.body.append(host);
    render(albumView("f1"), host);
    if (list.length > 0) {
      await load(list);
      await vi.waitFor(() => expect(host.textContent).toContain("wants to join"));
      await Promise.resolve();
    }
    calls = [];
    return host;
  };
  const slides = (host: HTMLElement, delay?: number) =>
    sections.map((s) => {
      const c = mine(host).find((x) => x.el === byKey(host, `section:${s}`));
      expect(c, s).toBeDefined();
      if (delay !== undefined) expect(c!.options.delay).toBe(delay);
      return c!;
    });

  test("a join request fades its card in and slides the sections below", async () => {
    const host = await mountWith([]);
    const invite = byKey(host, "section:invite");
    const members = byKey(host, "section:members");
    const rows = memberRows(host);
    await load([ask("nils")]);
    await vi.waitFor(() => expect(host.textContent).toContain("wants to join"));
    await Promise.resolve();
    expect(byKey(host, "section:invite")).toBe(invite);
    expect(byKey(host, "section:members")).toBe(members);
    memberRows(host).forEach((row, i) => expect(row).toBe(rows[i]));
    const card = mine(host).find((c) => c.el === byKey(host, "section:requests"))!;
    expect(card.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    slides(host);
    rows.forEach((row) => expect(mine(host).some((c) => c.el === row)).toBe(false));
  });

  test("accepting the last request fades the card out and slides the sections up", async () => {
    const host = await mountWith([ask("nils")]);
    const card = byKey(host, "section:requests");
    vi.mocked(gateway.requests).mockResolvedValue([null, { requests: [] }] as never);
    [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Accept")!.click();
    await vi.waitFor(() => expect(host.textContent).not.toContain("wants to join"));
    await requestsActor.settled();
    expect(card.inert).toBe(true);
    const fade = calls.find((c) => c.el === card)!;
    expect(fade.keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    slides(host, 150);
    memberRows(host).forEach((row) => expect(calls.some((c) => c.el === row)).toBe(false));
  });

  test("answering one of two requests fades only that row", async () => {
    const host = await mountWith([ask("nils"), ask("ola")]);
    const card = byKey(host, "section:requests");
    const nils = byKey(host, "request:f1/nils");
    const ola = byKey(host, "request:f1/ola");
    vi.mocked(gateway.requests).mockResolvedValue([null, { requests: [ask("ola")] }] as never);
    [...nils.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Decline")!.click();
    await vi.waitFor(() => expect(flat(host)).not.toContain("nils wants"));
    await requestsActor.settled();
    expect(byKey(host, "section:requests")).toBe(card);
    expect(byKey(host, "request:f1/ola")).toBe(ola);
    const fade = calls.find((c) => c.el === nils)!;
    expect(fade.keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    slides(host, 0);
    expect(calls.some((c) => c.el === card)).toBe(false);
  });
});

describe("leave and delete copy", () => {
  const ada = { key: "ada", name: "Ada", you: false, admin: true, connected: true };
  const cy = { key: "cy", name: "Cy", you: false, admin: false, connected: false };
  const ben = { key: "ben", name: "Ben", you: true, admin: false, connected: true };
  const people = [ada, cy, ben];
  const holds = (over: Record<string, unknown>) =>
    ({
      kind: "inAlbum",
      here: true,
      previewHere: false,
      others: [],
      quiet: [],
      unsure: [],
      waiting: [],
      previews: [],
      former: [],
      left: [],
      ...over,
    }) as never;
  const photo = (over: Record<string, unknown>) =>
    ({ id: "p", mine: true, holders: holds(over) }) as unknown as Photo;
  const sheet = (mine: unknown[] | undefined, who = people) =>
    leaveDetail({ role: "member", adminName: "Ada", mine: mine as never, people: who });
  const base = (n: string) =>
    `It disappears from this phone, along with the ${n} you added. Your ${n} will be deleted for everyone.`;
  const back = " To come back you need an invite link from Ada.";
  const adaHas = { others: [ada] };

  test("A: Ada's phone is on, Cy has previews", () => {
    const mine = [adaHas, adaHas, { others: [ada], previews: [cy] }].map(photo);
    expect(sheet(mine)).toBe(
      `${base("3 photos")} Ada loses them now. Cy loses them the next time their phone connects.${back}`,
    );
  });

  test("B: Ada's phone is off, so both lose them later", () => {
    const off = [{ ...ada, connected: false }, cy, ben];
    const mine = [adaHas, { others: [ada], previews: [cy] }].map(photo);
    expect(sheet(mine, off)).toBe(
      `${base("2 photos")} Ada and Cy lose them the next time their phones connect.${back}`,
    );
  });

  test("a video of which others only have the still picture is only on this phone", () => {
    const video = { ...photo({ previews: [ada, cy] }), video: { durationMs: 1000 } };
    expect(sheet([video])).toBe(
      `${base("1 video")} 1 video is on no other phone yet, so no one else can get it after you leave.${back}`,
    );
  });

  test("a video Ada played all of is lost to her, not to Cy who has its still picture", () => {
    const video = { ...photo({ others: [ada], previews: [cy] }), video: { durationMs: 1000 } };
    expect(sheet([video])).toBe(`${base("1 video")} Ada loses it now.${back}`);
  });

  test("C: a Collaborator who added nothing reads no photo sentence", () => {
    expect(sheet([])).toBe(`It disappears from this phone.${back}`);
  });

  test("D: a Viewer reads the plain sheet", () => {
    expect(leaveDetail({ role: "reader", adminName: "the Admin", mine: undefined, people })).toBe(
      "It disappears from this phone. To come back you need an invite link from the Admin.",
    );
  });

  test("the list of photos is not read yet", () => {
    expect(sheet(undefined)).toBe(
      `It disappears from this phone, along with the photos and videos you added.${back}`,
    );
  });

  test("nobody is sent to an Admin whose phone was replaced", () => {
    const asked = { adminName: "Ada", mine: [], people } as const;
    expect(leaveDetail({ ...asked, role: "reader", ledByLostPhone: "yours" })).toBe(
      "The album disappears from this phone now, and from your computer after 30 days. You can't get it back.",
    );
    for (const role of ["reader", "member"] as const) {
      expect(leaveDetail({ ...asked, role, ledByLostPhone: "theirs" })).toBe(
        "It disappears from this phone. You can't come back.",
      );
    }
  });

  test("nobody loses them now by the Admin's old phone", () => {
    const mine = [photo({ others: [ada], previews: [cy] })];
    const asked = { role: "member", adminName: "Ada", mine, people } as const;
    expect(leaveDetail({ ...asked, ledByLostPhone: "theirs" })).toBe(
      `${base("1 photo")} Ada and Cy lose it the next time their phones connect. You can't come back.`,
    );
  });

  test("photos from others that nobody can get any more come first, on their own line", () => {
    const shown = { lastCopies: 2 };
    expect(leaveDetail({ role: "reader", adminName: "Ada", mine: undefined, people, shown })).toBe(
      "2 photos from others may be only on this phone, and gone for everyone after you leave.\nIt disappears from this phone. To come back you need an invite link from Ada.",
    );
  });

  test("in an album led on a lost phone, photos and videos nobody else has are not called theirs", () => {
    const asked = { role: "reader", adminName: "Ada", mine: [], people } as const;
    const led = { ...asked, ledByLostPhone: "yours" } as const;
    const said = [
      leaveDetail({ ...led, shown: { lastCopies: 0 }, onlyYours: { photos: 1, videos: 1 } }),
      leaveDetail({ ...led, shown: { isUnchecked: true }, onlyYours: { photos: 1, videos: 0 } }),
      leaveDetail({ ...led, shown: { lastCopies: 0 }, onlyYours: { photos: 0, videos: 0 } }),
    ];
    const rest =
      "The album disappears from this phone now, and from your computer after 30 days. You can't get it back.";
    expect(said).toEqual([
      `1 photo and 1 video may be only on this phone or your computer, and gone for everyone after you leave.\n${rest}`,
      `Justus couldn't check which photos are only on this phone or your computer. Try again in a minute.\n${rest}`,
      rest,
    ]);
  });

  test("E: a photo no one else has is named as only on this phone", () => {
    const mine = [adaHas, adaHas, { waiting: [ada] }].map(photo);
    expect(sheet(mine)).toBe(
      `${base("3 photos")} Ada loses them now. 1 photo is on no other phone yet, so no one else can get it after you leave.${back}`,
    );
  });

  test("E1: one photo, only his", () => {
    expect(sheet([photo({})])).toBe(
      `${base("1 photo")} 1 photo is on no other phone yet, so no one else can get it after you leave.${back}`,
    );
  });

  test("F: a photo with unknown holders drops the names and the sole line", () => {
    const mine = [photo({}), { id: "q", mine: true }];
    expect(sheet(mine)).toBe(`${base("2 photos")}${back}`);
  });

  test("an unloaded photo list says only what is always true", () => {
    expect(sheet(undefined)).toBe(
      `It disappears from this phone, along with the photos and videos you added.${back}`,
    );
  });

  const tail = "The album and its";
  test.each([
    [
      0,
      [],
      "Delete “Trip”?",
      `${tail} 0 photos are deleted from this phone. This can't be undone.`,
    ],
    [1, [], "Delete “Trip”?", `${tail} 1 photo are deleted from this phone. This can't be undone.`],
  ])("alone, %i photos", (photos, others, title, detail) => {
    expect(deleteSheet({ name: "Trip", items: { photos, videos: 0 }, others })).toEqual({
      title,
      detail,
    });
  });

  test("with videos in it, the delete sheet counts them apart", () => {
    const others = [{ name: "Ben", connectionOpen: true }];
    const { detail } = deleteSheet({ name: "Trip", items: { photos: 3, videos: 2 }, others });
    expect(detail).toContain("The album and its 3 photos and 2 videos, including");
  });

  test("until the album's list is here, the delete sheet gives no number", () => {
    const { detail } = deleteSheet({ name: "Trip", items: undefined, others: [] });
    expect(detail).toBe(
      "The album and its photos and videos are deleted from this phone. This can't be undone.",
    );
  });

  const head = (photos: number) =>
    `${tail} ${photos === 1 ? "1 photo" : `${photos} photos`}, including what others added, will be deleted for everyone.`;
  const rest = " This can't be undone. Copies saved outside Justus stay.";
  function openPhone(name: string) {
    return { name, connectionOpen: true };
  }
  function shutPhone(name: string) {
    return { name, connectionOpen: false };
  }
  test.each([
    [1, [openPhone("Ann")], " Ann loses it now."],
    [1, [shutPhone("Ann")], " Ann loses it the next time their phone connects."],
    [
      5,
      [openPhone("Ann"), shutPhone("Bo")],
      " Ann loses it now. Bo loses it the next time their phone connects.",
    ],
    [
      5,
      [shutPhone("Ann"), shutPhone("Bo")],
      " Ann and Bo lose it the next time their phones connect.",
    ],
    [5, [openPhone("Ann"), openPhone("Bo"), openPhone("Cy")], " Ann, Bo and Cy lose it now."],
    [
      5,
      [
        openPhone("Ann"),
        openPhone("Bo"),
        openPhone("Cy"),
        openPhone("Di"),
        shutPhone("Ed"),
        shutPhone("Flo"),
      ],
      " Ann, Bo, Cy and Di lose it now. Ed and Flo lose it the next time their phones connect.",
    ],
  ])("with others, %i photos, %j", (photos, others, lose) => {
    expect(deleteSheet({ name: "Trip", items: { photos, videos: 0 }, others })).toEqual({
      title: "Delete “Trip” for everyone?",
      detail: head(photos) + lose + rest,
    });
  });
});

const itemLabel = (i: Element) =>
  [...i.childNodes]
    .filter((n) => n.nodeType === Node.TEXT_NODE)
    .map((n) => n.textContent)
    .join("")
    .trim();

/** The menu of the album this phone is reading, as the album's page shows it. */
function shownMenu() {
  const { status: now } = syncActor.snapshot().context;
  return now ? albumMenu(now, { sort: "added" }) : nothing;
}

describe("album menu items", () => {
  test.each([
    ["creator", false, ["Archive", "Delete album"]],
    ["member", false, ["Archive", "Leave album"]],
    ["reader", false, ["Archive", "Leave album"]],
    ["reader", true, ["Archive"]],
  ] as const)("%s (pending %s)", (role, pending, labels) => {
    expect(albumMenuItems(role, pending).map((i) => i.label)).toEqual(labels);
  });

  test.each([
    ["reader", false, true, ["Archive", "Delete from this phone"]],
    ["member", false, true, ["Archive", "Delete from this phone"]],
    ["reader", true, true, ["Archive"]],
  ] as const)("removed %s (pending %s, removed %s)", (role, pending, removed, labels) => {
    expect(albumMenuItems(role, pending, removed).map((i) => i.label)).toEqual(labels);
  });

  test("an album from an old version starts a new one with its people, and goes from this phone", () => {
    expect(albumMenuItems("reader", false, true, "Trip", 2).map((i) => i.label)).toEqual([
      "Archive",
      "New album with these people",
      "Delete from this phone",
    ]);
  });

  test("an Admin's menu is Archive and Delete, whoever is in the album", () => {
    expect(albumMenuItems("creator", false, false).map((i) => i.label)).toEqual([
      "Archive",
      "Delete album",
    ]);
  });

  test("a Collaborator's menu is Archive and Leave", () => {
    expect(albumMenuItems("member", false, false).map((i) => i.label)).toEqual([
      "Archive",
      "Leave album",
    ]);
  });

  test("a removed person's dialog says the photos go and how to come back", () => {
    expect(removedDeleteSheet("Trip", "Anna")).toEqual({
      title: "Delete “Trip” from this phone?",
      detail:
        "You're no longer in this album. Its photos and videos are deleted from this phone. To come back you need a new invite link from Anna.",
      confirmLabel: "Delete",
    });
  });

  test("the album page shows the menu with the Admin's items", () => {
    syncActor.send(statusSeen.create({ status }));
    const host = document.createElement("div");
    render(shownMenu(), host);
    const button = host.querySelector("[aria-label='Album options']");
    // Its look is the shared icon button and nothing else; the space around it is the page's.
    const look = [...(button?.classList ?? [])].filter((name) => !/^-?m[trblxy]?-/.test(name));
    expect(look).toEqual(["ui-icon-btn"]);
    const items = [...host.querySelectorAll("wa-dropdown-item")];
    expect(items.map(itemLabel)).toEqual([
      "Date added",
      "Date taken",
      "Calendar",
      "Download all",
      "Copy your photos to another album",
      "Archive",
      "New album with these people",
      "Delete album",
    ]);
    expect(items[5]?.querySelector("span")?.textContent).toBe(
      copy("album.archive_hint", { name: status.folder.name }),
    );
    expect(items[6]?.querySelector("span")).toBeNull();
  });

  test("the menu ticks the sort in use, and the other one changes it", () => {
    syncActor.send(statusSeen.create({ status }));
    const host = document.createElement("div");
    render(shownMenu(), host);
    const [added, taken] = [...host.querySelectorAll("wa-dropdown-item")];
    const ticks = [added, taken].map((sort) => [sort.getAttribute("aria-label"), sort.checked]);
    expect(ticks).toEqual([
      ["Sort by Date added", true],
      ["Sort by Date taken", false],
    ]);
    const choice = new CustomEvent("wa-select", { detail: { item: taken } });
    Object.assign(taken, { value: taken.getAttribute("value") });
    host.querySelector("wa-dropdown")?.dispatchEvent(choice);
    expect(prefsActor.snapshot().context.sort).toBe("taken");
    prefs.setSort("added");
  });

  test("in the calendar there is no order to choose, and the calendar is ticked", () => {
    const host = document.createElement("div");
    render(albumMenu(status, { sort: "added", isCalendar: true }), host);
    const [first] = [...host.querySelectorAll("wa-dropdown-item")];
    expect([first.getAttribute("value"), first.checked]).toEqual(["calendar", true]);
    expect(first.previousElementSibling?.getAttribute("role")).not.toBe("separator");
  });

  describe("keeping everything on this phone", () => {
    const saved = { here: 120, total: 340 };
    function linesOf(keepAll: KeepAll | undefined, options = { isPhone: true }) {
      const lines = keepItems({ ...status.folder, keepAll }, { saved, ...options });
      return lines.map((line) => [line.label, line.isChosen, line.hint]);
    }

    test("off, it is one line that says what it saves, without a count", () => {
      expect(linesOf(undefined)).toEqual([
        ["Download all", false, "Saves videos before you play them."],
      ]);
    });

    test("off, the line shows even before the photos are counted", () => {
      const lines = keepItems(
        { ...status.folder, keepAll: undefined },
        { saved: undefined, isPhone: true },
      );
      expect(lines[0]?.hint).toBe("Saves videos before you play them.");
    });

    test("on, before the photos are counted, the line has no hint yet", () => {
      const lines = keepItems(
        { ...status.folder, keepAll: { mobileData: false } },
        { saved: undefined, isPhone: true },
      );
      expect(lines[0]?.hint).toBeUndefined();
    });

    test.each([
      [undefined, "120 of 340 saved. Keep Justus open."],
      ["mobileData", "120 of 340 saved"],
      ["noSpace", "120 of 340 saved"],
    ] as const)("on and paused by %s, it says %s", (paused, hint) => {
      expect(linesOf({ mobileData: false, paused })).toEqual([
        ["Download all", true, hint],
        ["Videos first", false, undefined],
        ["Use mobile data too", false, undefined],
      ]);
    });

    test("a computer has no mobile data to allow", () => {
      expect(linesOf({ mobileData: false }, { isPhone: false })).toEqual([
        ["Download all", true, "120 of 340 saved. Keep Justus open."],
        ["Videos first", false, undefined],
      ]);
    });

    test("the videos-first line is ticked when it is on", () => {
      expect(linesOf({ mobileData: false, videosFirst: true })[1]).toEqual([
        "Videos first",
        true,
        undefined,
      ]);
    });

    test("big videos left out are not counted as missing", () => {
      const keepAll = { mobileData: false, skipsBigVideos: true } as const;
      const video = { codec: "h264" } as unknown as Photo["video"];
      const photos = [{ mine: true }, { video, size: 100_000_001 }, { video, size: 100_000_000 }];
      expect(countSaved(photos, keepAll)).toEqual({ here: 1, total: 2 });
      expect(countSaved(photos, { mobileData: false })).toEqual({ here: 1, total: 3 });
    });

    describe("choosing a line keeps the other settings", () => {
      const chooseWith = (keepAll: KeepAll) => {
        syncActor.send(
          statusSeen.create({ status: { ...status, folder: { ...status.folder, keepAll } } }),
        );
        const host = document.createElement("div");
        render(shownMenu(), host);
        return (value: string) =>
          host
            .querySelector("wa-dropdown")
            ?.dispatchEvent(new CustomEvent("wa-select", { detail: { item: { value } } }));
      };
      let setKeepAll: MockInstance<typeof folders.setKeepAll>;
      beforeEach(() => {
        setKeepAll = vi.spyOn(folders, "setKeepAll").mockReturnValue(undefined);
      });
      afterEach(() => setKeepAll.mockRestore());

      test("Videos first turns on and keeps the rest", () => {
        const choose = chooseWith({ mobileData: false, skipsBigVideos: true });
        choose("keepVideosFirst");
        expect(setKeepAll).toHaveBeenCalledWith(
          {
            folderId: "f1",
            isOn: true,
            mobileData: false,
            skipsBigVideos: true,
            videosFirst: true,
          },
          "Trip",
        );
      });

      test("Videos first turns off and keeps the rest", () => {
        const choose = chooseWith({ mobileData: true, videosFirst: true });
        choose("keepVideosFirst");
        expect(setKeepAll).toHaveBeenCalledWith(
          {
            folderId: "f1",
            isOn: true,
            mobileData: true,
            skipsBigVideos: undefined,
            videosFirst: undefined,
          },
          "Trip",
        );
      });

      test("Download all on turns on with mobile data off", () => {
        const choose = chooseWith(undefined as unknown as KeepAll);
        choose("keepAll");
        expect(setKeepAll).toHaveBeenCalledWith(
          { folderId: "f1", isOn: true, mobileData: false },
          "Trip",
        );
      });

      test("on a phone, mobile data flips and keeps the rest", () => {
        Object.assign(window, { BareShell: true });
        const choose = chooseWith({ mobileData: false, videosFirst: true });
        choose("keepMobileData");
        expect(setKeepAll).toHaveBeenCalledWith(
          {
            folderId: "f1",
            isOn: true,
            mobileData: true,
            skipsBigVideos: undefined,
            videosFirst: true,
          },
          "Trip",
        );
        Reflect.deleteProperty(window, "BareShell");
      });
    });

    test("all here, and an album with nothing in it", () => {
      const keepAll = { mobileData: false };
      expect(savedText(keepAll, { here: 3, total: 3 })).toBe("3 of 3 saved");
      expect(savedText(keepAll, { here: 0, total: 0 })).toBeUndefined();
    });

    test("your own and those that arrived in full are saved, a small copy is not", () => {
      function removed(here: boolean) {
        return { holders: { kind: "removed", here } as const };
      }
      expect(countSaved([{ mine: true }, removed(true), removed(false), {}])).toEqual({
        here: 2,
        total: 4,
      });
    });

    test("a person who was removed or still waits to be let in is not offered it", () => {
      for (const over of [{ pending: true }, { notice: { kind: "removed" as const } }]) {
        const folder = { ...status.folder, ...over };
        syncActor.send(statusSeen.create({ status: { ...status, folder } }));
        const host = document.createElement("div");
        render(shownMenu(), host);
        const labels = [...host.querySelectorAll("wa-dropdown-item")].map(itemLabel);
        expect(labels).not.toContain("Download all");
      }
    });
  });
});

describe("album member roles", () => {
  const mixed = {
    ...status,
    members: [
      { key: "k0", name: "Me", admin: true, connected: true, color: 0 },
      { key: "k1", name: "Nils", admin: false, connected: false, identity: "i1", color: 1 },
      { key: "k2", name: "Zed", admin: false, connected: false, identity: "i2", viewer: true },
    ],
  } as unknown as SyncStatus;

  test("each row says what that person can do", () => {
    syncActor.send(statusSeen.create({ status: mixed }));
    const host = document.createElement("div");
    render(albumView("f1"), host);
    const rows = [...host.querySelectorAll("li")];
    const row = (name: string) => rows.find((r) => r.textContent?.includes(name));
    expect(row("Me")?.textContent).toContain("Admin");
    expect(row("Me")?.querySelector('[role="img"]')).toBeNull();
    expect(row("Nils")?.querySelector('[role="img"]')).not.toBeNull();
    const status = (name: string) =>
      row(name)?.querySelector('[data-copy-id^="member.role_"]')?.closest("p")?.textContent?.trim();
    expect(status("Me")).toBe("Admin");
    expect(status("Nils")).toBe(copy("member.role_collaborator"));
    expect(status("Zed")).toBe(copy("member.role_viewer"));
  });

  test("a connected member's dot is filled and a not-connected one is a ring", () => {
    const withKim = {
      ...mixed,
      members: [
        ...(mixed as unknown as { members: object[] }).members,
        { key: "k3", name: "Kim", admin: false, connected: true, identity: "i3", color: 2 },
      ],
    } as unknown as SyncStatus;
    syncActor.send(statusSeen.create({ status: withKim }));
    const host = document.createElement("div");
    render(albumView("f1"), host);
    const dot = (key: string) => host.querySelector(`[data-member-key="${key}"] [role="img"]`);
    expect(dot("k3")?.getAttribute("aria-label")).toBe(copy("people.connected"));
    expect(dot("k3")?.classList.contains("bg-trust-green")).toBe(true);
    expect(dot("k1")?.classList.contains("bg-trust-green")).toBe(false);
    expect(dot("k1")?.classList.contains("border")).toBe(true);
    expect(dot("k2")?.getAttribute("aria-label")).toBe(copy("people.not_connected_yet"));
  });

  test("a phone-off row's dot is hidden from a screen reader, a connected row's is not", () => {
    const withKim = {
      ...mixed,
      members: [
        ...(mixed as unknown as { members: object[] }).members,
        { key: "k3", name: "Kim", admin: false, connected: true, identity: "i3", color: 2 },
      ],
    } as unknown as SyncStatus;
    syncActor.send(statusSeen.create({ status: withKim }));
    const host = document.createElement("div");
    render(albumView("f1"), host);
    const dot = (key: string) => host.querySelector(`[data-member-key="${key}"] [role="img"]`);
    expect(dot("k2")?.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(host.querySelector('[data-member-key="k2"] [data-member-presence]')).not.toBeNull();
    expect(dot("k3")?.closest('[aria-hidden="true"]')).toBeNull();
  });

  test("the role line wraps instead of being cut off", () => {
    syncActor.send(statusSeen.create({ status: mixed }));
    const host = document.createElement("div");
    render(albumView("f1"), host);
    const line = host.querySelector('[data-copy-id="member.role_collaborator"]');
    expect(line?.closest("p")?.classList.contains("truncate")).toBe(false);
  });

  test("a waiting joiner sees the waiting line and no caption", () => {
    syncActor.send(
      statusSeen.create({
        status: {
          ...mixed,
          folder: { ...status.folder, role: "reader", pending: true },
        } as unknown as SyncStatus,
      }),
    );
    const host = document.createElement("div");
    render(albumView("f1"), host);
    const own = [...host.querySelectorAll("li")].find((r) => r.textContent?.includes("Me"));
    expect(
      own
        ?.querySelector('[data-copy-id="member.waiting_for_admin"]')
        ?.closest("p")
        ?.textContent?.trim(),
    ).toBe("Waiting for an answer");
    expect(host.querySelector('[data-copy-id^="album.you_"]')).toBeNull();
    expect(host.textContent).toContain("Waiting for an answer");
  });
});

describe("album ••• menu while the albums load", () => {
  const items = (host: HTMLElement) => [...host.querySelectorAll("wa-dropdown-item")];

  test("is disabled until the albums are listed, then enabled", async () => {
    vi.mocked(gateway.folders).mockResolvedValue([
      null,
      { folders: [], activeFolderId: null },
    ] as never);
    folders.refresh();
    await vi.waitFor(() => expect(folders.state()).toBe("showingAlbums"));
    let resolve: (v: unknown) => void = () => {};
    vi.mocked(gateway.folders).mockReturnValue(new Promise((r) => (resolve = r)) as never);
    syncActor.send(statusSeen.create({ status }));
    const host = document.createElement("div");
    render(shownMenu(), host);
    folders.refresh();
    expect(items(host).length).toBeGreaterThan(0);
    expect(items(host).every((i) => i.hasAttribute("disabled"))).toBe(true);
    resolve([null, { folders: [], activeFolderId: null }]);
    await vi.waitFor(() => expect(folders.state()).toBe("showingAlbums"));
    expect(items(host).some((i) => i.hasAttribute("disabled"))).toBe(false);
  });
});

describe("album ••• menu while a known list reloads", () => {
  const items = (host: HTMLElement) => [...host.querySelectorAll("wa-dropdown-item")];

  test("a reload that lands after the menu opened does not swallow the tap", async () => {
    vi.mocked(gateway.folders).mockResolvedValue([
      null,
      { folders: [status.folder], activeFolderId: status.folder.id },
    ] as never);
    syncActor.send(statusSeen.create({ status }));
    const host = document.createElement("div");
    render(shownMenu(), host);
    folders.refresh();
    await vi.waitFor(() => expect(folders.state()).toBe("showingAlbums"));
    let resolve: (v: unknown) => void = () => {};
    vi.mocked(gateway.folders).mockReturnValue(new Promise((r) => (resolve = r)) as never);
    folders.refresh();
    expect(folders.state()).toBe("loadingAlbums");
    expect(items(host).some((i) => i.hasAttribute("disabled"))).toBe(false);
    host
      .querySelector("wa-dropdown")
      ?.dispatchEvent(new CustomEvent("wa-select", { detail: { item: { value: "archive" } } }));
    expect(folders.state()).toBe("changingAlbum");
    await vi.waitFor(() => expect(gateway.archiveAlbum).toHaveBeenCalledWith("f1"));
    resolve([null, { folders: [], activeFolderId: null }]);
    await vi.waitFor(() => expect(folders.state()).toBe("showingAlbums"));
  });
});

describe("album ••• menu readiness", () => {
  test("stays enabled during a reload when the only known albums are archived", async () => {
    vi.mocked(gateway.folders).mockResolvedValue([
      null,
      { folders: [], activeFolderId: null, archived: [status.folder] },
    ] as never);
    syncActor.send(statusSeen.create({ status }));
    const host = document.createElement("div");
    render(shownMenu(), host);
    folders.refresh();
    await vi.waitFor(() => expect(folders.state()).toBe("showingAlbums"));
    let resolve: (v: unknown) => void = () => {};
    vi.mocked(gateway.folders).mockReturnValue(new Promise((r) => (resolve = r)) as never);
    folders.refresh();
    expect(folders.state()).toBe("loadingAlbums");
    const items = [...host.querySelectorAll("wa-dropdown-item")];
    expect(items.length).toBeGreaterThan(0);
    expect(items.some((i) => i.hasAttribute("disabled"))).toBe(false);
    resolve([null, { folders: [], activeFolderId: null, archived: [status.folder] }]);
    await vi.waitFor(() => expect(folders.state()).toBe("showingAlbums"));
  });

  test("stays disabled while an album change runs, even with a known list", async () => {
    vi.mocked(gateway.folders).mockResolvedValue([
      null,
      { folders: [status.folder], activeFolderId: status.folder.id },
    ] as never);
    syncActor.send(statusSeen.create({ status }));
    const host = document.createElement("div");
    render(shownMenu(), host);
    folders.refresh();
    await vi.waitFor(() => expect(folders.state()).toBe("showingAlbums"));
    let finish: (v: unknown) => void = () => {};
    vi.mocked(gateway.archiveAlbum).mockReturnValueOnce(new Promise((r) => (finish = r)) as never);
    folders.archive("f1", status.folder.name);
    expect(folders.state()).toBe("changingAlbum");
    const items = [...host.querySelectorAll("wa-dropdown-item")];
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((i) => i.hasAttribute("disabled"))).toBe(true);
    finish([null, { ok: true }]);
    await vi.waitFor(() => expect(folders.state()).toBe("showingAlbums"));
  });
});

describe("removed from the album", () => {
  const removed = {
    ...status,
    folder: { ...status.folder, role: "reader", notice: { kind: "removed" } },
  } as unknown as SyncStatus;

  test("People shows the notice, no role chip and no member list", () => {
    syncActor.send(statusSeen.create({ status: removed }));
    const host = document.createElement("div");
    render(albumView("f1"), host);
    expect(host.querySelector("[role=status]")?.textContent?.trim()).toBe(
      "You're no longer in Trip.",
    );
    expect(host.textContent).not.toContain("Can only look");
    expect(host.querySelector('[data-copy-id^="album.you_"]')).toBeNull();
    expect(memberRows(host)).toHaveLength(0);
  });
});

describe("the Remove sheet", () => {
  const ben = { key: "k1", name: "Ben" };
  const people = [
    { key: "k0", name: "Ada", you: true, connected: true },
    { key: "k1", name: "Ben", you: false, connected: true },
    { key: "k2", name: "Cy", you: false, connected: true },
    { key: "k3", name: "Di", you: false, connected: false },
  ];
  const holders = (p: Partial<PhotoHolders>) =>
    ({
      kind: "inAlbum",
      here: true,
      previewHere: false,
      others: [],
      quiet: [],
      unsure: [],
      waiting: [],
      previews: [],
      former: [],
      left: [],
      ...p,
    }) as PhotoHolders;
  const hm = (key: string) => ({ key, name: key, connected: true });
  const photo = (mine: boolean, by: string, h: PhotoHolders) =>
    ({ id: `${by}${Math.random()}`, mine, member: hm(by), holders: h }) as unknown as Photo;
  function lines(...text: string[]): string {
    return text.join("\n");
  }

  test("says what Ben keeps, that his photos leave now, and which phone drops them now", () => {
    const photos = [
      photo(true, "k0", holders({ others: [hm("k1")] })),
      photo(true, "k0", holders({ others: [hm("k1")] })),
      photo(false, "k2", holders({ others: [hm("k1")] })),
      photo(false, "k1", holders({ others: [hm("k2")] })),
    ];
    expect(removeDetail({ person: ben, photos, people })).toBe(
      lines(
        "Ben gets nothing new, but keeps the 4 photos they have.",
        "The 1 photo Ben added leaves this album on your phone now.",
        "Cy's phone deletes it now.",
      ),
    );
  });

  test("a phone that is off drops them the next time it connects, one that is on drops them now", () => {
    const photos = [
      photo(false, "k1", holders({ others: [hm("k2"), hm("k3")] })),
      photo(false, "k1", holders({ others: [hm("k2"), hm("k3")] })),
    ];
    expect(removeDetail({ person: ben, photos, people })).toBe(
      lines(
        "Ben gets nothing new, but keeps the 2 photos they have.",
        "The 2 photos Ben added leave this album on your phone now.",
        "Cy's phone deletes them now. Di's phone deletes them the next time it connects.",
      ),
    );
    const offPeople = people.map((p) => ({ ...p, connected: false }));
    const two = [photo(false, "k1", holders({ others: [hm("k2"), hm("k3")] }))];
    expect(removeDetail({ person: ben, photos: two, people: offPeople })).toBe(
      lines(
        "Ben gets nothing new, but keeps the 1 photo they have.",
        "The 1 photo Ben added leaves this album on your phone now.",
        "Cy's and Di's phones delete it the next time they connect.",
      ),
    );
    const onPeople = people.map((p) => ({ ...p, connected: true }));
    expect(removeDetail({ person: ben, photos: two, people: onPeople }).split("\n")[2]).toBe(
      "Cy's and Di's phones delete it now.",
    );
  });

  test("Ben added nothing: one line, the photos he holds", () => {
    const held = [
      photo(true, "k0", holders({ others: [hm("k1")] })),
      photo(true, "k0", holders({ others: [hm("k1")] })),
    ];
    expect(removeDetail({ person: ben, photos: held, people })).toBe(
      "Ben gets nothing new, but keeps the 2 photos they have.",
    );
  });

  test("Ben holds nothing: one line says no photos", () => {
    const previewOnly = [photo(true, "k0", holders({ previews: [hm("k1")] }))];
    expect(removeDetail({ person: ben, photos: previewOnly, people })).toBe(
      "Ben gets nothing new and keeps none.",
    );
  });

  test("a phone with only the still picture of Ben's video deletes no video", () => {
    const video = {
      ...photo(false, "k1", holders({ others: [hm("k1")], previews: [hm("k2"), hm("k3")] })),
      video: { durationMs: 1000 },
    } as unknown as Photo;
    expect(removeDetail({ person: ben, photos: [video], people })).toBe(
      lines(
        "Ben gets nothing new, but keeps the 1 video they have.",
        "The 1 video Ben added leaves this album on your phone now.",
      ),
    );
  });

  test("an unloaded photo list still says his photos leave", () => {
    expect(removeDetail({ person: ben, photos: undefined, people })).toBe(
      lines(
        "Ben gets nothing new, but keeps what they have.",
        "What Ben added leaves this album on your phone now.",
      ),
    );
  });

  test("an unknown count still says his photos leave, and a person not on the list is not named", () => {
    const photos = [
      photo(true, "k0", holders({ unsure: [hm("k1")] })),
      photo(false, "k1", holders({ others: [hm("zz")] })),
    ];
    expect(removeDetail({ person: ben, photos, people })).toBe(
      lines(
        "Ben gets nothing new, but keeps what they have.",
        "The 1 photo Ben added leaves this album on your phone now.",
      ),
    );
  });

  describe("in an Originals album", () => {
    const original = { v: 1, format: "heic", bytes: 5, hdr: "no" };
    const originalOf = (by: string, h: Partial<PhotoHolders>) =>
      ({ ...photo(by === "k0", by, holders(h)), original }) as unknown as Photo;

    test("a photo Ben cleared off his phone is not one he keeps, and is told as gone for everyone", () => {
      const photos = [originalOf("k1", { others: [hm("k2")], waiting: [hm("k1")] })];
      expect(removeDetail({ person: ben, photos, people })).toBe(
        lines(
          "1 photo Ben added isn't on Ben's phone, and is gone for everyone after this.",
          "Ben gets nothing new and keeps none.",
          "The 1 photo Ben added leaves this album on your phone now.",
          "Cy's phone deletes it now.",
        ),
      );
    });

    test("a photo of Ben's that is still on his phone is one he keeps", () => {
      const photos = [originalOf("k1", { others: [hm("k1"), hm("k2")] })];
      expect(removeDetail({ person: ben, photos, people })).toBe(
        lines(
          "Ben gets nothing new, but keeps the 1 photo they have.",
          "The 1 photo Ben added leaves this album on your phone now.",
          "Cy's phone deletes it now.",
        ),
      );
    });

    test("nothing is said to be gone while Ben's phone has not said what it has", () => {
      const photos = [originalOf("k1", { unsure: [hm("k1")] })];
      expect(removeDetail({ person: ben, photos, people })).toBe(
        lines(
          "Ben gets nothing new, but keeps what they have.",
          "The 1 photo Ben added leaves this album on your phone now.",
        ),
      );
    });

    test("the last copy on Ben's phone is told, also while the list is read again", () => {
      const lastKnown = [
        originalOf("k0", { here: false, others: [hm("k1")], previews: [hm("k2")] }),
      ];
      expect(removeDetail({ person: ben, photos: undefined, lastKnown, people })).toBe(
        lines(
          "1 photo may be only on Ben's phone, and gone for everyone else after this.",
          "Ben gets nothing new, but keeps what they have.",
          "What Ben added leaves this album on your phone now.",
        ),
      );
    });
  });

  test("a name with a line break never adds a line", () => {
    const messy = [
      { key: "k0", name: "Ada", you: true, connected: true },
      { key: "k1", name: " Ben\nX ", you: false, connected: true },
      { key: "k2", name: "Cy\n\nZ", you: false, connected: true },
    ];
    const photos = [photo(false, "k1", holders({ others: [hm("k2")] }))];
    expect(
      removeDetail({ person: { key: "k1", name: " Ben\nX " }, photos, people: messy }).split("\n"),
    ).toEqual([
      "Ben X gets nothing new, but keeps the 1 photo they have.",
      "The 1 photo Ben X added leaves this album on your phone now.",
      "Cy Z's phone deletes it now.",
    ]);
  });
});

describe("album member status", () => {
  const photo = (id: string, folderId: string, kimHas: boolean, here = true) => ({
    id,
    folderId,
    holders: {
      here,
      others: kimHas ? [{ key: "k1", name: "Kim" }] : [],
      unsure: [{ key: "k2", name: "Zed" }],
      waiting: [],
      previews: [],
      former: [],
      left: [],
    },
  });
  const open = async (photos: unknown[]) => {
    vi.mocked(gateway.list).mockResolvedValue([null, { photos }] as never);
    syncActor.send(statusSeen.create({ status }));
    await gallery.load();
    const host = document.createElement("div");
    render(albumView("f1"), host);
    return host;
  };

  test("the Members card shows one line, then the people, then what the lines mean", async () => {
    const host = await open([photo("a", "f1", true)]);
    const section = host.querySelector('[data-motion-key="section:members"]')!;
    const ul = section.querySelector("ul")!;
    expect(ul.nextElementSibling).toBeNull();
    expect(section.textContent).not.toContain("Viewers see every photo");
  });

  test("a friend whose phone is off reads last seen on the row; a connected one has no line", async () => {
    const offStatus = {
      ...status,
      members: status.members.map((m) =>
        m.key === "k2" ? { ...m, lastSeenAt: Date.now() - 2 * 3_600_000 } : m,
      ),
    } as unknown as SyncStatus;
    syncActor.send(statusSeen.create({ status: offStatus }));
    const host = document.createElement("div");
    render(albumView("f1"), host);
    const [, kim, zed] = memberRows(host);
    expect(kim!.querySelector("[data-member-presence]")).toBeNull();
    const line = zed!.querySelector("[data-member-presence]")!.textContent?.trim();
    expect(line).toBe("last seen 2 hr ago");
    expect(zed!.querySelector('[aria-label="' + line + '"]')).not.toBeNull();
  });

  test("a friend lost 10 s ago has no line, and the row turns to last seen when the clock moves past 30 s", async () => {
    const lost = Date.now() - 10_000;
    const blip = {
      ...status,
      members: status.members.map((m) => (m.key === "k2" ? { ...m, lastSeenAt: lost } : m)),
    } as unknown as SyncStatus;
    syncActor.send(statusSeen.create({ status: blip }));
    const host = document.createElement("div");
    render(albumView("f1"), host);
    expect(memberRows(host)[2]!.querySelector("[data-member-presence]")).toBeNull();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(lost + 31_000);
      presenceClockActor.send(membersChanged.create({ someoneNotConnected: true }));
      await vi.waitFor(() =>
        expect(
          memberRows(host)[2]!.querySelector("[data-member-presence]")?.textContent?.trim(),
        ).toBe("last seen just now"),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  test("repro 662: own row line is the role part only, with and without photos", async () => {
    for (const photos of [[photo("a", "f1", true)], []]) {
      const host = await open(photos);
      const own = memberRows(host)[0];
      const line = own.querySelector('[data-copy-id^="member.role_"]')!.closest("p")!;
      expect(line.textContent?.trim()).toBe("Admin");
    }
  });
});

describe("the Leave sheet reads this phone's photos", () => {
  test("a Collaborator is told which person loses the photo now", async () => {
    const asMember = {
      ...status,
      folder: { ...status.folder, role: "member" },
      members: [
        { key: "k1", name: "Ben", admin: false, connected: true, color: 1 },
        { key: "k0", name: "Ada", admin: true, connected: true, color: 0 },
      ],
    } as unknown as SyncStatus;
    vi.mocked(gateway.list).mockResolvedValue([
      null,
      {
        photos: [
          {
            id: "a",
            folderId: "f1",
            mine: true,
            holders: {
              kind: "inAlbum",
              here: true,
              previewHere: false,
              others: [{ key: "k0", name: "Ada", connected: true }],
              quiet: [],
              unsure: [],
              waiting: [],
              previews: [],
              former: [],
              left: [],
            },
          },
        ],
      },
    ] as never);
    await gallery.load();
    await vi.waitFor(() =>
      expect(galleryViewModel(galleryActor.snapshot(), null).state).toBe("showingPhotos"),
    );
    syncActor.send(statusSeen.create({ status: asMember }));
    const host = document.createElement("div");
    render(shownMenu(), host);
    vi.mocked(confirmAction).mockClear();
    host
      .querySelector("wa-dropdown")
      ?.dispatchEvent(new CustomEvent("wa-select", { detail: { item: { value: "leave" } } }));
    await vi.waitFor(() =>
      expect(confirmAction).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Leave “Trip”?",
          detail:
            "It disappears from this phone, along with the 1 photo you added. Your 1 photo will be deleted for everyone. Ada loses it now. To come back you need an invite link from Ada.",
        }),
      ),
    );
  });
});

describe("the Leave sheet counts only this phone's photos in this album", () => {
  const asMember = {
    ...status,
    folder: { ...status.folder, role: "member" },
    members: [
      { key: "k1", name: "Ben", admin: false, connected: true, color: 1 },
      { key: "k0", name: "Ada", admin: true, connected: true, color: 0 },
    ],
  } as unknown as SyncStatus;
  const held = {
    kind: "inAlbum",
    here: true,
    previewHere: false,
    others: [{ key: "k0", name: "Ada", connected: true }],
    quiet: [],
    unsure: [],
    waiting: [],
    previews: [],
    former: [],
    left: [],
  };
  const openSheet = () => {
    syncActor.send(statusSeen.create({ status: asMember }));
    const host = document.createElement("div");
    render(shownMenu(), host);
    vi.mocked(confirmAction).mockClear();
    host
      .querySelector("wa-dropdown")
      ?.dispatchEvent(new CustomEvent("wa-select", { detail: { item: { value: "leave" } } }));
  };

  test("a friend's photo and a photo in another album are not counted", async () => {
    vi.mocked(gateway.list).mockResolvedValue([
      null,
      {
        photos: [
          { id: "a", folderId: "f1", mine: true, holders: held },
          { id: "b", folderId: "f1", mine: false, holders: held },
          { id: "c", folderId: "f2", mine: true, holders: held },
        ],
      },
    ] as never);
    await gallery.load();
    await vi.waitFor(() =>
      expect(galleryViewModel(galleryActor.snapshot(), null).state).toBe("showingPhotos"),
    );
    openSheet();
    await vi.waitFor(() =>
      expect(confirmAction).toHaveBeenCalledWith(
        expect.objectContaining({
          detail:
            "It disappears from this phone, along with the 1 photo you added. Your 1 photo will be deleted for everyone. Ada loses it now. To come back you need an invite link from Ada.",
        }),
      ),
    );
  });

  test("while the photo list reloads, the sheet says only what is always true", async () => {
    let finish: (v: unknown) => void = () => {};
    vi.mocked(gateway.list).mockReturnValueOnce(new Promise((r) => (finish = r)) as never);
    gallery.load();
    await vi.waitFor(() =>
      expect(galleryViewModel(galleryActor.snapshot(), null).state).toBe("loadingPhotos"),
    );
    openSheet();
    await vi.waitFor(() =>
      expect(confirmAction).toHaveBeenCalledWith(
        expect.objectContaining({
          detail:
            "It disappears from this phone, along with the photos and videos you added. To come back you need an invite link from Ada.",
        }),
      ),
    );
    finish([null, { photos: [] }]);
    await vi.waitFor(() =>
      expect(galleryViewModel(galleryActor.snapshot(), null).state).toBe("showingPhotos"),
    );
  });

  test("a friend's original that only phones not seen for 30 days have may be a last copy", async () => {
    const theirs = { folderId: "f1", mine: false, holders: held };
    vi.mocked(gateway.list).mockResolvedValue([
      null,
      {
        photos: [
          { ...theirs, id: "a", mark: "notSeenLately" },
          { ...theirs, id: "b", mark: "onlyHere" },
          { ...theirs, id: "c", mark: "elsewhere" },
        ],
      },
    ] as never);
    await gallery.load();
    await vi.waitFor(() =>
      expect(galleryViewModel(galleryActor.snapshot(), null).state).toBe("showingPhotos"),
    );
    openSheet();
    await vi.waitFor(() => expect(confirmAction).toHaveBeenCalled());
    expect(vi.mocked(confirmAction).mock.calls[0]?.[0].detail).toContain(
      "2 photos from others may be only on this phone, and gone for everyone after you leave.",
    );
    vi.mocked(gateway.list).mockResolvedValue([null, { photos: [] }] as never);
    await gallery.load();
    await vi.waitFor(() =>
      expect(galleryViewModel(galleryActor.snapshot(), null).photos).toEqual([]),
    );
  });
});

describe("the Delete sheet before and after the photo list is here", () => {
  function openSheet() {
    syncActor.send(
      statusSeen.create({ status: { ...status, photos: 3 } as unknown as SyncStatus }),
    );
    const host = document.createElement("div");
    render(shownMenu(), host);
    vi.mocked(confirmAction).mockClear();
    host
      .querySelector("wa-dropdown")
      ?.dispatchEvent(new CustomEvent("wa-select", { detail: { item: { value: "delete" } } }));
  }
  async function expectDetail(part: string) {
    await vi.waitFor(() =>
      expect(confirmAction).toHaveBeenCalledWith(
        expect.objectContaining({ detail: expect.stringContaining(part) }),
      ),
    );
  }
  async function listIs(state: string) {
    await vi.waitFor(() =>
      expect(galleryViewModel(galleryActor.snapshot(), null).state).toBe(state),
    );
  }

  test("a video is never called a photo while the list loads", async () => {
    let finish: (v: unknown) => void = () => {};
    vi.mocked(gateway.list).mockReturnValueOnce(new Promise((r) => (finish = r)) as never);
    gallery.load();
    await listIs("loadingPhotos");
    openSheet();
    await expectDetail("The album and its photos and videos");
    const video = { bytes: 1, durationMs: 1000 };
    const photos = [
      { id: "a", folderId: "f1" },
      { id: "b", folderId: "f1" },
      { id: "c", folderId: "f1", video },
    ];
    finish([null, { photos }]);
    await listIs("showingPhotos");
    openSheet();
    await expectDetail("The album and its 2 photos and 1 video");
  });

  test("a reload of a list already shown keeps its count: 1 photo", async () => {
    vi.mocked(gateway.list).mockResolvedValueOnce([
      null,
      { photos: [{ id: "a", folderId: "f1" }] },
    ] as never);
    await gallery.load();
    await listIs("showingPhotos");
    let finish: (v: unknown) => void = () => {};
    vi.mocked(gateway.list).mockReturnValueOnce(new Promise((r) => (finish = r)) as never);
    gallery.load();
    await listIs("loadingPhotos");
    openSheet();
    await expectDetail("The album and its 1 photo");
    finish([null, { photos: [{ id: "a", folderId: "f1" }] }]);
    await listIs("showingPhotos");
  });

  test("a reload of 2 photos and 1 video keeps both counts apart", async () => {
    const video = { bytes: 1, durationMs: 1000 };
    const shown = [
      { id: "a", folderId: "f1" },
      { id: "b", folderId: "f1" },
      { id: "c", folderId: "f1", video },
    ];
    vi.mocked(gateway.list).mockResolvedValueOnce([null, { photos: shown }] as never);
    await gallery.load();
    await listIs("showingPhotos");
    let finish: (v: unknown) => void = () => {};
    vi.mocked(gateway.list).mockReturnValueOnce(new Promise((r) => (finish = r)) as never);
    gallery.load();
    await listIs("loadingPhotos");
    openSheet();
    await expectDetail("The album and its 2 photos and 1 video");
    finish([null, { photos: shown }]);
    await listIs("showingPhotos");
  });
});

const INVITE = { code: "c1", owner: "o" };

describe("the top of the People page", () => {
  beforeEach(async () => {
    requests.forgetLetIn();
    vi.mocked(gateway.requests).mockResolvedValue([null, { requests: [] }] as never);
    requests.refresh();
    await requestsActor.settled();
  });
  afterEach(() => vi.restoreAllMocks());

  const mountWith = (role: string, notice?: unknown) => {
    syncActor.send(
      statusSeen.create({
        status: {
          ...status,
          folder: { ...status.folder, role, notice, invite: INVITE },
        } as unknown as SyncStatus,
      }),
    );
    const host = document.createElement("div");
    render(albumView("f1"), host);
    return host;
  };

  test("an Admin alone gets Invite people as the page's one coloured button", () => {
    const [me] = status.members;
    const solo = { ...status, members: [me], folder: { ...status.folder, invite: INVITE } };
    syncActor.send(statusSeen.create({ status: solo as unknown as SyncStatus }));
    const host = document.createElement("div");
    render(albumView("f1"), host);
    expect(coloured(host)).toEqual(["Invite people"]);
  });

  test("once someone is in, Invite people is plain", () => {
    const host = mountWith("creator");
    expect(coloured(host)).toEqual([]);
    expect(buttonNamed(host, /^Invite people$/)).toBeDefined();
  });

  test("the way back leads to the album's photos", () => {
    const link = mountWith("member").querySelector("[data-back-link]");
    expect({ href: link?.getAttribute("href"), text: link?.textContent?.trim() }).toEqual({
      href: "/albums/f1",
      text: "← Trip",
    });
  });

  test("an archived album has Restore there, and its way back is the albums", async () => {
    const archived = { folders: [], archived: [status.folder], activeFolderId: "f1" };
    vi.mocked(gateway.folders).mockResolvedValue([null, archived] as never);
    const host = mountWith("creator");
    folders.refresh();
    await vi.waitFor(() => expect(buttonNamed(host, /^Restore$/)).toBeDefined());
    expect(host.querySelector("[data-back-link]")?.getAttribute("href")).toBe("/albums");
    buttonNamed(host, /^Restore$/)?.click();
    expect(gateway.restoreAlbum).toHaveBeenCalledWith("f1");
  });

  test("after Create album the page's heading has focus", async () => {
    focusOnArrival("f1");
    const host = mountWith("creator");
    document.body.append(host);
    await vi.waitFor(() => expect(document.activeElement).toBe(host.querySelector("h1")));
  });
});

describe("what an Originals album holds, on its People page", () => {
  beforeEach(openPeoplePage);
  const LINE = "Photos are originals. Videos are smaller copies.";

  function peoplePage(over: Partial<SyncStatus["folder"]>) {
    const folder = { ...status.folder, ...over };
    syncActor.send(statusSeen.create({ status: { ...status, folder } }));
    const host = document.createElement("div");
    render(albumView("f1"), host);
    expect(host.querySelector("h1")?.textContent?.trim()).toBe(copy("album.people_title"));
    return flat(host);
  }

  test("everybody in it reads the line, and an album of smaller copies has none", () => {
    expect(peoplePage({ kind: "originals" })).toContain(LINE);
    expect(peoplePage({ kind: "originals", role: "reader" })).toContain(LINE);
    expect(peoplePage({})).not.toContain(LINE);
  });

  test("nobody reads it while they wait to be let in", () => {
    expect(peoplePage({ kind: "originals", role: "reader", pending: true })).not.toContain(LINE);
  });

  test.each(["removed", "oldVersion"] as const)("nobody reads it once the album is %s", (kind) => {
    const over = { kind: "originals", role: "reader", notice: { kind } } as const;
    expect(peoplePage(over)).not.toContain(LINE);
  });
});
