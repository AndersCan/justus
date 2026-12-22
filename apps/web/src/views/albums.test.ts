// @vitest-environment happy-dom
import type { OfferSummary } from "@justus/core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { html, render } from "lit-html";
import { listRow } from "#design/components/list-row.ts";
import { folders, foldersActor } from "../machines/folders-machine";
import { friends, friendsActor } from "../machines/friends-machine";
import { friendOffer, friendOfferActor } from "../machines/sharing/friend-offer";
import { join, joinActor } from "../machines/sharing/join-request";
import { buildInviteLink } from "../utils/invite-link";
import { copy } from "../copy/copy";
import { requests, requestsActor } from "../machines/requests-machine";
import { sharingView, waitingForYou } from "./sharing";
import {
  albumVanished,
  albumsHint,
  albumsPanel,
  archivedSummary,
  joinPanel,
  pendingAsks,
  roleAndCount,
} from "./albums";

const focusOnArrival = vi.hoisted(() => vi.fn());
vi.mock("./arrival-focus", () => ({ focusOnArrival, arrivalFocus: () => undefined }));

const mock = vi.hoisted(() => ({
  folders: vi.fn(),
  requests: vi.fn(),
  status: vi.fn(),
  joinOffer: vi.fn(),
  declineOffer: vi.fn(),
  createFolder: vi.fn(),
  leaveAlbum: vi.fn(),
  stayAdmin: vi.fn(),
  handOverAlbum: vi.fn(),
  setActive: vi.fn(),
  dismissWhoLeft: vi.fn(),
  dismissWhoJoined: vi.fn(),
  dismissAdminChanged: vi.fn(),
  ask: vi.fn(),
  linkTurnedOff: vi.fn(),
}));
vi.mock("../gateway", () => ({
  gateway: {
    folders: mock.folders,
    requests: mock.requests,
    status: mock.status,
    ask: mock.ask,
    linkTurnedOff: mock.linkTurnedOff,
    joinOffer: mock.joinOffer,
    declineOffer: mock.declineOffer,
    createFolder: mock.createFolder,
    leaveAlbum: mock.leaveAlbum,
    stayAdmin: mock.stayAdmin,
    handOverAlbum: mock.handOverAlbum,
    setActive: mock.setActive,
    dismissWhoLeft: mock.dismissWhoLeft,
    dismissWhoJoined: mock.dismissWhoJoined,
    dismissAdminChanged: mock.dismissAdminChanged,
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
  offers: (typeof offer & Pick<OfferSummary, "others">)[] = [],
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
  ...host.querySelectorAll<HTMLLIElement>("ul[aria-label='Your albums'] > li"),
];

describe("albums list", () => {
  test("a pending album's line is in the warning colour; an ordinary album's is muted", async () => {
    const host = document.createElement("div");
    render(albumsPanel(), host);
    mock.folders.mockResolvedValue([
      null,
      {
        folders: [{ ...album("a"), pending: true }, album("b")],
        asks: [],
        offers: [],
        activeFolderId: "a",
      },
    ]);
    folders.refresh();
    await vi.waitFor(() => expect(rows(host)).toHaveLength(2));
    const [pending, ordinary] = rows(host).map((row) => row.querySelector("span.text-xs"));
    expect(pending?.classList.contains("text-warn-fg")).toBe(true);
    expect(ordinary?.classList.contains("text-muted")).toBe(true);
  });

  test("an archived album's row opens its sharing page and offers Restore for that album", async () => {
    const host = document.createElement("div");
    render(albumsPanel(), host);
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

  test("removing the middle album keeps the other rows, and adding one keeps every row", async () => {
    const host = document.createElement("div");
    render(albumsPanel(), host);
    await load(["a", "b", "c"]);
    const [first, middle, last] = rows(host);
    expect({
      rows: rows(host).length,
      middleLabel: host.querySelector("a[href='/sharing/b']")?.getAttribute("aria-label"),
    }).toEqual({ rows: 3, middleLabel: "Invite & members of Album b" });

    await load(["a", "c"]);
    expect(rows(host)).toHaveLength(2);
    expect(rows(host)[0]).toBe(first);
    expect(rows(host)[1]).toBe(last);
    expect(middle.isConnected).toBe(false);

    await load(["a", "c", "d"]);
    expect(rows(host)).toHaveLength(3);
    expect(rows(host)[0]).toBe(first);
    expect(rows(host)[1]).toBe(last);
  });
});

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

  test("creating an album on Sharing opens its Invite & members page", async () => {
    const { open, currentPage } = await import("../machines/router-machine");
    mock.createFolder.mockResolvedValue([
      null,
      { folder: { id: "n", name: "Trip", role: "creator", members: 1, pending: false } },
    ]);
    await load(["a"]);
    open("/sharing");
    folders.create("Trip");
    await vi.waitFor(() => expect(currentPage()).toEqual({ route: "album", params: { id: "n" } }));
    expect(focusOnArrival).toHaveBeenCalledWith("n");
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

  test("moving from one album to another closes the people sheet", async () => {
    const { people, peopleActor } = await import("../machines/people-machine");
    const { open } = await import("../machines/router-machine");
    open("/sharing/a");
    await vi.waitFor(() => expect(peopleActor.snapshot().path[0]).toBe("showingPeople"));
    people.showQr();
    expect(peopleActor.snapshot().context.qrShown).toBe(true);
    open("/sharing/b");
    await vi.waitFor(() => expect(peopleActor.snapshot().context.qrShown).toBe(false));
    expect(peopleActor.snapshot().path[0]).toBe("showingPeople");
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
    await vi.waitFor(() => expect(joinActor.snapshot().path[0]).toBe("waitingForAdminToAccept"));
  });

  test("a waiting ask's line is in the warning colour; a turned-off ask's is muted", async () => {
    const host = document.createElement("div");
    render(pendingAsks(), host);
    await load(["a"], [ask("waiting")]);
    function line() {
      return host.querySelector("section[aria-label='Waiting to join'] span.text-xs");
    }
    expect(line()?.classList.contains("text-warn-fg")).toBe(true);
    await load(["a"], [ask("linkOff")]);
    expect(line()?.classList.contains("text-muted")).toBe(true);
  });

  test("a turned-off ask is listed as 'Link no longer works', a declined one is not", async () => {
    const host = document.createElement("div");
    render(pendingAsks(), host);
    await load(["a"], [ask("linkOff")]);
    const section = host.querySelector("section[aria-label='Waiting to join']");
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
    host.querySelector("button")?.click();
    await vi.waitFor(() =>
      expect(joinActor.snapshot().path[0]).toBe("linkStoppedForUnknownReason"),
    );
  });

  test("a stored ask from an older version reads as the person who invited you", async () => {
    const host = document.createElement("div");
    render(albumsPanel(), host);
    await load(["a"], [{ ...ask("waiting"), ownerName: "the Admin" }]);
    expect(host.textContent).toContain("Waiting for the person who invited you to accept");
  });

  test("a request whose Admin has not answered names no album", async () => {
    const host = document.createElement("div");
    render(albumsPanel(), host);
    await load(["a"], [{ ...ask("waiting"), albumName: "", ownerName: "" }]);
    const row = host.querySelector("button[aria-label*='Album you asked to join']");
    expect(row?.getAttribute("aria-label")).toBe(
      "Waiting for the person who invited you to accept: Album you asked to join",
    );
    expect(row?.textContent).toContain("Album you asked to join");
  });

  test("a waiting ask the phone is too old to send says update, not waiting", async () => {
    const host = document.createElement("div");
    render(albumsPanel(), host);
    await load(["a"], [{ ...ask("waiting"), whoMustUpdate: "you" } as never]);
    const row = host.querySelector("button[aria-label*='Summer trip']");
    const update = copy("albums.update_justus_to_send");
    expect(row?.getAttribute("aria-label")).toBe(`${update}: Summer trip`);
    expect(subtitleOf(host)).toBe(update);
  });

  test("a plain waiting ask keeps the waiting text", async () => {
    const host = document.createElement("div");
    render(albumsPanel(), host);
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
    render(albumsPanel(), host);
    await load(["a"], [{ ...ask(status), whoMustUpdate: "you" } as never]);
    const row = host.querySelector("button[aria-label*='Summer trip']");
    expect(row?.getAttribute("aria-label")).toBe(`${copy(key)}: Summer trip`);
    expect(subtitleOf(host)).toBe(copy(key));
  });

  test("the albums panel still lists waiting and declined rows", async () => {
    const host = document.createElement("div");
    render(albumsPanel(), host);
    await load(["a"], [ask("waiting"), { ...ask("declined"), code: "c2" }]);
    expect(host.textContent).toContain("Waiting for Anna to accept");
    expect(host.textContent).toContain("Not accepted");
  });
});

describe("Join tab", () => {
  test("shows a waiting ask above the link box", async () => {
    const host = document.createElement("div");
    render(sharingView("join"), host);
    await load(["a"], [ask("waiting")]);
    const sections = host.querySelectorAll("section[aria-label='Waiting to join']");
    expect(sections).toHaveLength(1);
    expect(sections[0].textContent).toContain("Summer trip");
    expect(sections[0].textContent).toContain("Waiting for Anna to accept");
    const input = host.querySelector("input[aria-label='Invite link']") as Node;
    expect(
      sections[0].compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  test("shows no waiting heading with nothing waiting or only a declined ask", async () => {
    const host = document.createElement("div");
    render(sharingView("join"), host);
    await load(["a"]);
    expect(host.querySelector("section[aria-label='Waiting to join']")).toBeNull();
    await load(["a"], [ask("declined")]);
    expect(host.querySelector("section[aria-label='Waiting to join']")).toBeNull();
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

  test("Ask to join keeps the box until the request is sent, then clears it", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    render(joinPanel(), host);
    const send = deferred<[unknown, unknown]>();
    mock.linkTurnedOff.mockResolvedValue([undefined, { turnedOff: false }]);
    mock.ask.mockReturnValue(send.promise);
    const input = submit(host, goodLink);
    expect(input.value).toBe(goodLink);
    await vi.waitFor(() => expect(joinActor.snapshot().path[0]).toBe("sendingPastedRequest"));
    expect(input.value).toBe(goodLink);
    send.resolve([undefined, {}]);
    await vi.waitFor(() => expect(joinActor.snapshot().path[0]).toBe("waitingForAdminToAccept"));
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
    await vi.waitFor(() => expect(joinActor.snapshot().path[0]).toBe("alreadyInAlbum"));
    expect(input.value).toBe("");
    join.closeWaiting();
    host.remove();
    await load([]);
  });

  test("the button reads Ask to join, Checking the link…, Asking…; box and buttons lock", async () => {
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
    expect(button().textContent).toContain("Ask to join");
    submit(host, goodLink);
    await vi.waitFor(() => expect(button().textContent).toContain("Checking the link…"));
    expect(button().getAttribute("aria-disabled")).toBe("true");
    expect(button().disabled).toBe(false);
    expect(paste().disabled).toBe(false);
    expect(input.readOnly).toBe(true);
    check.resolve([undefined, { turnedOff: false }]);
    await vi.waitFor(() => expect(button().textContent).toContain("Asking…"));
    expect(button().getAttribute("aria-disabled")).toBe("true");
    expect(button().disabled).toBe(false);
    send.resolve([undefined, {}]);
    await vi.waitFor(() => expect(joinActor.snapshot().path[0]).toBe("waitingForAdminToAccept"));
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

  test("Ask to join with a garbled link keeps the text; typing removes the line", async () => {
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
  test("has the invite input, a Paste button and an Ask to join button", async () => {
    const host = document.createElement("div");
    render(joinPanel(), host);
    await vi.waitFor(() =>
      expect(host.querySelector("input[aria-label='Invite link']")).not.toBeNull(),
    );
    expect(host.querySelector("button[aria-label='Paste from clipboard']")?.textContent).toContain(
      "Paste",
    );
    expect(host.querySelector("button[type='submit']")?.textContent).toContain("Ask to join");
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

  test("Ask to join is enabled once sync has settled", async () => {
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
  test("an invite row shows who invited you and a Join button above the albums", async () => {
    const host = document.createElement("div");
    render(albumsPanel(), host);
    await load(["a"], [], [offer]);
    const [first, second] = rows(host);
    expect(first?.textContent).toContain("Lisbon trip");
    expect(first?.textContent).toContain("Nils invited you");
    expect(first?.querySelector("button")?.textContent?.trim()).toBe("Join");
    expect(second?.textContent).toContain("Album a");
  });

  test("an invite names who is already in, before Join, and keeps the line while Joining", async () => {
    mock.joinOffer.mockReturnValue(new Promise(() => {}));
    const host = document.createElement("div");
    render(albumsPanel(), host);
    const people = [{ name: "Cara" }, { name: "Nils" }];
    await load([], [], [{ ...offer, others: { count: 2, people } }]);
    const line = () => host.querySelector("[data-invite-people]")!;
    expect(line().textContent?.trim()).toBe("With Cara and Nils");
    expect(line().querySelector('[data-copy-id="albums.invite_with_two"]')).toBeTruthy();
    expect(line().className).not.toContain("truncate");
    const button = host.querySelector("button")!;
    expect(line().compareDocumentPosition(button)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    button.click();
    await vi.waitFor(() => expect(host.textContent).toContain("Joining “Lisbon trip”..."));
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
    render(albumsPanel(), host);
    const people = [{ name: "Cara" }, { name: "Nils", identity: "nils-b-id" }];
    await load([], [], [{ ...offer, others: { count: 2, people } }]);
    expect(host.querySelector("[data-invite-people]")?.textContent?.trim()).toBe(
      "With Nils B and Cara",
    );
  });

  test("an invite without names has no third line", async () => {
    const host = document.createElement("div");
    render(albumsPanel(), host);
    await load([], [], [offer]);
    expect(rows(host)).toHaveLength(1);
    expect(host.querySelector("[data-invite-people]")).toBeNull();
  });

  test("with invites only, the list shows instead of No albums yet", async () => {
    const host = document.createElement("div");
    render(albumsPanel(), host);
    await load([], [], [offer]);
    expect(host.textContent).not.toContain("No albums yet");
    expect(rows(host)).toHaveLength(1);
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
    render(albumsPanel(), host);
    await load([], [], [offer]);
    const buttons = [...host.querySelectorAll("li button")];
    expect(buttons.map((button) => button.textContent?.trim())).toEqual(["Join", "Decline"]);
    expect(buttons[1]?.getAttribute("aria-label")).toBe("Decline Nils H's invite to Lisbon trip");
    expect(buttons[1]?.className).toBe("ui-btn-ghost");
    expect(buttons[1]?.hasAttribute("disabled")).toBe(false);
    friends.remove("nils-id");
  });

  test("Decline tells the backend at once and leaves focus on the list", async () => {
    await endAnyJoin();
    mock.declineOffer.mockResolvedValue([null, { ok: true }]);
    const host = document.createElement("div");
    document.body.append(host);
    render(albumsPanel(), host);
    await load([], [], [offer]);
    host.querySelectorAll<HTMLButtonElement>("li button")[1]?.click();
    expect(mock.declineOffer).toHaveBeenCalledWith("o1", "nils-id");
    expect(document.activeElement).toBe(host.querySelector("[data-albums-list]"));
    expect(document.activeElement?.getAttribute("tabindex")).toBe("-1");
    host.remove();
  });

  test("Join asks the backend and the row shows Joining", async () => {
    mock.joinOffer.mockReturnValue(new Promise(() => {}));
    const host = document.createElement("div");
    render(albumsPanel(), host);
    await load([], [], [offer]);
    host.querySelector("button")?.click();
    await vi.waitFor(() => expect(friendOfferActor.snapshot().path[0]).toBe("joiningFriendsAlbum"));
    expect(mock.joinOffer).toHaveBeenCalledWith("o1", "nils-id");
    await vi.waitFor(() => expect(host.textContent).toContain("Joining “Lisbon trip”..."));
    const buttons = [...host.querySelectorAll("li button")];
    expect(buttons.map((button) => button.hasAttribute("disabled"))).toEqual([true, true]);
  });

  test("an accepted answer opens the album", async () => {
    mock.joinOffer.mockReturnValue(new Promise(() => {}));
    const host = document.createElement("div");
    render(albumsPanel(), host);
    await load([], [], [offer]);
    host.querySelector("button")?.click();
    await vi.waitFor(() => expect(friendOfferActor.snapshot().path[0]).toBe("joiningFriendsAlbum"));
    friendOffer.askAnswered("o1", "accepted", "f9");
    await vi.waitFor(() => expect(location.pathname + location.hash).toContain("/albums/f9"));
  });

  test("a failed join says why in a toast", async () => {
    mock.joinOffer.mockRejectedValue(new Error("boom"));
    const host = document.createElement("div");
    render(albumsPanel(), host);
    await load([], [], [offer]);
    host.querySelector("button")?.click();
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain(
        "Couldn't join “Lisbon trip”. Nils needs Justus open too.",
      ),
    );
  });
});

describe("albums list motion", () => {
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

  const mount = async (...args: Parameters<typeof load>) => {
    await load(...args);
    const host = document.createElement("div");
    document.body.append(host);
    render(albumsPanel(), host);
    const before = rows(host);
    calls = [];
    return { host, before };
  };
  // Hosts from earlier tests stay subscribed to the shared actors.
  const own = (host: HTMLElement) => calls.filter((c) => host.contains(c.el));

  test("a new album fades in and the rows already there keep their elements", async () => {
    const { host, before } = await mount(["a", "b"]);
    await load(["a", "b", "c"]);
    await Promise.resolve();
    rows(host)
      .slice(0, 2)
      .forEach((row, i) => expect(row).toBe(before[i]));
    const mine = own(host);
    expect(mine).toHaveLength(1);
    expect((mine[0].el as HTMLElement).dataset.motionKey).toBe("album:c");
    expect(mine[0].keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  });

  test("a row that leaves fades out in place and the rows below slide up", async () => {
    const { host, before } = await mount(["a", "b", "c"]);
    // Hold the animations open: load() awaits long enough for them to finish.
    let finish = () => {};
    const open = new Promise<void>((resolve) => (finish = resolve));
    Element.prototype.animate = function (this: Element, keyframes: any, options: any) {
      calls.push({ el: this, keyframes, options });
      return { finished: open } as any;
    };
    await load(["a", "c"]);
    await Promise.resolve();
    expect(rows(host)[1]).toBe(before[2]);
    expect(before[1].parentElement).toBe(document.body);
    expect(before[1].inert).toBe(true);
    const fade = calls.find((c) => c.el === before[1])!;
    expect(fade.keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    const slide = calls.find((c) => c.el === before[2])!;
    expect(slide.keyframes).toEqual([{ transform: "translate(0px, 56px)" }, { transform: "none" }]);
    expect(slide.options.delay).toBe(150);
    finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(before[1].isConnected).toBe(false);
  });

  test("an accepted request turns into an album row without rebuilding the list, even with no albums yet", async () => {
    const { host, before } = await mount([], [ask("waiting")]);
    const list = host.querySelector("ul[aria-label='Your albums']");
    expect(list).not.toBeNull();
    await load(["x"], []);
    await Promise.resolve();
    expect(host.querySelector("ul[aria-label='Your albums']")).toBe(list);
    expect(host.textContent).not.toContain("Loading…");
    expect(calls.find((c) => c.el === before[0])!.keyframes).toEqual([
      { opacity: 1 },
      { opacity: 0 },
    ]);
    const enter = own(host).find((c) => (c.el as HTMLElement).dataset.motionKey === "album:x")!;
    expect(enter.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  });

  test("an invite arriving at the top slides the albums down", async () => {
    const { host, before } = await mount(["a", "b"]);
    await load(["a", "b"], [], [offer]);
    await Promise.resolve();
    const now = rows(host);
    expect(now[1]).toBe(before[0]);
    expect(now[2]).toBe(before[1]);
    const enter = own(host).find((c) =>
      (c.el as HTMLElement).dataset.motionKey?.startsWith("invite:"),
    )!;
    expect(enter.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    const slide = calls.find((c) => c.el === before[0])!;
    expect(slide.keyframes).toEqual([
      { transform: "translate(0px, -56px)" },
      { transform: "none" },
    ]);
  });

  test("a refresh with the same rows animates nothing", async () => {
    const { host, before } = await mount(["a", "b"]);
    await load(["a", "b"]);
    await Promise.resolve();
    expect(own(host)).toHaveLength(0);
    rows(host).forEach((row, i) => expect(row).toBe(before[i]));
  });
});

describe("Your albums page motion", () => {
  type Call = { el: Element; keyframes: any; options: any };
  let calls: Call[];
  const saved = {
    animate: Element.prototype.animate,
    getAnimations: Element.prototype.getAnimations,
    rect: Element.prototype.getBoundingClientRect,
    matchMedia: window.matchMedia,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
  };
  const d1 = { id: "d1", name: "Old", adminName: "Nils" };

  const H = (el: Element): number =>
    el.matches('[data-motion-key^="notice:"]')
      ? 48
      : el.matches("li") || el.children.length === 0
        ? 56
        : [...el.children].reduce((n, c) => n + H(c), 0);
  const top = (el: Element): number => {
    const p = el.parentElement;
    if (!p) return 0;
    const i = [...p.children].indexOf(el);
    return top(p) + [...p.children].slice(0, i).reduce((n, c) => n + H(c), 0);
  };

  beforeEach(() => {
    calls = [];
    Element.prototype.animate = function (this: Element, keyframes: any, options: any) {
      calls.push({ el: this, keyframes, options });
      return { finished: new Promise(() => {}) } as any;
    };
    Element.prototype.getAnimations = (() => []) as any;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      return { top: top(this), left: 0, width: 300, height: H(this) } as any;
    };
    window.matchMedia = (() => ({ matches: false })) as any;
    window.innerWidth = 400;
    window.innerHeight = 4000;
  });

  afterEach(() => {
    Element.prototype.animate = saved.animate;
    Element.prototype.getAnimations = saved.getAnimations;
    Element.prototype.getBoundingClientRect = saved.rect;
    window.matchMedia = saved.matchMedia;
    window.innerWidth = saved.innerWidth;
    window.innerHeight = saved.innerHeight;
    document.body.replaceChildren();
  });

  type Data = { folders: string[]; archived?: string[]; deleted?: (typeof d1)[] };
  const loadAll = async ({ folders: ids, archived = [], deleted = [] }: Data) => {
    mock.folders.mockResolvedValue([
      null,
      {
        folders: ids.map((id) => album(id)),
        archived: archived.map((id) => album(id)),
        deleted,
        asks: [],
        offers: [],
        activeFolderId: ids[0] ?? null,
      },
    ]);
    folders.refresh();
    await vi.waitFor(() => {
      const c = foldersActor.snapshot().context;
      expect(c.folders.map((f) => f.id)).toEqual(ids);
      expect(c.archived.map((f) => f.id)).toEqual(archived);
      expect(c.deleted).toEqual(deleted);
    });
    await foldersActor.settled();
  };
  const flush = async () => {
    await Promise.resolve();
    await Promise.resolve();
  };
  const mount = async (data: Data) => {
    await loadAll(data);
    const host = document.createElement("div");
    document.body.append(host);
    render(albumsPanel(), host);
    await flush();
    calls = [];
    const byKey = (k: string) => host.querySelector<HTMLElement>(`[data-motion-key="${k}"]`)!;
    const callsOn = (el: Element) => calls.filter((c) => c.el === el);
    return { host, byKey, callsOn };
  };
  const change = async (data: Data) => {
    await loadAll(data);
    await flush();
    await flush();
  };
  const fadedOut = (el: HTMLElement, callsOn: (e: Element) => Call[]) => {
    expect(el.parentElement).toBe(document.body);
    expect(el.inert).toBe(true);
    expect(callsOn(el)[0].keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }]);
  };
  const slid = (c: Call[], dy: number, delay?: number) => {
    expect(c).toHaveLength(1);
    expect(c[0].keyframes).toEqual([
      { transform: `translate(0px, ${dy}px)` },
      { transform: "none" },
    ]);
    if (delay !== undefined) expect(c[0].options.delay).toBe(delay);
  };

  test("a notice for a deleted album fades in and the albums slide down without moving twice", async () => {
    const { byKey, callsOn } = await mount({ folders: ["a", "b"] });
    const rowA = byKey("album:a");
    const rowB = byKey("album:b");
    await change({ folders: ["a"], deleted: [{ ...d1, id: "b" }] });
    expect(callsOn(byKey("notice:b"))[0].keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    slid(callsOn(byKey("section:albums")), -48);
    fadedOut(rowB, callsOn);
    expect(callsOn(rowA)).toHaveLength(0);
    expect(byKey("album:a")).toBe(rowA);
  });

  test("dismissing a notice fades it out and slides the page up", async () => {
    const { byKey, callsOn } = await mount({ folders: ["a"], deleted: [d1] });
    const notice = byKey("notice:d1");
    await change({ folders: ["a"] });
    fadedOut(notice, callsOn);
    for (const k of ["section:hint", "section:albums", "section:new"]) {
      slid(callsOn(byKey(k)), 48, 150);
    }
    expect(callsOn(byKey("album:a"))).toHaveLength(0);
  });

  test("Undo on the only archived album fades it into the list and fades the Archived card out", async () => {
    const { byKey, callsOn } = await mount({ folders: ["a"], archived: ["z"] });
    const card = byKey("section:archived");
    const newCard = byKey("section:new");
    await change({ folders: ["a", "z"] });
    expect(callsOn(byKey("album:z"))[0].keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    fadedOut(card, callsOn);
    expect(byKey("section:new")).toBe(newCard);
    slid(callsOn(newCard), 56, 150);
    expect(callsOn(byKey("album:a"))).toHaveLength(0);
  });

  test("Restore under an open Archived fades the row out and slides the rest", async () => {
    const { byKey, callsOn } = await mount({ folders: ["a"], archived: ["y", "z"] });
    const card = byKey("section:archived") as HTMLDetailsElement;
    card.open = true;
    const rowY = byKey("archived:y");
    const rowZ = byKey("archived:z");
    await change({ folders: ["a", "y"], archived: ["z"] });
    expect(byKey("section:archived")).toBe(card);
    expect(card.open).toBe(true);
    slid(callsOn(card), -56);
    fadedOut(rowY, callsOn);
    expect(byKey("archived:z")).toBe(rowZ);
    slid(callsOn(rowZ), 56, 150);
    expect(callsOn(byKey("album:y"))[0].keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(callsOn(byKey("section:new"))).toHaveLength(0);
  });

  test("an archived-only change slides the New album section", async () => {
    const { byKey, callsOn } = await mount({ folders: ["a"], archived: ["y", "z"] });
    (byKey("section:archived") as HTMLDetailsElement).open = true;
    await change({ folders: ["a"], archived: ["z"] });
    const moved = callsOn(byKey("section:new"));
    expect(moved).toHaveLength(1);
    expect(moved[0].keyframes[1]).toEqual({ transform: "none" });
  });

  test("the archived list's first render animates no rows", async () => {
    const { byKey, callsOn } = await mount({ folders: ["a"], archived: [] });
    await change({ folders: ["a"], archived: ["z"] });
    expect(callsOn(byKey("archived:z"))).toHaveLength(0);
  });

  test("the first load and a refresh with the same rows animate nothing", async () => {
    await loadAll({ folders: [] });
    const host = document.createElement("div");
    document.body.append(host);
    render(albumsPanel(), host);
    await flush();
    calls = [];
    const data = { folders: ["a"], archived: ["z"], deleted: [d1] };
    await loadAll(data);
    await vi.waitFor(() =>
      expect(host.querySelector('[data-motion-key="album:a"]')).not.toBeNull(),
    );
    await flush();
    await flush();
    expect(calls.filter((c) => host.contains(c.el))).toHaveLength(0);
    await loadAll(data);
    await flush();
    await flush();
    expect(calls.filter((c) => host.contains(c.el))).toHaveLength(0);
  });
});

describe("calling off a handover that fails", () => {
  const handing = {
    ...album("a"),
    name: "Summer",
    handingOver: { key: "b", name: "Ben", final: false },
  };
  const stay = async (failure: Error) => {
    mock.folders.mockResolvedValue([null, { folders: [handing], activeFolderId: "a" }]);
    mock.stayAdmin.mockResolvedValue([failure, null]);
    folders.refresh();
    await vi.waitFor(() => expect(foldersActor.snapshot().path[0]).toBe("showingAlbums"));
    folders.stayAdmin("a", "Summer");
    await vi.waitFor(() => expect(foldersActor.snapshot().path[0]).toBe("couldNotChangeAlbum"));
  };

  test("a refused call-off says Ben already has the album, with no Try again", async () => {
    await stay(
      Object.assign(new Error("The album is already with the new Admin"), {
        code: "justus.photos/handover-refused",
      }),
    );
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain(
        "Ben already has “Summer”, so it can't be called off now.",
      ),
    );
    expect(document.body.textContent).not.toContain("Couldn't call off the handover of");
  });

  test("a refused call-off names the new Admin when the album row has no name for them", async () => {
    mock.folders.mockResolvedValue([
      null,
      {
        folders: [{ ...handing, handingOver: { key: "b", name: "", final: false } }],
        activeFolderId: "a",
      },
    ]);
    mock.stayAdmin.mockResolvedValue([
      Object.assign(new Error("already"), { code: "justus.photos/handover-refused" }),
      null,
    ]);
    folders.refresh();
    await vi.waitFor(() => expect(foldersActor.snapshot().path[0]).toBe("showingAlbums"));
    folders.stayAdmin("a", "Summer");
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain(
        "The new Admin already has “Summer”, so it can't be called off now.",
      ),
    );
  });

  test("a refused hand-over (not a call-off) still says Try again", async () => {
    mock.folders.mockResolvedValue([null, { folders: [handing], activeFolderId: "a" }]);
    mock.handOverAlbum.mockResolvedValue([
      Object.assign(new Error("The album is being changed"), {
        code: "justus.photos/handover-refused",
      }),
      null,
    ]);
    folders.refresh();
    await vi.waitFor(() => expect(foldersActor.snapshot().path[0]).toBe("showingAlbums"));
    const calledOff = () => document.body.textContent?.split("can't be called off").length;
    const before = calledOff();
    folders.handOver("a", "Summer", "b", "Ben");
    await vi.waitFor(() => expect(foldersActor.snapshot().path[0]).toBe("couldNotChangeAlbum"));
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain("Couldn't hand over “Summer”. Try again."),
    );
    expect(calledOff()).toBe(before);
  });

  test("a hand-over to a phone that has not shown it is theirs says to ask them to open Justus", async () => {
    mock.folders.mockResolvedValue([null, { folders: [album("a")], activeFolderId: "a" }]);
    mock.handOverAlbum.mockResolvedValue([
      Object.assign(new Error("not proven"), { code: "justus.photos/handover-phone-unproven" }),
      null,
    ]);
    folders.refresh();
    await vi.waitFor(() => expect(foldersActor.snapshot().path[0]).toBe("showingAlbums"));
    folders.handOver("a", "Summer", "b", "Ben");
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain(
        "Ben's phone needs Justus open to take “Summer” over. Ask Ben to open Justus, then try again.",
      ),
    );
  });

  test("any other failure still says Try again", async () => {
    await stay(new Error("disk full"));
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain(
        "Couldn't call off the handover of “Summer”. Try again.",
      ),
    );
  });
});

describe("leaving an album", () => {
  const leave = async (removed: boolean) => {
    const host = document.createElement("div");
    render(albumsPanel(), host);
    mock.folders.mockResolvedValue([null, { folders: [album("a")], activeFolderId: "a" }]);
    mock.leaveAlbum.mockResolvedValue([null, { ok: true }]);
    folders.refresh();
    await vi.waitFor(() => expect(foldersActor.snapshot().path[0]).toBe("showingAlbums"));
    folders.leave("a", "Summer", removed);
    await vi.waitFor(() =>
      expect(foldersActor.snapshot().context.pendingChange?.kind).toBe("leave"),
    );
    await vi.waitFor(() => expect(foldersActor.snapshot().path[0]).toBe("showingAlbums"));
    return host;
  };

  test("Your albums says he left, with Dismiss, and no toast", async () => {
    const host = await leave(false);
    await vi.waitFor(() =>
      expect(host.querySelector("[role=status]")?.textContent?.trim()).toBe("You left “Summer”."),
    );
    expect(document.body.textContent).not.toContain("You left");
    expect(document.body.textContent).not.toContain("from this phone");
    (host.querySelector("[aria-label='Dismiss notice about Summer']") as HTMLElement).click();
    await vi.waitFor(() => expect(host.querySelector("[role=status]")).toBeNull());
  });

  test("a removed person gets the deleted toast and no line", async () => {
    const host = await leave(true);
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain("Deleted “Summer” from this phone"),
    );
    expect(host.querySelector("[role=status]")).toBeNull();
  });
});

describe("a failed dismiss of the who-left line", () => {
  test("says it couldn't dismiss the notice, by album name", async () => {
    const host = document.createElement("div");
    render(albumsPanel(), host);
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
    render(albumsPanel(), host);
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
  test("Archived shows with its count and Restore, and a notice has Dismiss", async () => {
    const host = document.createElement("div");
    render(albumsPanel(), host);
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
      "Nils deleted “Newer”. The album and its photos and videos were removed from this phone.",
      "Nils deleted “Old”. The album and its photos and videos were removed from this phone.",
    ]);
    expect(host.querySelector("[aria-label='Dismiss notice about Old']")).not.toBeNull();
  });

  test("a deleted album a phone still has shows its line, which leaves once the phone dropped it", async () => {
    const host = document.createElement("div");
    render(albumsPanel(), host);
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
        "Ben's phone still has the deleted album “Summer”. It drops it when it connects.",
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
    render(albumsPanel(), host);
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
});

describe("waiting for you", () => {
  const joinRequest = { folderId: "a", requesterKey: "k1", requesterName: "Kim", viaInvite: false };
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

  test("the Your albums tab carries the total and says what it is", async () => {
    const host = document.createElement("div");
    render(sharingView("albums"), host);
    await loadRequests([joinRequest]);
    await load(["a"], [], [offer]);
    await vi.waitFor(() =>
      expect(host.querySelector("[aria-label='2 waiting for you']")?.textContent).toBe("2"),
    );
    await loadRequests([]);
    await load(["a"]);
    await vi.waitFor(() =>
      expect(host.querySelector("[aria-label$='waiting for you']")).toBeNull(),
    );
    render(html``, host);
  });
});

describe("Sharing hint", () => {
  const f = (role: string, pending = false) => ({ ...album("x", role), pending });
  const invite =
    "Tap an album to invite people or see who's in it. Each album has its own invite link.";
  const see = "Tap an album to see who's in it.";

  test("no albums or an Admin album keeps the invite text", () => {
    expect(albumsHint([])).toBe(invite);
    expect(albumsHint([f("creator"), f("member")] as never)).toBe(invite);
  });

  test("Admin of none says what a tap shows", () => {
    expect(albumsHint([f("member"), f("reader")] as never)).toBe(see);
    expect(albumsHint([f("reader", true)] as never)).toBe(see);
  });

  test("the panel shows it", async () => {
    mock.folders.mockResolvedValue([
      null,
      { folders: [album("m", "member")], asks: [], offers: [], activeFolderId: "m" },
    ]);
    folders.refresh();
    await vi.waitFor(() => expect(foldersActor.snapshot().context.folders.length).toBe(1));
    const host = document.createElement("div");
    render(albumsPanel(), host);
    await vi.waitFor(() => expect(host.textContent).toContain(see));
    expect(host.textContent).not.toContain("invite people");
    render(html``, host);
  });
});

describe("roleAndCount", () => {
  test("a removed album reads 'No longer in this album'", () => {
    expect(roleAndCount({ ...album("a", "reader"), notice: { kind: "removed" } } as never)).toBe(
      "No longer in this album",
    );
    expect(roleAndCount(album("a", "reader") as never)).toBe("Can only look · 1 member");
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

  test("Paste with an invite copied makes Ask to join primary", async () => {
    const scope = mountScope();
    vi.stubGlobal("navigator", { clipboard: { readText: async () => link } });
    scope.querySelector<HTMLButtonElement>("button[aria-label='Paste from clipboard']")!.click();
    const next = scope.querySelector("[data-join-continue]")!;
    await vi.waitFor(() => expect(next.className).toContain("ui-btn-primary"));
    expect(scope.querySelector("[data-create-album]")!.getAttribute("variant")).toBe("neutral");
    expect(scope.querySelector("[data-create-album]")!.getAttribute("appearance")).toBe("outlined");
  });

  test("clearing the box after Ask to join makes Paste primary again", () => {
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
