// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import { albumHeader } from "./gallery";
import { toast } from "./toast";
import { people, peopleActor } from "../machines/people-machine";
import { friendsActor } from "../machines/friends-machine";
import { foldersActor } from "../machines/folders-machine";
import { gateway } from "../gateway";

vi.mock("./toast", () => ({ toast: vi.fn() }));
vi.mock("../gateway", () => ({
  gateway: {
    list: vi.fn(),
    add: vi.fn(),
    upload: vi.fn(),
    remove: vi.fn(),
    makeMember: vi.fn(),
    requests: vi.fn().mockResolvedValue([null, { requests: [] }]),
  },
}));
const makeMember = vi.mocked(gateway.makeMember);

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
    lastSync: Date.now(),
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
});
afterEach(() => {
  people.close();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("album page: a Viewer asks to add photos", () => {
  test("one card per asker, in member order, each with a secondary button naming them", () => {
    const host = draw();
    expect([...host.querySelectorAll("[data-add-ask]")].map(words)).toEqual([
      "Ben asks to add photos Let Ben add photos",
      "Cy asks to add photos Let Cy add photos",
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
      "Benny asks to add photos Let Benny add photos",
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

  test("one tap lets them, even with the sheet left open, and the buttons wait", async () => {
    let answer!: (r: never) => void;
    makeMember.mockReturnValue(new Promise((r) => (answer = r)) as never);
    people.open();
    const host = draw();
    button(host).click();
    expect(makeMember).toHaveBeenCalledWith("f1", "k1");
    await vi.waitFor(() => expect(button(host, "k2").disabled).toBe(true));
    answer([null, { ok: true }] as never);
    await vi.waitFor(() => expect(peopleActor.snapshot().path[0]).toBe("peopleSheetClosed"));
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
    people.open();
    button(draw()).click();
    await vi.waitFor(() =>
      expect(vi.mocked(toast).mock.calls).toEqual([
        ["Couldn't let Ben add photos to “Summer”. Try again."],
      ]),
    );
  });
});
