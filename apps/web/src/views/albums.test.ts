// @vitest-environment happy-dom
import type { OfferSummary } from "@justus/core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { html, render } from "lit-html";
import { watch } from "@mantaq/lit";
import { listRow } from "#design/components/list-row.ts";
import { folders, foldersActor, foldersViewModel } from "../machines/folders-machine";
import { friends, friendsActor } from "../machines/friends-machine";
import { friendOffer, friendOfferActor } from "../machines/sharing/friend-offer";
import { join, joinActor } from "../machines/sharing/join-request";
import { answerFriendLink } from "../machines/friend-link/friend-links";
import { buildFriendLink } from "../utils/friend-link";
import { buildInviteLink } from "../utils/invite-link";
import { copy } from "../copy/copy";
import { lightboxActor, lightboxEvents } from "../machines/lightbox-machine";
import { requests, requestsActor } from "../machines/requests-machine";
import { sharingView, waitingForYou } from "./sharing";
import { albumVanished, deletedNotices, joinPanel, pendingAsks } from "./albums";
import { archivedSection, archivedSummary, roleAndCount } from "./album-rows";

const focusOnArrival = vi.hoisted(() => vi.fn());
vi.mock("./arrival-focus", () => ({ focusOnArrival, arrivalFocus: () => undefined }));

const mock = vi.hoisted(() => ({
  folders: vi.fn(),
  requests: vi.fn(),
  status: vi.fn(),
  removeMember: vi.fn(),
  cancelAsk: vi.fn(),
  joinOffer: vi.fn(),
  declineOffer: vi.fn(),
  createFolder: vi.fn(),
  archiveAlbum: vi.fn(),
  setCover: vi.fn(),
  restoreAlbum: vi.fn(),
  leaveAlbum: vi.fn(),
  deleteAlbum: vi.fn(),
  setActive: vi.fn(),
  dismissWhoLeft: vi.fn(),
  dismissWhoJoined: vi.fn(),
  ask: vi.fn(),
  linkTurnedOff: vi.fn(),
}));
vi.mock("../gateway", () => ({
  gateway: {
    folders: mock.folders,
    requests: mock.requests,
    status: mock.status,
    removeMember: mock.removeMember,
    ask: mock.ask,
    linkTurnedOff: mock.linkTurnedOff,
    cancelAsk: mock.cancelAsk,
    joinOffer: mock.joinOffer,
    declineOffer: mock.declineOffer,
    createFolder: mock.createFolder,
    archiveAlbum: mock.archiveAlbum,
    setCover: mock.setCover,
    restoreAlbum: mock.restoreAlbum,
    leaveAlbum: mock.leaveAlbum,
    deleteAlbum: mock.deleteAlbum,
    setActive: mock.setActive,
    dismissWhoLeft: mock.dismissWhoLeft,
    dismissWhoJoined: mock.dismissWhoJoined,
    logs: { view: vi.fn(), clear: vi.fn() },
    friends: {
      list: async () => [null, { friends: [] }],
      add: async (identity: string, name: string) => [null, { friend: { identity, name } }],
    },
  },
}));

// A sheet an earlier test left open would swallow the next paste, so every test starts with none.
beforeEach(() => {
  join.reopenRequest({ ...ask("waiting"), askedAt: 0 } as never);
  join.closeWaiting();
});

const album = (id: string, role = "creator") => ({
  id,
  name: `Album ${id}`,
  role,
  members: 1,
  pending: false,
});

const ask = (status: "waiting" | "declined" | "linkOff", closed?: true) => ({
  code: "c1",
  owner: "anna-id",
  ownerName: "Anna",
  albumName: "Summer trip",
  status,
  ...(closed ? { closed } : {}),
});

const offer = {
  code: "o1",
  owner: "nils-id",
  albumName: "Lisbon trip",
  ownerName: "Nils",
};

/** The subtitle of a list row is its text-xs span (see design list-row). */
function subtitleOf(host: HTMLElement) {
  const row = host.querySelector("button[aria-label*='Summer trip']");
  return row?.querySelector("span.text-xs")?.textContent;
}

async function load(
  ids: string[],
  asks: ReturnType<typeof ask>[] = [],
  offers: (typeof offer & Pick<OfferSummary, "others" | "asked">)[] = [],
) {
  mock.folders.mockResolvedValue([
    null,
    { folders: ids.map((id) => album(id)), asks, offers, activeFolderId: ids[0] ?? null },
  ]);
  folders.refresh();
  await vi.waitFor(() =>
    expect(foldersActor.snapshot().context.folders.map((f) => f.id)).toEqual(ids),
  );
  await foldersActor.settled();
  await vi.waitFor(() => expect(foldersActor.snapshot().context.asks).toEqual(asks));
  await vi.waitFor(() => expect(foldersActor.snapshot().context.offers).toEqual(offers));
}

/** An earlier Join may still be waiting for its answer: end it. */
async function endAnyJoin() {
  friendOffer.askAnswered(offer.code, "accepted", "f0");
  await friendOfferActor.settled();
}

const rows = (host: HTMLElement) => [
  ...host.querySelectorAll<HTMLLIElement>("section[aria-labelledby='waiting-for-you'] > ul > li"),
];

/** What Albums says about albums you no longer see in its grid: deleted and archived ones. */
function albumsNews() {
  return watch(foldersActor, (snapshot) => {
    const view = foldersViewModel(snapshot);
    return html`${deletedNotices(view)} ${archivedSection(view.archived, view.settled)}`;
  });
}

describe("albums wiring", () => {
  test("sync-state changes after the first refresh requests", async () => {
    const { sync, syncActor } = await import("../machines/sync-machine");
    const { requests } = await import("../machines/requests-machine");
    const refresh = vi.spyOn(requests, "refresh").mockImplementation(() => {});
    mock.status.mockResolvedValue([null, { name: "Me", members: [] }]);
    // idle -> refreshing is the first change and is only remembered; refreshing -> ok refreshes
    sync.refresh();
    await vi.waitFor(() => expect(syncActor.snapshot().path[0]).toBe("showingAlbum"));
    expect(refresh).toHaveBeenCalledTimes(1);
    sync.refresh();
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(3));
  });

  test("creating an album from Photos leaves the landing to Photos", async () => {
    const { open, currentPage } = await import("../machines/router-machine");
    mock.createFolder.mockResolvedValue([
      null,
      { folder: { id: "m", name: "Trip", role: "creator", members: 1, pending: false } },
    ]);
    await load(["a"]);
    open("/albums");
    folders.create("Trip");
    await vi.waitFor(() => expect(foldersActor.snapshot().context.activeId).toBe("m"));
    await foldersActor.settled();
    expect(currentPage()?.route).toBe("photoAlbums");
  });

  test("opening an archived album's page makes it the active album; its photos page does not", async () => {
    const { open } = await import("../machines/router-machine");
    mock.setActive.mockClear().mockResolvedValue([null, { folder: album("z"), members: [] }]);
    mock.folders.mockResolvedValue([
      null,
      { folders: [album("a")], archived: [album("z")], deleted: [], activeFolderId: "a" },
    ]);
    folders.refresh();
    await foldersActor.settled();
    open("/albums/z");
    await foldersActor.settled();
    expect(mock.setActive).not.toHaveBeenCalled();
    open("/sharing/z");
    await vi.waitFor(() => expect(mock.setActive).toHaveBeenCalledWith("z"));
    expect(mock.setActive).toHaveBeenCalledTimes(1);
    open("/albums");
  });

  test("leaving a People page closes its invite sheet and forgets its error", async () => {
    const { people, peopleActor } = await import("../machines/people-machine");
    const { open } = await import("../machines/router-machine");
    const part = () => peopleActor.snapshot().context.invitePart;
    for (const to of ["/sharing/b", "/albums/a", "/sharing"]) {
      open("/sharing/a");
      mock.removeMember.mockResolvedValueOnce([new Error("no"), null]);
      people.remove("a", "k1");
      await peopleActor.settled();
      expect(peopleActor.snapshot().path[0]).toBe("changeNotSaved");
      people.openInvite();
      people.showInvitePart("qr");
      open(to);
      expect(part()).toBeUndefined();
      expect(peopleActor.snapshot().path[0]).toBe("resting");
    }
  });

  test("a failure that comes on another page is kept until its own People page was open", async () => {
    const { people, peopleActor } = await import("../machines/people-machine");
    const { open } = await import("../machines/router-machine");
    open("/sharing/b");
    mock.removeMember.mockResolvedValueOnce([new Error("no"), null]);
    people.remove("a", "k1");
    await peopleActor.settled();
    open("/sharing/a");
    expect(peopleActor.snapshot().path[0]).toBe("changeNotSaved");
    open("/albums");
    expect(peopleActor.snapshot().path[0]).toBe("resting");
  });

  test("the invite sheet opened on Sharing is still open on the People page", async () => {
    const { people, peopleActor } = await import("../machines/people-machine");
    const { open } = await import("../machines/router-machine");
    open("/sharing");
    people.openInvite();
    open("/sharing/a");
    expect(peopleActor.snapshot().context.invitePart).toBe("link");
    open("/albums");
  });
});

describe("pending asks", () => {
  test("renders nothing with no asks, or only a declined one", async () => {
    const host = document.createElement("div");
    render(pendingAsks(), host);
    await load(["a"]);
    expect(host.querySelector("section")).toBeNull();
    await load(["a"], [ask("declined")]);
    expect(host.querySelector("section")).toBeNull();
  });

  test("a waiting ask shows one row that reopens the waiting sheet", async () => {
    const host = document.createElement("div");
    render(pendingAsks(), host);
    await load(["a"], [ask("waiting")]);
    const section = host.querySelector("section[aria-label='Waiting to join']");
    expect(section?.textContent).toContain("Waiting for Anna to accept");
    expect(section?.querySelectorAll("li")).toHaveLength(1);
    section?.querySelector("button")?.click();
    await vi.waitFor(() => expect(joinActor.snapshot().path[0]).toBe("waitingToJoin"));
  });

  test("a waiting ask's line is in the warning colour; that of one that ended is muted", async () => {
    const host = document.createElement("div");
    render(pendingAsks(), host);
    await load(["a"], [ask("waiting")]);
    function line() {
      return host.querySelector("section span.text-xs");
    }
    expect(line()?.classList.contains("text-warn-fg")).toBe(true);
    await load(["a"], [ask("linkOff")]);
    expect(line()?.classList.contains("text-muted")).toBe(true);
    await load(["a"], [ask("waiting")]);
    await load(["a"], [{ ...ask("waiting"), accepted: "cannotOpen" } as never]);
    expect(line()?.classList.contains("text-muted")).toBe(true);
  });

  test("a turned-off ask is listed as 'Link no longer works', a declined one is not", async () => {
    const host = document.createElement("div");
    render(pendingAsks(), host);
    await load(["a"], [ask("linkOff")]);
    const section = host.querySelector("section[aria-labelledby='couldn-t-join']");
    expect(section?.textContent).toContain("Link no longer works");
    expect(
      section?.querySelector("button[aria-label='Link no longer works: Summer trip']"),
    ).not.toBeNull();
    await load(["a"], [ask("declined")]);
    expect(host.querySelector("section")).toBeNull();
  });

  test("a dead ask the person closed is not listed", async () => {
    const host = document.createElement("div");
    render(pendingAsks(), host);
    await load(["a"], [ask("linkOff", true)]);
    expect(host.querySelector("section")).toBeNull();
  });

  test("tapping a turned-off row opens the link-no-longer-works sheet", async () => {
    const host = document.createElement("div");
    render(pendingAsks(), host);
    await load(["a"], [ask("linkOff")]);
    host.querySelector<HTMLButtonElement>("li button")?.click();
    await vi.waitFor(() => expect(joinActor.snapshot().path[0]).toBe("linkStopped"));
  });

  test("a stored ask from an older version reads as the person who invited you", async () => {
    const host = document.createElement("div");
    render(sharingView(), host);
    await load(["a"], [{ ...ask("waiting"), ownerName: "the Admin" }]);
    expect(host.textContent).toContain("Waiting for the person who invited you to accept");
  });

  test("a request whose Admin has not answered names no album", async () => {
    const host = document.createElement("div");
    render(sharingView(), host);
    await load(["a"], [{ ...ask("waiting"), albumName: "", ownerName: "" }]);
    const row = host.querySelector("button[aria-label*='Album you want to join']");
    expect(row?.getAttribute("aria-label")).toBe(
      "Waiting for the person who invited you to accept: Album you want to join",
    );
    expect(row?.textContent).toContain("Album you want to join");
  });

  test("a waiting ask with only the link's album name shows that name", async () => {
    const host = document.createElement("div");
    render(sharingView(), host);
    await load(
      ["a"],
      [{ ...ask("waiting"), albumName: "", ownerName: "", linkAlbum: "Lisbon trip" } as never],
    );
    const row = host.querySelector("button[aria-label*='Lisbon trip']");
    expect(row?.getAttribute("aria-label")).toBe(
      "Waiting for the person who invited you to accept: Lisbon trip",
    );
    expect(host.textContent).not.toContain("Album you want to join");
  });

  test("a waiting ask with both names shows the Admin's", async () => {
    const host = document.createElement("div");
    render(sharingView(), host);
    await load(["a"], [{ ...ask("waiting"), linkAlbum: "Lisbon trip" } as never]);
    expect(host.querySelector("button[aria-label$=': Summer trip']")).not.toBeNull();
    expect(host.textContent).not.toContain("Lisbon trip");
  });

  test("a waiting ask the phone is too old to send says update, not waiting", async () => {
    const host = document.createElement("div");
    render(sharingView(), host);
    await load(["a"], [{ ...ask("waiting"), whoMustUpdate: "you" } as never]);
    const row = host.querySelector("button[aria-label*='Summer trip']");
    const update = copy("albums.update_justus_to_send");
    expect(row?.getAttribute("aria-label")).toBe(`${update}: Summer trip`);
    expect(subtitleOf(host)).toBe(update);
  });

  test.each([
    ["gettingAlbum", copy("albums.getting_the_album_from", { owner: "Anna" })],
    ["cannotOpen", copy("albums.couldn_t_join")],
  ] as const)("an accepted ask that is %s says so, not waiting", async (accepted, text) => {
    const host = document.createElement("div");
    render(sharingView(), host);
    await load(["a"], [{ ...ask("waiting"), accepted } as never]);
    expect(subtitleOf(host)).toBe(text);
  });

  test("a plain waiting ask keeps the waiting text", async () => {
    const host = document.createElement("div");
    render(sharingView(), host);
    await load(["a"], [ask("waiting")]);
    const row = host.querySelector("button[aria-label*='Summer trip']");
    const waiting = copy("albums.waiting_for_to_accept", { owner: "Anna" });
    expect(row?.getAttribute("aria-label")).toBe(`${waiting}: Summer trip`);
    expect(subtitleOf(host)).toBe(waiting);
  });

  test.each([
    ["declined", "albums.not_accepted"],
    ["linkOff", "albums.link_no_longer_works"],
  ] as const)("a %s ask keeps its own text even when it says update", async (status, key) => {
    const host = document.createElement("div");
    render(sharingView(), host);
    await load(["a"], [{ ...ask(status), whoMustUpdate: "you" } as never]);
    const row = host.querySelector("button[aria-label*='Summer trip']");
    expect(row?.getAttribute("aria-label")).toBe(`${copy(key)}: Summer trip`);
    expect(subtitleOf(host)).toBe(copy(key));
  });

  test("Sharing lists waiting and declined rows", async () => {
    const host = document.createElement("div");
    render(sharingView(), host);
    await load(["a"], [ask("waiting"), { ...ask("declined"), code: "c2" }]);
    expect(host.textContent).toContain("Waiting for Anna to accept");
    expect(host.textContent).toContain("Not accepted");
  });
});

describe("joining on Sharing", () => {
  test("lists every waiting ask above the link box, and no heading without one", async () => {
    const host = document.createElement("div");
    render(sharingView(), host);
    await load(["a"]);
    function asked() {
      return host.querySelector("section[aria-labelledby='asked-to-join']");
    }
    expect(asked()).toBeNull();
    await load(["a"], [ask("waiting"), { ...ask("waiting"), code: "c2" }]);
    expect(asked()?.querySelectorAll("li")).toHaveLength(2);
    expect(asked()?.textContent).toContain("Waiting for Anna to accept");
    const input = host.querySelector("input[aria-label='Invite link']")!;
    expect(asked()?.compareDocumentPosition(input)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  test("a dead ask the person closed is not listed on Sharing", async () => {
    const host = document.createElement("div");
    render(sharingView(), host);
    await load(["a"], [ask("linkOff", true)]);
    expect(host.querySelector("section[aria-labelledby='asked-to-join']")).toBeNull();
  });

  const submit = (host: HTMLElement, text: string) => {
    const input = host.querySelector("input[aria-label='Invite link']") as HTMLInputElement;
    input.value = text;
    input.form?.dispatchEvent(new Event("submit", { cancelable: true }));
    return input;
  };

  const goodLink = buildInviteLink({
    code: "a".repeat(64),
    owner: "b".repeat(64),
    album: "Trip",
    ownerName: "Nils",
  });
  const deferred = <T>() => {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((r) => (resolve = r));
    return { promise, resolve };
  };

  test("Join keeps the box until the request is sent, then clears it", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    render(joinPanel(), host);
    const send = deferred<[unknown, unknown]>();
    mock.linkTurnedOff.mockResolvedValue([undefined, { turnedOff: false }]);
    mock.ask.mockReturnValue(send.promise);
    const input = submit(host, goodLink);
    expect(input.value).toBe(goodLink);
    await vi.waitFor(() => expect(joinActor.snapshot().path[0]).toBe("decidingToAsk"));
    expect(input.value).toBe(goodLink);
    join.askToJoin({ keepAll: false });
    await vi.waitFor(() => expect(joinActor.snapshot().path[0]).toBe("sendingRequest"));
    expect(input.value).toBe(goodLink);
    send.resolve([undefined, {}]);
    await vi.waitFor(() => expect(joinActor.snapshot().path[0]).toBe("waitingToJoin"));
    expect(input.value).toBe("");
    join.closeWaiting();
    host.remove();
  });

  test.each([
    [
      "an album you are in opens",
      () => join.requestAnswered({ code: "c9", answer: "accepted", folderId: "f1" }),
    ],
    [
      "the update screen shows",
      () => join.reopenRequest({ ...ask("waiting"), askedAt: 0, whoMustUpdate: "you" } as never),
    ],
  ])("the box clears when %s", async (_name, go) => {
    const host = document.createElement("div");
    document.body.append(host);
    render(joinPanel(), host);
    const input = host.querySelector<HTMLInputElement>("input")!;
    input.value = goodLink;
    go();
    await vi.waitFor(() => expect(input.value).toBe(""));
    join.closeWaiting();
    host.remove();
  });

  test("the box clears when the link is for an album this phone is already in", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    render(joinPanel(), host);
    mock.folders.mockResolvedValue([
      null,
      {
        folders: [{ ...album("f1"), invite: { code: "a".repeat(64) } }],
        asks: [],
        offers: [],
        activeFolderId: "f1",
      },
    ]);
    folders.refresh();
    await vi.waitFor(() => expect(foldersActor.snapshot().context.folders.length).toBe(1));
    const input = submit(host, goodLink);
    await vi.waitFor(() => expect(input.value).toBe(""));
    expect(joinActor.snapshot().path[0]).toBe("noInviteOpen");
    join.closeWaiting();
    host.remove();
    await load([]);
  });

  test("the button reads Join, then Checking the link… while checking, never Joining…; box locks while checking", async () => {
    const host = document.createElement("div");
    render(joinPanel(), host);
    const check = deferred<[unknown, unknown]>();
    const send = deferred<[unknown, unknown]>();
    mock.linkTurnedOff.mockReturnValue(check.promise);
    mock.ask.mockReturnValue(send.promise);
    const button = () => host.querySelector<HTMLButtonElement>("button[type='submit']")!;
    const paste = () =>
      host.querySelector<HTMLButtonElement>("button[aria-label='Paste from clipboard']")!;
    const input = host.querySelector<HTMLInputElement>("input[aria-label='Invite link']")!;
    expect(button().textContent?.trim()).toBe("Join");
    submit(host, goodLink);
    await vi.waitFor(() => expect(button().textContent).toContain("Checking the link…"));
    expect(button().getAttribute("aria-disabled")).toBe("true");
    expect(button().disabled).toBe(false);
    expect(paste().disabled).toBe(false);
    expect(input.readOnly).toBe(true);
    check.resolve([undefined, { turnedOff: false }]);
    await vi.waitFor(() => expect(joinActor.snapshot().path[0]).toBe("decidingToAsk"));
    expect(button().textContent?.trim()).toBe("Join");
    expect(button().textContent).not.toContain("Joining");
    expect(input.readOnly).toBe(false);
    join.askToJoin({ keepAll: false });
    await vi.waitFor(() => expect(joinActor.snapshot().path[0]).toBe("sendingRequest"));
    expect(button().textContent).not.toContain("Joining");
    send.resolve([undefined, {}]);
    await vi.waitFor(() => expect(joinActor.snapshot().path[0]).toBe("waitingToJoin"));
    expect(input.readOnly).toBe(false);
    join.closeWaiting();
  });

  test("a link its owner turned off says so under the box and keeps the text", async () => {
    const host = document.createElement("div");
    render(joinPanel(), host);
    mock.linkTurnedOff.mockResolvedValue([undefined, { turnedOff: true }]);
    const input = submit(host, goodLink);
    await vi.waitFor(() => expect(host.querySelector("[role=alert]")).not.toBeNull());
    expect(host.querySelector("[role=alert]")!.textContent).toBe(
      "The person who invited you turned off this link. Ask the person who invited you for a new link if you still want to join.",
    );
    expect(input.value).toBe(goodLink);
    expect(document.querySelector("dialog")).toBeNull();
  });

  test("on the join tab Paste stands out until an invite is in the box", () => {
    const host = document.createElement("div");
    render(joinPanel(), host);
    const paste = host.querySelector<HTMLButtonElement>(
      "button[aria-label='Paste from clipboard']",
    )!;
    const next = host.querySelector("[data-join-continue]")!;
    expect(paste.className).toContain("ui-btn-primary");
    expect(next.className).toContain("ui-btn-ghost");
    const input = host.querySelector<HTMLInputElement>("input")!;
    input.value = buildInviteLink({
      code: "a".repeat(64),
      owner: "b".repeat(64),
      album: "Trip",
      ownerName: "Nils",
    });
    input.dispatchEvent(new Event("input"));
    expect(next.className).toContain("ui-btn-primary");
    expect(next.className).not.toContain("ui-btn-ghost");
    expect(paste.className).toContain("ui-btn-ghost");
    expect(paste.className).not.toContain("ui-btn-primary");
    input.value = "";
    input.dispatchEvent(new Event("input"));
    expect(paste.className).toContain("ui-btn-primary");
    expect(next.className).toContain("ui-btn-ghost");
  });

  test("Join with a garbled link keeps the text; typing removes the line", async () => {
    const host = document.createElement("div");
    render(joinPanel(), host);
    const input = submit(host, "not a link");
    expect(input.value).toBe("not a link");
    expect(joinActor.snapshot().path[0]).toBe("showingLinkProblem");
    await vi.waitFor(() => expect(host.querySelector("[role=alert]")).not.toBeNull());
    expect(host.querySelector("[role=alert]")!.className).toContain("text-xs");
    input.value = "not a link2";
    input.dispatchEvent(new Event("input"));
    await vi.waitFor(() => expect(host.querySelector("[role=alert]")).toBeNull());
  });

  test("a refused link offers Paste, not Join, until the text changes", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    render(joinPanel(), host);
    function shown() {
      return ["[data-paste]", "[data-join-continue]"].filter(
        (button) => host.querySelector(`${button}:not(.hidden)`) !== null,
      );
    }
    mock.linkTurnedOff.mockResolvedValue([undefined, { turnedOff: true }]);
    const input = host.querySelector<HTMLInputElement>("input")!;
    input.value = goodLink;
    input.dispatchEvent(new Event("input"));
    expect(shown()).toEqual(["[data-join-continue]"]);
    expect(host.querySelector("[data-paste-step]:not(.hidden)")).toBeNull();
    submit(host, goodLink);
    await vi.waitFor(() => expect(host.querySelector("[role=alert]")).not.toBeNull());
    expect(shown()).toEqual(["[data-paste]"]);
    expect(host.querySelector("[data-paste]")!.className).toContain("ui-btn-primary");
    input.value = `${goodLink}&x=1`;
    input.dispatchEvent(new Event("input"));
    expect(shown()).toEqual(["[data-join-continue]"]);
    host.remove();
  });

  test("pasted text that is no invite link says so at once; typed text does not", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    render(joinPanel(), host);
    const input = host.querySelector<HTMLInputElement>("input")!;
    input.value = "see you at eight";
    input.dispatchEvent(new InputEvent("input", { inputType: "insertText" }));
    expect(joinActor.snapshot().path[0]).not.toBe("showingLinkProblem");
    expect(host.querySelector("[data-join-continue]:not(.hidden)")).toBeNull();
    input.dispatchEvent(new InputEvent("input", { inputType: "insertFromPaste" }));
    await vi.waitFor(() =>
      expect(host.querySelector("[role=alert]")?.textContent).toBe(
        copy("join_request.that_invite_doesn_t_look"),
      ),
    );
    expect(host.querySelector("[data-paste]:not(.hidden)")).not.toBeNull();
    join.linkEdited();
    host.remove();
  });

  test("a friend link pasted below an invite link is followed, and the invite link stays in the box", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    render(joinPanel(), host);
    const friendLink = { secret: "c".repeat(64), owner: "d".repeat(64), name: "Nils" };
    const text = `${goodLink}\n${buildFriendLink(friendLink)}`;
    const readText = () => Promise.resolve(text);
    vi.stubGlobal("navigator", { clipboard: { readText } });
    const follow = vi.spyOn(answerFriendLink, "follow").mockReturnValue(undefined);
    host.querySelector<HTMLButtonElement>("[data-paste]")!.click();
    await vi.waitFor(() => expect(follow).toHaveBeenCalledWith(friendLink));
    expect(host.querySelector<HTMLInputElement>("[data-join-input]")!.value).toBe(goodLink);
    expect(host.querySelector("[data-join-continue]:not(.hidden)")).not.toBeNull();
    follow.mockRestore();
    vi.unstubAllGlobals();
    host.remove();
  });

  test("a pasted link that a mail broke over two lines is whole again", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    render(joinPanel(), host);
    const readText = () => Promise.resolve(`${goodLink.slice(0, 76)}\n${goodLink.slice(76)}`);
    vi.stubGlobal("navigator", { clipboard: { readText } });
    host.querySelector<HTMLButtonElement>("[data-paste]")!.click();
    const box = host.querySelector<HTMLInputElement>("[data-join-input]")!;
    await vi.waitFor(() => expect(box.value).toBe(goodLink));
    // It goes on to the question by itself.
    await vi.waitFor(() => expect(box.dataset.asked).toBe(goodLink));
    vi.unstubAllGlobals();
    host.remove();
  });

  test("a refused link opened from a chat leaves other text in the box alone", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    render(joinPanel(), host);
    const input = host.querySelector<HTMLInputElement>("input")!;
    input.value = goodLink;
    input.dispatchEvent(new Event("input"));
    join.openLink("not a link");
    await vi.waitFor(() => expect(joinActor.snapshot().path[0]).toBe("showingLinkProblem"));
    expect(host.querySelector("[data-join-continue]:not(.hidden)")).not.toBeNull();
    join.linkEdited();
    host.remove();
  });

  test("a request that could not be sent goes back to the question with the box kept, so it can be tried again", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    render(joinPanel(), host);
    mock.linkTurnedOff.mockResolvedValue([undefined, { turnedOff: false }]);
    const fail = deferred<[unknown, unknown]>();
    mock.ask.mockClear();
    mock.ask.mockReturnValueOnce(fail.promise);
    mock.ask.mockResolvedValueOnce([undefined, {}]);
    const input = submit(host, goodLink);
    await vi.waitFor(() => expect(joinActor.snapshot().path[0]).toBe("decidingToAsk"));
    join.askToJoin({ keepAll: false });
    await vi.waitFor(() => expect(joinActor.snapshot().path[0]).toBe("sendingRequest"));
    fail.resolve([new Error("no"), undefined]);
    await vi.waitFor(() => expect(joinActor.snapshot().path[0]).toBe("decidingToAsk"));
    expect(input.value).toBe(goodLink);
    join.askToJoin({ keepAll: false });
    await vi.waitFor(() => expect(joinActor.snapshot().path[0]).toBe("waitingToJoin"));
    expect(mock.ask).toHaveBeenCalledTimes(2);
    expect(input.value).toBe("");
    join.closeWaiting();
    host.remove();
  });

  test("the button stays primary after a problem re-render with a good link in the box", async () => {
    const host = document.createElement("div");
    render(joinPanel(), host);
    const input = host.querySelector<HTMLInputElement>("input")!;
    submit(host, "not a link");
    await vi.waitFor(() => expect(host.querySelector("[role=alert]")).not.toBeNull());
    input.value = goodLink;
    input.dispatchEvent(new Event("input"));
    await vi.waitFor(() => expect(host.querySelector("[role=alert]")).toBeNull());
    expect(host.querySelector("[data-join-continue]")!.className).toContain("ui-btn-primary");
  });
});

describe("Photos page wiring", () => {
  test("shows the waiting row at all scope and hides it inside an album", async () => {
    const { galleryView } = await import("./gallery");
    const all = document.createElement("div");
    render(galleryView({ kind: "all" } as any), all);
    const inAlbum = document.createElement("div");
    render(galleryView({ kind: "album", id: "zzz" } as any), inAlbum);
    await load(["a"], [ask("waiting")]);
    await vi.waitFor(() =>
      expect(all.querySelector("section[aria-label='Waiting to join']")).not.toBeNull(),
    );
    expect(inAlbum.querySelector("section[aria-label='Waiting to join']")).toBeNull();
  });
});

describe("join card", () => {
  const goodLink = buildInviteLink({
    code: "a".repeat(64),
    owner: "b".repeat(64),
    album: "Trip",
    ownerName: "Nils",
  });
  test("has the invite input, a Paste button and an Join button", async () => {
    const host = document.createElement("div");
    render(joinPanel(), host);
    await vi.waitFor(() =>
      expect(host.querySelector("input[aria-label='Invite link']")).not.toBeNull(),
    );
    expect(host.querySelector("button[aria-label='Paste from clipboard']")?.textContent).toContain(
      "Paste",
    );
    expect(host.querySelector("button[type='submit']")?.textContent?.trim()).toBe("Join");
    expect([...host.querySelectorAll("button")].map((b) => b.textContent?.trim())).not.toContain(
      "Continue",
    );
    expect(host.querySelectorAll("section")).toHaveLength(1);
  });

  test("Paste with a link copied fills the box and shows no line", async () => {
    const readText = vi.fn().mockResolvedValue(" https://x.test/join?i=abc \n");
    vi.stubGlobal("navigator", { clipboard: { readText } });
    const host = document.createElement("div");
    render(joinPanel(), host);
    const input = host.querySelector<HTMLInputElement>("input[aria-label='Invite link']")!;
    host.querySelector<HTMLButtonElement>("button[aria-label='Paste from clipboard']")!.click();
    await vi.waitFor(() => expect(input.value).toBe("https://x.test/join?i=abc"));
    expect(host.querySelectorAll("[data-copy-steps] li")).toHaveLength(0);
    vi.unstubAllGlobals();
  });

  test("Paste with nothing copied shows the three copy steps as help, not an error; typing clears them", async () => {
    const readText = vi.fn().mockResolvedValue("  ");
    vi.stubGlobal("navigator", { clipboard: { readText } });
    const host = document.createElement("div");
    render(joinPanel(), host);
    const input = host.querySelector<HTMLInputElement>("input[aria-label='Invite link']")!;
    input.value = "typed";
    host.querySelector<HTMLButtonElement>("button[aria-label='Paste from clipboard']")!.click();
    await vi.waitFor(() =>
      expect(host.querySelector("[data-copy-steps] p")?.textContent).toBe(
        copy("albums.copy_the_link_first"),
      ),
    );
    expect(
      [...host.querySelectorAll("[data-copy-steps] li")].map((li) => li.textContent?.trim()),
    ).toEqual([
      copy("albums.in_your_chat_find_your"),
      copy("albums.press_and_hold_the_message"),
      copy("albums.come_back_here_and_tap"),
    ]);
    expect(host.querySelector("[role=status][data-copy-steps] li")).not.toBeNull();
    expect(host.querySelector("[role=alert]")).toBeNull();
    expect(host.querySelector(".text-danger-fg")).toBeNull();
    expect(input.value).toBe("typed");
    input.value = "h";
    input.dispatchEvent(new Event("input"));
    await vi.waitFor(() => expect(host.querySelectorAll("[data-copy-steps] li")).toHaveLength(0));
    vi.unstubAllGlobals();
  });

  test("Paste with an invite link copied starts the check, with no second tap", async () => {
    const { sync, syncActor } = await import("../machines/sync-machine");
    vi.stubGlobal("navigator", { clipboard: { readText: () => Promise.resolve(goodLink) } });
    mock.linkTurnedOff.mockClear();
    mock.linkTurnedOff.mockResolvedValue([undefined, { turnedOff: false }]);
    const host = document.createElement("div");
    render(joinPanel(), host);
    mock.status.mockResolvedValue([null, { name: "Me", members: [] }]);
    sync.refresh();
    await vi.waitFor(() => expect(syncActor.snapshot().path[0]).toBe("showingAlbum"));
    await syncActor.settled();
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLButtonElement>("button[type='submit']")?.disabled).toBe(false),
    );
    host.querySelector<HTMLButtonElement>("button[aria-label='Paste from clipboard']")!.click();
    await vi.waitFor(() => expect(joinActor.snapshot().path[0]).toBe("decidingToAsk"));
    expect(mock.linkTurnedOff).toHaveBeenCalledTimes(1);
    expect(host.querySelector<HTMLInputElement>("input[aria-label='Invite link']")!.value).toBe(
      goodLink,
    );
    join.notNow();
    vi.unstubAllGlobals();
  });

  test("Paste with other text copied shows today's line and starts no check", async () => {
    vi.stubGlobal("navigator", {
      clipboard: { readText: () => Promise.resolve("hello there") },
    });
    mock.linkTurnedOff.mockClear();
    const host = document.createElement("div");
    render(joinPanel(), host);
    host.querySelector<HTMLButtonElement>("button[aria-label='Paste from clipboard']")!.click();
    await vi.waitFor(() => expect(host.querySelector("[role=alert]")).not.toBeNull());
    expect(joinActor.snapshot().path[0]).toBe("showingLinkProblem");
    expect(mock.linkTurnedOff).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  test("Paste only fills the box while Join is disabled", async () => {
    vi.stubGlobal("navigator", { clipboard: { readText: () => Promise.resolve(goodLink) } });
    mock.linkTurnedOff.mockClear();
    const host = document.createElement("div");
    render(joinPanel(), host);
    const input = host.querySelector<HTMLInputElement>("input[aria-label='Invite link']")!;
    host.querySelector<HTMLButtonElement>("[data-join-continue]")!.disabled = true;
    host.querySelector<HTMLButtonElement>("button[aria-label='Paste from clipboard']")!.click();
    await vi.waitFor(() => expect(input.value).toBe(goodLink));
    expect(joinActor.snapshot().path[0]).not.toBe("checkingPastedLink");
    expect(mock.linkTurnedOff).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  test("Join is enabled once sync has settled", async () => {
    const { sync, syncActor } = await import("../machines/sync-machine");
    const host = document.createElement("div");
    render(joinPanel(), host);
    mock.status.mockResolvedValue([null, { name: "Me", members: [] }]);
    sync.refresh();
    await vi.waitFor(() => expect(syncActor.snapshot().path[0]).toBe("showingAlbum"));
    await syncActor.settled();
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLButtonElement>("button[type='submit']")?.disabled).toBe(false),
    );
  });

  test("the start screen pairs the waiting row with the join card", async () => {
    const host = document.createElement("div");
    render(html`${pendingAsks()}${joinPanel()}`, host);
    await load(["a"], [ask("waiting")]);
    expect(host.querySelector("section[aria-label='Waiting to join']")).not.toBeNull();
    expect(host.querySelector("input[aria-label='Invite link']")).not.toBeNull();
  });
});

describe("friend invites", () => {
  test("an invite row shows who invited you and a Join button; your albums are not listed", async () => {
    const host = document.createElement("div");
    render(sharingView(), host);
    await load(["a"], [], [offer]);
    const [first, second] = rows(host);
    expect(first?.textContent).toContain("Lisbon trip");
    expect(first?.textContent).toContain("Nils invited you");
    expect(first?.querySelector("button")?.textContent?.trim()).toBe("Join");
    expect(second).toBeUndefined();
    expect(host.textContent).not.toContain("Album a");
  });

  test("an invite names who is already in, before Join, and keeps the line while Joining", async () => {
    mock.joinOffer.mockReturnValue(new Promise(() => {}));
    const host = document.createElement("div");
    render(sharingView(), host);
    const people = [{ name: "Cara" }, { name: "Nils" }];
    await load([], [], [{ ...offer, others: { count: 2, people } }]);
    const line = () => host.querySelector("[data-invite-people]")!;
    expect(line().textContent?.trim()).toBe("With Cara and Nils");
    expect(line().querySelector('[data-copy-id="albums.invite_with_two"]')).toBeTruthy();
    expect(line().className).not.toContain("truncate");
    const button = host.querySelector<HTMLButtonElement>("li button")!;
    expect(line().compareDocumentPosition(button)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    button.click();
    await vi.waitFor(() => expect(host.textContent).toContain("Joining “Lisbon trip”…"));
    expect(line().textContent?.trim()).toBe("With Cara and Nils");
  });

  test("an invite's names put your saved friends first, under your names for them", async () => {
    await friendsActor.settled();
    friends.open({ identity: "nils-b-id", ownName: "Nils" });
    friends.add();
    friends.type("Nils B");
    friends.save();
    await vi.waitFor(() =>
      expect(friendsActor.snapshot().context.friends).toEqual({ "nils-b-id": "Nils B" }),
    );
    const host = document.createElement("div");
    render(sharingView(), host);
    const people = [{ name: "Cara" }, { name: "Nils", identity: "nils-b-id" }];
    await load([], [], [{ ...offer, others: { count: 2, people } }]);
    expect(host.querySelector("[data-invite-people]")?.textContent?.trim()).toBe(
      "With Nils B and Cara",
    );
  });

  test("an invite without names has no third line", async () => {
    const host = document.createElement("div");
    render(sharingView(), host);
    await load([], [], [offer]);
    expect(rows(host)).toHaveLength(1);
    expect(host.querySelector("[data-invite-people]")).toBeNull();
  });

  test("an invite row has Join, then a grey Decline that names the saved friend and the album", async () => {
    await endAnyJoin();
    await friendsActor.settled();
    friends.open({ identity: "nils-id", ownName: "Nils" });
    friends.add();
    friends.type("Nils H");
    friends.save();
    await vi.waitFor(() =>
      expect(friendsActor.snapshot().context.friends["nils-id"]).toBe("Nils H"),
    );
    const host = document.createElement("div");
    render(sharingView(), host);
    await load([], [], [offer]);
    const buttons = [...host.querySelectorAll("li button")];
    expect(buttons.map((button) => button.textContent?.trim())).toEqual(["Join", "Decline"]);
    expect(buttons[1]?.getAttribute("aria-label")).toBe("Decline Nils H's invite to Lisbon trip");
    expect(buttons[1]?.className).toBe("ui-btn-ghost");
    expect(buttons[1]?.hasAttribute("disabled")).toBe(false);
    friends.remove("nils-id");
  });

  test("Decline tells the backend at once and leaves focus on the page title", async () => {
    await endAnyJoin();
    mock.declineOffer.mockResolvedValue([null, { ok: true }]);
    const host = document.createElement("div");
    document.body.append(host);
    render(sharingView(), host);
    await load([], [], [offer]);
    host.querySelectorAll<HTMLButtonElement>("li button")[1]?.click();
    expect(mock.declineOffer).toHaveBeenCalledWith("o1", "nils-id");
    expect(document.activeElement).toBe(host.querySelector("[data-sharing-title]"));
    expect(document.activeElement?.getAttribute("tabindex")).toBe("-1");
    host.remove();
  });

  test("Join asks the backend and the row shows Joining", async () => {
    mock.joinOffer.mockReturnValue(new Promise(() => {}));
    const host = document.createElement("div");
    render(sharingView(), host);
    await load([], [], [offer]);
    host.querySelector<HTMLButtonElement>("li button")?.click();
    await vi.waitFor(() => expect(friendOfferActor.snapshot().path[0]).toBe("joiningFriendsAlbum"));
    expect(mock.joinOffer).toHaveBeenCalledWith("o1", "nils-id");
    await vi.waitFor(() => expect(host.textContent).toContain("Joining “Lisbon trip”…"));
    const buttons = [...host.querySelectorAll("li button")];
    expect(buttons.map((button) => button.hasAttribute("disabled"))).toEqual([true, true]);
  });

  test("a Join that waits says for whom, and can be taken back", async () => {
    await endAnyJoin();
    mock.cancelAsk.mockResolvedValue([null, { ok: true }]);
    const host = document.createElement("div");
    render(sharingView(), host);
    await load([], [], [{ ...offer, asked: true }]);
    expect(rows(host), "nothing waits for you").toEqual([]);
    const card = host.querySelector("section[aria-labelledby='asked-to-join'] li");
    expect(card?.textContent).toContain("Waiting for Nils");
    const buttons = [...(card?.querySelectorAll("button") ?? [])];
    expect(buttons.map((button) => button.textContent?.trim())).toEqual(["Cancel request"]);
    buttons[0]?.click();
    expect(mock.cancelAsk).toHaveBeenCalledWith("o1");
    await load([], [], [offer]);
    expect(rows(host)[0]?.textContent).toContain("invited you");
  });

  test("an accepted answer opens the album", async () => {
    mock.joinOffer.mockReturnValue(new Promise(() => {}));
    const host = document.createElement("div");
    render(sharingView(), host);
    await load([], [], [offer]);
    host.querySelector<HTMLButtonElement>("li button")?.click();
    await vi.waitFor(() => expect(friendOfferActor.snapshot().path[0]).toBe("joiningFriendsAlbum"));
    friendOffer.askAnswered("o1", "accepted", "f9");
    await vi.waitFor(() => expect(location.pathname + location.hash).toContain("/albums/f9"));
  });

  test("a failed join says why in a toast", async () => {
    mock.joinOffer.mockRejectedValue(new Error("boom"));
    const host = document.createElement("div");
    render(sharingView(), host);
    await load([], [], [offer]);
    host.querySelector<HTMLButtonElement>("li button")?.click();
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain(
        "Couldn't join “Lisbon trip”. Nils needs Justus open too.",
      ),
    );
  });
});

describe("leaving an album", () => {
  const leave = async (removed: boolean) => {
    const host = document.createElement("div");
    render(albumsNews(), host);
    mock.folders.mockResolvedValue([null, { folders: [album("a")], activeFolderId: "a" }]);
    mock.leaveAlbum.mockResolvedValue([null, { ok: true }]);
    folders.refresh();
    await vi.waitFor(() => expect(foldersActor.snapshot().path[0]).toBe("showingAlbums"));
    void folders.leave({ folderId: "a", name: "Summer", ...(removed ? { removed } : {}) });
    await vi.waitFor(() =>
      expect(foldersActor.snapshot().context.pendingChange?.kind).toBe("leave"),
    );
    await vi.waitFor(() => expect(foldersActor.snapshot().path[0]).toBe("showingAlbums"));
    return host;
  };

  test("Your albums says he left in a toast", async () => {
    const host = await leave(false);
    await vi.waitFor(() => expect(document.body.textContent).toContain("You left “Summer”."));
    expect(document.body.textContent).not.toContain("from this phone");
    expect(host.querySelector("[role=status]")).toBeNull();
  });

  test("a leave that would lose photos stays on the album without a toast, and says how many", async () => {
    mock.folders.mockResolvedValue([null, { folders: [album("a")], activeFolderId: "a" }]);
    folders.refresh();
    await vi.waitFor(() => expect(foldersActor.snapshot().path[0]).toBe("showingAlbums"));
    mock.leaveAlbum.mockResolvedValue([null, { ok: false, lastCopies: 2 }]);
    const change = { folderId: "a", name: "Lofoten", lastCopies: 0 };
    expect(await folders.leave(change)).toEqual({ lastCopies: 2 });
    expect(document.body.textContent).not.toContain("Lofoten");
    mock.leaveAlbum.mockResolvedValue([null, { ok: true }]);
    expect(await folders.leave({ ...change, lastCopies: 2 })).toBeUndefined();
    await vi.waitFor(() => expect(document.body.textContent).toContain("You left “Lofoten”."));
  });

  test("a removed person gets the deleted toast", async () => {
    const host = await leave(true);
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain("Deleted “Summer” from this phone"),
    );
    expect(host.querySelector("[role=status]")).toBeNull();
  });
});

test("a new phone that can't leave an album yet says why", async () => {
  const code = "justus.photos/new-phone-cannot-delete-yet";
  const refusal = Object.assign(new Error("too soon"), { code });
  mock.folders.mockResolvedValue([null, { folders: [album("a")], activeFolderId: "a" }]);
  mock.leaveAlbum.mockResolvedValue([refusal, null]);
  folders.refresh();
  await vi.waitFor(() => expect(foldersActor.snapshot().path[0]).toBe("showingAlbums"));
  void folders.leave({ folderId: "a", name: "Summer" });
  await vi.waitFor(() => {
    expect(document.body.textContent).toContain("You can't leave “Summer” in the first 30 days");
  });
  expect(foldersActor.snapshot().context.folders.map(({ id }) => id)).toEqual(["a"]);
});

describe("a reload after an album change", () => {
  test.each([
    ["Archived “Reload”", () => folders.archive("a", "Reload")],
    ["Restored “Reload”", () => folders.restore("a", "Reload")],
    ["Deleted “Reload”", () => folders.delete("a", "Reload")],
    ["You left “Reload”.", () => void folders.leave({ folderId: "a", name: "Reload" })],
    [
      "Set as Cover photo",
      () => folders.setCover({ folderId: "a", name: "Reload", cover: "ben:p1" }),
    ],
    ["No longer the Cover photo", () => folders.setCover({ folderId: "a", name: "Reload" })],
  ])("%s shows once, and the next reload says nothing", async (words, change) => {
    mock.folders.mockResolvedValue([null, { folders: [album("a")], activeFolderId: "a" }]);
    const { archiveAlbum, restoreAlbum, deleteAlbum, leaveAlbum, setCover } = mock;
    for (const call of [archiveAlbum, restoreAlbum, deleteAlbum, leaveAlbum, setCover]) {
      call.mockResolvedValue([null, { ok: true }]);
    }
    folders.refresh();
    await foldersActor.settled();
    function timesSaid() {
      return document.body.textContent?.split(words).length;
    }
    expect(timesSaid()).toBe(1);
    change();
    await foldersActor.settled();
    expect(timesSaid()).toBe(2);
    folders.refresh();
    await foldersActor.settled();
    expect(folders.state()).toBe("showingAlbums");
    expect(timesSaid()).toBe(2);
  });
});

test("a Cover photo that was not saved says so, and not that it is set", async () => {
  function timesSaidSet() {
    return document.body.textContent?.split("Set as Cover photo").length;
  }
  const before = timesSaidSet();
  mock.folders.mockResolvedValue([null, { folders: [album("a")], activeFolderId: "a" }]);
  mock.setCover.mockResolvedValue([new Error("disk full"), null]);
  folders.refresh();
  await foldersActor.settled();
  folders.setCover({ folderId: "a", name: "Summer", cover: "ben:p1" });
  await foldersActor.settled();
  expect(document.body.textContent).toContain(
    "Couldn't change the Cover photo of “Summer”. Try again.",
  );
  expect(timesSaidSet()).toBe(before);
});

describe("a failed dismiss of the who-left line", () => {
  test("says it couldn't dismiss the notice, by album name", async () => {
    const host = document.createElement("div");
    render(albumsNews(), host);
    mock.folders.mockResolvedValue([null, { folders: [album("a")], activeFolderId: "a" }]);
    mock.dismissWhoLeft.mockResolvedValue([new Error("NOT_CREATOR"), null]);
    folders.refresh();
    await vi.waitFor(() => expect(foldersActor.snapshot().path[0]).toBe("showingAlbums"));
    folders.dismissWhoLeft("a", "Summer");
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain("Couldn't dismiss the notice for “Summer”."),
    );
  });
});

describe("a failed dismiss of the who-joined line", () => {
  test("says it couldn't dismiss the notice, by album name", async () => {
    const host = document.createElement("div");
    render(albumsNews(), host);
    mock.folders.mockResolvedValue([null, { folders: [album("a")], activeFolderId: "a" }]);
    mock.dismissWhoJoined.mockResolvedValue([new Error("NOT_MEMBER"), null]);
    folders.refresh();
    await vi.waitFor(() => expect(foldersActor.snapshot().path[0]).toBe("showingAlbums"));
    folders.dismissWhoJoined("a", "Autumn");
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain("Couldn't dismiss the notice for “Autumn”."),
    );
  });
});

describe("archived and deleted sections", () => {
  test("an archived album's row opens its sharing page and offers Restore for that album", async () => {
    const host = document.createElement("div");
    render(albumsNews(), host);
    mock.folders.mockResolvedValue([
      undefined,
      { folders: [album("a")], archived: [album("z")], deleted: [], activeFolderId: "a" },
    ]);
    folders.refresh();
    await foldersActor.settled();
    await vi.waitFor(() => expect(host.querySelector('a[href="/sharing/z"]')).toBeTruthy());
    const row = host.querySelector<HTMLAnchorElement>('a[href="/sharing/z"]')?.parentElement;
    expect(row?.querySelector("button")?.getAttribute("aria-label")).toBe("Restore Album z");
  });

  test("Archived shows with its count and Restore, and a notice has Dismiss", async () => {
    const host = document.createElement("div");
    render(albumsNews(), host);
    mock.folders.mockResolvedValue([
      null,
      {
        folders: [album("a")],
        archived: [album("z")],
        deleted: [
          { id: "d1", name: "Old", adminName: "Nils" },
          { id: "d2", name: "Newer", adminName: "Nils" },
        ],
        activeFolderId: "a",
      },
    ]);
    folders.refresh();
    await vi.waitFor(() => expect(host.querySelector("details")).not.toBeNull());
    expect(host.querySelector("summary")?.textContent?.trim()).toBe("Archived (1)");
    expect(host.querySelector("[aria-label='Restore Album z']")).not.toBeNull();
    const notices = [...host.querySelectorAll("[role=status]")].map((n) => n.textContent?.trim());
    expect(notices).toEqual([
      "Nils deleted “Newer”. Its photos and videos were removed from this phone.",
      "Nils deleted “Old”. Its photos and videos were removed from this phone.",
    ]);
    expect(host.querySelector("[aria-label='Dismiss notice about Old']")).not.toBeNull();
  });

  test("a deleted album a phone still has shows its line, which leaves once the phone dropped it", async () => {
    const host = document.createElement("div");
    render(albumsNews(), host);
    const reply = (stillToDrop?: string[]) => [
      null,
      {
        folders: [album("a")],
        archived: [],
        deleted: stillToDrop ? [{ id: "d1", name: "Summer", adminName: "Ada", stillToDrop }] : [],
        activeFolderId: "a",
      },
    ];
    const notices = () =>
      [...host.querySelectorAll("[role=status]")].map((n) => n.textContent?.trim());
    mock.folders.mockResolvedValue(reply(["Ben"]));
    folders.refresh();
    await vi.waitFor(() =>
      expect(notices()).toEqual([
        "Ben's phone still has the deleted album “Summer”. It deletes it when it connects.",
      ]),
    );
    expect(host.querySelector("[aria-label='Dismiss notice about Summer']")).not.toBeNull();
    mock.folders.mockResolvedValue(reply());
    folders.refresh();
    await vi.waitFor(() => expect(notices()).toEqual([]));
  });

  test("an archived row opens its page, and an Admin's row shows the requests waiting", async () => {
    vi.restoreAllMocks();
    const host = document.createElement("div");
    render(albumsNews(), host);
    mock.folders.mockResolvedValue([
      null,
      {
        folders: [album("a")],
        archived: [album("z"), album("y", "member"), album("x")],
        deleted: [],
        activeFolderId: "a",
      },
    ]);
    mock.requests.mockResolvedValue([
      null,
      {
        requests: ["z", "y"].map((folderId) => ({
          folderId,
          requesterKey: "k" + folderId,
          requesterName: "Kim",
          viaInvite: false,
        })),
      },
    ]);
    requests.refresh();
    await vi.waitFor(() => expect(requestsActor.snapshot().context.requests.length).toBe(2));
    folders.refresh();
    await vi.waitFor(() => expect(host.querySelector("details")).not.toBeNull());
    await vi.waitFor(() =>
      expect(host.querySelector("a[href='/sharing/z']")?.closest("li")?.textContent).toContain(
        copy("albums.n_waiting", { waiting: 1 }),
      ),
    );
    expect(host.querySelector("a[href='/sharing/z']")?.textContent).toContain("Album z");
    expect(host.querySelector("[aria-label='Restore Album z']")).not.toBeNull();
    const member = host.querySelector("a[href='/sharing/y']")?.closest("li");
    expect(member?.textContent).not.toContain(copy("albums.n_waiting", { waiting: 1 }));
    const none = host.querySelector("a[href='/sharing/x']")?.closest("li");
    expect(none?.textContent).not.toContain(copy("albums.n_waiting", { waiting: 0 }));
  });

  test("the summary counts requests waiting on archived albums", () => {
    expect(archivedSummary(2, 0)).toBe("Archived (2)");
    expect(archivedSummary(2, 3)).toBe("Archived (2) · 3 waiting");
  });
});

describe("an album that vanishes under an open page", () => {
  test("routes only for an id that was listed before and is listed no more", () => {
    const before = new Set(["a", "b"]);
    expect(albumVanished(before, ["a"], "b")).toBe(true);
    expect(albumVanished(before, ["a", "b"], "b")).toBe(false);
    expect(albumVanished(before, ["a"], "never")).toBe(false);
    expect(albumVanished(before, [], null)).toBe(false);
  });

  test("closes its open photo and gives its place in history to Albums, so Back does not lead to it", async () => {
    const { open } = await import("../machines/router-machine");
    mock.setActive.mockResolvedValue([null, { folder: album("b"), members: [] }]);
    await load(["a", "b"]);
    open("/albums/b");
    await foldersActor.settled();
    const entries = history.length;
    const photo = {
      id: "p1",
      folderId: "b",
      url: "blob:p1",
      name: "p1",
      mime: "image/jpeg",
      size: 1,
      addedAt: 0,
      member: { key: "m", name: "M" },
    };
    lightboxActor.send(lightboxEvents.opened.create({ photo, within: undefined }));
    await load(["a"]);
    expect(lightboxActor.snapshot().context.photo).toBeUndefined();
    await vi.waitFor(() => expect(location.pathname).toBe("/albums"));
    expect(history.length).toBe(entries);
  });
});

describe("waiting for you", () => {
  const joinRequest = {
    folderId: "a",
    requesterKey: "k1",
    requesterName: "Kim",
    requestedAt: 1,
    viaInvite: false,
  };
  beforeEach(() => vi.restoreAllMocks());
  const loadRequests = async (list: (typeof joinRequest)[]) => {
    mock.requests.mockResolvedValue([null, { requests: list }]);
    requests.refresh();
    await vi.waitFor(() =>
      expect(requestsActor.snapshot().context.requests.length).toBe(list.length),
    );
  };

  test("counts join requests plus invites", async () => {
    const host = document.createElement("div");
    render(
      waitingForYou((n) => html`${n}`),
      host,
    );
    await loadRequests([joinRequest]);
    await load(["a"], [], [offer]);
    await vi.waitFor(() => expect(host.textContent).toBe("2"));
    await loadRequests([]);
    await vi.waitFor(() => expect(host.textContent).toBe("1"));
    await load(["a"]);
    await vi.waitFor(() => expect(host.textContent).toBe("0"));
    render(html``, host);
  });
});

describe("roleAndCount", () => {
  test("a removed album reads 'No longer in this album'", () => {
    expect(roleAndCount({ ...album("a", "reader"), notice: { kind: "removed" } } as never)).toBe(
      "No longer in this album",
    );
    expect(roleAndCount({ ...album("a", "reader"), notice: { kind: "oldVersion" } } as never)).toBe(
      "From an old version",
    );
    expect(roleAndCount({ ...album("a", "reader"), members: 3 } as never)).toBe(
      "Can only look · 3 people",
    );
  });
  test("an album with nobody else in it says so", () => {
    expect(roleAndCount(album("a") as never)).toBe("Yours · Only you");
    // On a person's computer "you" would be the computer.
    expect(roleAndCount({ ...album("a", "reader"), keptForPerson: {} } as never)).toBe("");
  });
});

describe("primary button follows the invite box", () => {
  const link = buildInviteLink({
    code: "a".repeat(64),
    owner: "b".repeat(64),
    album: "Trip",
    ownerName: "Nils",
  });
  const mountScope = () => {
    const scope = document.createElement("div");
    scope.setAttribute("data-invite-scope", "");
    scope.innerHTML = '<wa-button variant="brand" data-create-album></wa-button>';
    const panel = document.createElement("div");
    scope.append(panel);
    document.body.append(scope);
    render(joinPanel(), panel);
    return scope;
  };

  afterEach(() => vi.unstubAllGlobals());

  test("Paste with an invite copied makes Join primary", async () => {
    const scope = mountScope();
    vi.stubGlobal("navigator", { clipboard: { readText: async () => link } });
    scope.querySelector<HTMLButtonElement>("button[aria-label='Paste from clipboard']")!.click();
    const next = scope.querySelector("[data-join-continue]")!;
    await vi.waitFor(() => expect(next.className).toContain("ui-btn-primary"));
    expect(scope.querySelector("[data-create-album]")!.getAttribute("variant")).toBe("neutral");
    expect(scope.querySelector("[data-create-album]")!.getAttribute("appearance")).toBe("outlined");
  });

  test("clearing the box after Join makes Paste primary again", () => {
    const scope = mountScope();
    const input = scope.querySelector("input")!;
    input.value = link;
    input.dispatchEvent(new Event("input"));
    input.value = "";
    input.dispatchEvent(new Event("input"));
    expect(scope.querySelector("[data-join-continue]")!.className).toContain("ui-btn-ghost");
    expect(scope.querySelector("[data-paste]")!.className).toContain("ui-btn-primary");
    expect(scope.querySelector("[data-create-album]")!.getAttribute("variant")).toBe("neutral");
    expect(scope.querySelector("[data-create-album]")!.getAttribute("appearance")).toBe("outlined");
  });

  test("the box the app clears after a request makes Paste primary again", async () => {
    const scope = mountScope();
    const input = scope.querySelector("input")!;
    input.value = link;
    input.dispatchEvent(new Event("input"));
    expect(scope.querySelector("[data-join-continue]")!.className).toContain("ui-btn-primary");
    join.reopenRequest({ ...ask("waiting"), askedAt: 0 } as never);
    await vi.waitFor(() => expect(input.value).toBe(""));
    expect(scope.querySelector("[data-join-continue]")!.className).toContain("ui-btn-ghost");
    expect(scope.querySelector("[data-paste]")!.className).toContain("ui-btn-primary");
    join.closeWaiting();
    scope.remove();
  });
});

describe("listRow with onClick and trailing", () => {
  test("the title is the button and the trailing control sits beside it, not inside it", () => {
    const host = document.createElement("div");
    const taps: number[] = [];
    function onClick() {
      taps.push(1);
    }
    const trailing = html`<button type="button" data-photos>Photos</button>`;
    render(listRow({ title: "Summer", subtitle: "Yours", onClick, trailing }), host);
    const target = host.querySelector<HTMLButtonElement>("button:not([data-photos])");
    const control = host.querySelector<HTMLButtonElement>("[data-photos]");
    expect({
      targetText: target?.textContent,
      controlInsideTarget: target?.querySelector("[data-photos]") !== null,
      controlCount: host.querySelectorAll("[data-photos]").length,
    }).toEqual({ targetText: "SummerYours", controlInsideTarget: false, controlCount: 1 });
    target?.click();
    expect(taps).toHaveLength(1);
    control?.click();
    expect(taps).toHaveLength(1);
  });
});
