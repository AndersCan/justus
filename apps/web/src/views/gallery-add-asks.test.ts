// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import { albumHeader } from "./gallery";
import { toast } from "./toast";
import { people, peopleActor } from "../machines/people-machine";
import { friendsActor } from "../machines/friends-machine";
import { foldersActor } from "../machines/folders-machine";
import { gateway } from "../gateway";
import { open } from "../machines/router-machine";

vi.mock("./toast", () => ({ toast: vi.fn() }));
vi.mock("../gateway", () => ({
  gateway: {
    list: vi.fn(),
    add: vi.fn(),
    upload: vi.fn(),
    remove: vi.fn(),
    makeMember: vi.fn(),
    putAskAway: vi.fn(),
    requests: vi.fn().mockResolvedValue([null, { requests: [] }]),
  },
}));
const makeMember = vi.mocked(gateway.makeMember);
const putAskAway = vi.mocked(gateway.putAskAway);

const album = { id: "f1", name: "Summer", role: "creator", members: 3 };
const status = {
  folder: { id: "f1", role: "creator" },
  members: [
    { key: "k0", name: "Ada", admin: true, connected: true },
    { key: "k1", name: "Ben", viewer: true, askedToAdd: 2, connected: true },
    { key: "k2", name: "Cy", viewer: true, askedToAdd: 1, connected: true },
  ],
};
const draw = (over: { status?: unknown; album?: object } = {}) => {
  const host = document.createElement("div");
  document.body.append(host);
  const shown = { ...album, ...over.album };
  const page = {
    status: over.status ?? status,
    folders: [shown],
    requests: [],
    photos: [],
  };
  render(albumHeader(page as never, shown as never), host);
  return host;
};
const words = (el: Element | null) => el?.textContent?.replace(/\s+/g, " ").trim();
const button = (host: Element, key = "k1") =>
  host.querySelector<HTMLButtonElement>(`[data-let-add="${key}"]`)!;

beforeEach(() => {
  vi.mocked(toast).mockClear();
  makeMember.mockReset().mockResolvedValue([null, { ok: true }] as never);
  putAskAway.mockReset().mockResolvedValue([null, { ok: true }] as never);
});
afterEach(() => {
  people.leavePage("f1");
  open("/");
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("album page: a Viewer asks to add photos and videos", () => {
  test("one card per asker, in member order, each with a secondary button naming them", () => {
    const host = draw();
    expect([...host.querySelectorAll("[data-add-ask]")].map(words)).toEqual([
      "Ben asks to add photos and videos Let Ben add photos and videos Not now",
      "Cy asks to add photos and videos Let Cy add photos and videos Not now",
    ]);
    expect(host.querySelector("[data-add-ask]")?.getAttribute("data-add-ask")).toBe("k1");
    expect(button(host).className).toContain("ui-btn-ghost");
    expect(button(host).disabled).toBe(false);
  });

  test("a saved friend name wins on the card", () => {
    const snap = friendsActor.snapshot();
    vi.spyOn(friendsActor, "snapshot").mockReturnValue({
      ...snap,
      context: { ...snap.context, friends: { idb: "Benny" } },
    } as never);
    const members = [status.members[0], { ...status.members[1], identity: "idb" }];
    expect(words(draw({ status: { ...status, members } }).querySelector("[data-add-ask]"))).toBe(
      "Benny asks to add photos and videos Let Benny add photos and videos Not now",
    );
  });

  test("no list without asks, for a non-Admin, for a removed album, or from another album's status", () => {
    const quiet = { ...status, members: [status.members[0]] };
    const member = { ...status, folder: { id: "f1", role: "member" } };
    const other = { ...status, folder: { id: "f2", role: "creator" } };
    for (const over of [
      { status: quiet },
      { status: member },
      { status: other },
      { album: { notice: { kind: "removed" } } },
    ])
      expect(draw(over).querySelector("[data-add-asks]")).toBeNull();
  });

  test("Not now puts the ask away and says so", async () => {
    draw();
    (document.querySelector('[data-ask-not-now="k1"]') as HTMLButtonElement).click();
    expect(putAskAway).toHaveBeenCalledWith("f1", { memberKey: "k1", askedAt: 2 });
    await vi.waitFor(() =>
      expect(vi.mocked(toast).mock.calls).toEqual([
        ["Ben still can't add to this album. You can change that in People."],
      ]),
    );
  });

  test("while Not now saves, the card's buttons wait", async () => {
    let answer!: (r: never) => void;
    putAskAway.mockReturnValue(new Promise((r) => (answer = r)) as never);
    const host = draw();
    (document.querySelector('[data-ask-not-now="k1"]') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(peopleActor.snapshot().path[0]).toBe("savingChange"));
    expect(button(host, "k2").disabled).toBe(true);
    expect(host.querySelector<HTMLButtonElement>('[data-ask-not-now="k2"]')?.disabled).toBe(true);
    answer([null, { ok: true }] as never);
    await vi.waitFor(() => expect(peopleActor.snapshot().path[0]).toBe("resting"));
  });

  test("a failed Not now says so and the card stays", async () => {
    putAskAway.mockResolvedValue([new Error("disk full"), null] as never);
    const host = draw();
    (document.querySelector('[data-ask-not-now="k1"]') as HTMLButtonElement).click();
    await vi.waitFor(() =>
      expect(vi.mocked(toast).mock.calls).toEqual([["Couldn't answer Ben. Try again."]]),
    );
    expect(host.querySelector('[data-add-ask="k1"]')).not.toBeNull();
  });

  test("one tap lets them, and the buttons wait", async () => {
    let answer!: (r: never) => void;
    makeMember.mockReturnValue(new Promise((r) => (answer = r)) as never);
    const host = draw();
    button(host).click();
    expect(makeMember).toHaveBeenCalledWith("f1", "k1");
    await vi.waitFor(() => expect(button(host, "k2").disabled).toBe(true));
    answer([null, { ok: true }] as never);
    await vi.waitFor(() => expect(peopleActor.snapshot().path[0]).toBe("resting"));
    expect(vi.mocked(toast).mock.calls).toEqual([]);
    expect(button(host).disabled).toBe(false);
  });

  test("a failure says who and which album", async () => {
    const snap = foldersActor.snapshot();
    vi.spyOn(foldersActor, "snapshot").mockReturnValue({
      ...snap,
      context: { ...snap.context, folders: [album] },
    } as never);
    makeMember.mockResolvedValue([new Error("disk full"), null] as never);
    button(draw()).click();
    await vi.waitFor(() =>
      expect(vi.mocked(toast).mock.calls).toEqual([
        ["Couldn't let Ben add photos and videos to “Summer”. Try again."],
      ]),
    );
    expect(peopleActor.snapshot().path[0]).toBe("resting");
  });

  test.each([
    { left: "/sharing/f2", toasts: 1, state: "resting" },
    { left: "/sharing/f1", toasts: 0, state: "changeNotSaved" },
  ])("a failure that comes on $left says so in $toasts toasts", async ({ left, toasts, state }) => {
    let answer!: (r: never) => void;
    makeMember.mockReturnValue(new Promise((r) => (answer = r)) as never);
    open("/sharing/f1");
    people.letViewerAddPhotos("f1", "k1", "Ben");
    open(left);
    answer([new Error("disk full"), null] as never);
    await peopleActor.settled();
    expect(vi.mocked(toast).mock.calls).toHaveLength(toasts);
    expect(peopleActor.snapshot().path[0]).toBe(state);
  });
});
