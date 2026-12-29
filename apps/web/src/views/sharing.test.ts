// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import { copy } from "../copy/copy";
import { folders, foldersActor } from "../machines/folders-machine";
import { requests, requestsActor } from "../machines/requests-machine";
import { people, peopleActor } from "../machines/people-machine";
import { sharingView } from "./sharing";

const listed = vi.hoisted(() => vi.fn());
const requestReply = vi.hoisted(() => ({ value: undefined as unknown }));
vi.mock("../gateway", () => ({
  gateway: {
    folders: listed,
    requests: async () => requestReply.value,
    status: async () => [null, {}],
    friends: { list: async () => [null, { friends: [] }] },
  },
}));

interface AlbumOptions {
  role?: string;
  archived?: boolean;
}

function album(id: string, options: AlbumOptions = {}) {
  const { role = "creator", archived } = options;
  const invite = role === "creator" ? { code: "c", owner: "o" } : undefined;
  return { id, name: `Album ${id}`, role, members: 1, pending: false, invite, archived };
}

const host = document.createElement("div");

async function show(albums: ReturnType<typeof album>[]) {
  const active = albums.filter((listedAlbum) => !listedAlbum.archived);
  const archived = albums.filter((listedAlbum) => listedAlbum.archived);
  listed.mockResolvedValue([
    null,
    { folders: active, archived, asks: [], offers: [], activeFolderId: "a" },
  ]);
  folders.refresh();
  await vi.waitFor(() =>
    expect(foldersActor.snapshot().context.folders.map((shown) => shown.id)).toEqual(
      active.map((shown) => shown.id),
    ),
  );
  await foldersActor.settled();
  render(sharingView(), host);
}

function inviteRows() {
  const rows = host.querySelectorAll<HTMLAnchorElement>("[data-invite-album]");
  return [...rows].map((row) => [row.querySelector("span")?.textContent, row.getAttribute("href")]);
}

function pasteFilled() {
  return host.querySelector("[data-paste]")?.classList.contains("ui-btn-primary") ?? false;
}

function headings() {
  return [...host.querySelectorAll("h2")].map((heading) => heading.textContent?.trim());
}

beforeEach(() => {
  requestReply.value = [undefined, { requests: [] }];
  people.leavePage("f1");
  document.body.append(host);
});

afterEach(() => {
  render(null, host);
  host.remove();
});

test("one row per album you are Admin of, above joining a friend's album", async () => {
  await show([
    album("a"),
    album("b", { role: "member" }),
    album("c"),
    album("d", { archived: true }),
  ]);
  expect(inviteRows()).toEqual([
    ["Album a", "/sharing/a"],
    ["Album c", "/sharing/c"],
  ]);
  expect(headings()).toEqual([copy("sharing.invite_to_your_album"), copy("sharing.join_an_album")]);
});

test("no section when you are Admin of no album", async () => {
  await show([album("b", { role: "reader" })]);
  expect(inviteRows()).toEqual([]);
  expect(headings()).toEqual([copy("sharing.join_an_album")]);
});

test("a tap on a row opens the invite sheet with the People page", async () => {
  await show([album("a")]);
  const row = host.querySelector<HTMLAnchorElement>("[data-invite-album]");
  row?.addEventListener("click", (event) => event.preventDefault());
  row?.click();
  expect(peopleActor.snapshot().context.invitePart).toBe("link");
});

test("Paste is grey while a join request waits, and filled once it is answered", async () => {
  requestReply.value = [
    undefined,
    { requests: [{ folderId: "a", requesterKey: "r1", requestedAt: 1, requesterName: "Bo" }] },
  ];
  await show([album("a")]);
  requests.refresh();
  await vi.waitFor(() =>
    expect(host.querySelector("[data-join-box]")?.hasAttribute("data-request-waits")).toBe(true),
  );
  expect(pasteFilled()).toBe(false);

  requestReply.value = [undefined, { requests: [] }];
  requests.refresh();
  await vi.waitFor(() => expect(pasteFilled()).toBe(true));
});

test("Sharing opened while a request already waits shows Paste grey on first draw", async () => {
  requestReply.value = [
    undefined,
    { requests: [{ folderId: "a", requesterKey: "r1", requestedAt: 1, requesterName: "Bo" }] },
  ];
  requests.refresh();
  await vi.waitFor(() => expect(requestsActor.snapshot().context.requests).toHaveLength(1));
  await show([album("a")]);
  await vi.waitFor(() => expect(host.querySelector("[data-paste]")).not.toBeNull());
  await vi.waitFor(() => expect(pasteFilled()).toBe(false));
});
