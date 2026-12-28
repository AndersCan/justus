// @vitest-environment happy-dom
import { render } from "lit-html";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

const BEN = "b".repeat(64);
const CY = "c".repeat(64);

const hoisted = vi.hoisted(() => ({
  confirmAction: vi.fn(),
  confirmWithCheckbox: vi.fn(),
  toast: vi.fn(),
  folders: vi.fn(),
  removeMember: vi.fn(),
  list: vi.fn(),
  met: vi.fn(),
}));
vi.mock("../gateway", () => ({
  gateway: {
    list: hoisted.list,
    folders: hoisted.folders,
    removeMember: hoisted.removeMember,
    friends: {
      list: async () => [
        null,
        {
          friends: [
            { identity: "b".repeat(64), name: "Ben" },
            { identity: "c".repeat(64), name: "Cy" },
          ],
        },
      ],
      words: async () => [null, {}],
      met: hoisted.met,
      remove: async () => [null, { removed: true }],
    },
  },
}));
vi.mock("./confirm", () => ({
  confirmAction: hoisted.confirmAction,
  confirmWithCheckbox: hoisted.confirmWithCheckbox,
}));
vi.mock("./toast", () => ({ toast: hoisted.toast }));

const album = (id: string, name: string, keys: [string, string][]) => ({
  id,
  name,
  role: "creator",
  identities: keys.map(([key, identity]) => ({ key, identity })),
});

async function mount() {
  vi.resetModules();
  const { friendsSection } = await import("./settings");
  const { friendsActor } = await import("../machines/friends-machine");
  const host = document.createElement("div");
  render(friendsSection(), host);
  await friendsActor.settled();
  const button = (label: string) =>
    host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  return { host, button };
}

describe("Settings › Friends, wired to the app", () => {
  beforeEach(() => {
    for (const mock of Object.values(hoisted)) mock.mockReset();
    hoisted.folders.mockResolvedValue([
      null,
      {
        folders: [
          album("s", "Summer", [
            ["bs", BEN],
            ["cs", CY],
          ]),
        ],
        archived: [album("w", "Winter", [["bw", BEN]])],
      },
    ]);
    hoisted.confirmWithCheckbox.mockResolvedValue({ ok: true, checked: true });
    hoisted.confirmAction.mockResolvedValue(true);
    hoisted.removeMember.mockResolvedValue([null, { ok: true }]);
    hoisted.list.mockResolvedValue([null, { photos: [] }]);
  });

  test("on a new phone it says which friend needs the friend link, once the albums are read", async () => {
    const summer = { ...album("s", "Summer", [["cs", CY]]), members: 2 };
    hoisted.folders.mockResolvedValue([null, { folders: [summer] }]);
    hoisted.met.mockResolvedValue([null, { identities: [] }]);
    const { host } = await mount();
    const { friends } = await import("../machines/friends-machine");
    const { folders, foldersActor } = await import("../machines/folders-machine");
    const lines = () => {
      return [...host.querySelectorAll("[data-out-of-reach]")].map((line) =>
        line.textContent?.trim(),
      );
    };
    await friends.readMet();
    expect(lines()).toEqual([]);
    folders.refresh();
    await foldersActor.settled();
    expect(lines()).toEqual(["Ben needs your friend link to get album invites."]);
  });

  test("the box names the album that loses originals with Ben", async () => {
    const ben = { key: "bs", name: "Ben" };
    const nobody = { others: [], quiet: [], unsure: [], waiting: [], previews: [], former: [] };
    const photo = {
      id: "p",
      folderId: "s",
      addedAt: 1,
      member: { key: "me", name: "Ada" },
      original: { v: 1, format: "heic", bytes: 5, hdr: "no" },
      holders: { kind: "inAlbum", here: false, ...nobody, others: [ben] },
    };
    hoisted.list.mockResolvedValue([null, { photos: [photo] }]);
    const { button } = await mount();
    const { gallery, galleryActor } = await import("../machines/gallery-machine");
    gallery.load();
    await galleryActor.settled();
    button("Remove Ben from friends").click();
    await vi.waitFor(() => expect(hoisted.confirmWithCheckbox).toHaveBeenCalled());
    expect(hoisted.confirmWithCheckbox.mock.calls[0][0].checkboxHint).toBe(
      "Ben's phone keeps what it has. What Ben added leaves those albums. Summer: 1 photo may be only on Ben's phone, and gone for everyone else after this.",
    );
  });

  test("ticked: Ben leaves each album, an archived one too, and the toast names them", async () => {
    const { button } = await mount();
    button("Remove Ben from friends").click();
    await vi.waitFor(() =>
      expect(hoisted.toast).toHaveBeenCalledWith(
        "Removed Ben from friends and from Summer and Winter.",
      ),
    );
    expect(hoisted.removeMember.mock.calls).toEqual([
      ["s", "bs"],
      ["w", "bw"],
    ]);
  });

  test("an identity saved in capitals matches", async () => {
    const { albumsWithFriend } = await import("../utils/friend-albums");
    const albums = [album("s", "Summer", [["bs", BEN]])] as never;
    expect(albumsWithFriend({ albums, identity: BEN.toUpperCase() })).toHaveLength(1);
  });

  test("Cy's buttons wait while Ben is taken out of the albums", async () => {
    let finish: (value: unknown) => void = () => {};
    hoisted.removeMember.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    const { host, button } = await mount();
    button("Remove Ben from friends").click();
    await vi.waitFor(() => expect(host.textContent).toContain("Removing Ben from"));
    const buttons = [...host.querySelectorAll<HTMLButtonElement>("li button")];
    expect(buttons).toHaveLength(2);
    expect(buttons.every((one) => one.disabled)).toBe(true);
    finish([null, {}]);
  });

  test("two taps while the albums are read open one dialog", async () => {
    let answer: (value: unknown) => void = () => {};
    hoisted.folders.mockImplementation(
      () =>
        new Promise((resolve) => {
          const earlier = answer;
          answer = (value) => {
            earlier(value);
            resolve(value);
          };
        }),
    );
    hoisted.confirmAction.mockResolvedValue(false);
    const { button } = await mount();
    button("Remove Ben from friends").click();
    button("Remove Ben from friends").click();
    answer([null, { folders: [], archived: [] }]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(hoisted.confirmAction).toHaveBeenCalledTimes(1);
  });

  test("the box hint says album or albums to match the box", async () => {
    hoisted.confirmWithCheckbox.mockResolvedValue({ ok: false, checked: false });
    const { button } = await mount();
    button("Remove Ben from friends").click();
    await vi.waitFor(() => expect(hoisted.confirmWithCheckbox).toHaveBeenCalledTimes(1));
    expect(hoisted.confirmWithCheckbox.mock.calls[0][0].checkboxHint).toContain(
      "leaves those albums.",
    );
    hoisted.folders.mockResolvedValue([
      null,
      { folders: [album("s", "Summer", [["bs", BEN]])], archived: [] },
    ]);
    button("Remove Ben from friends").click();
    await vi.waitFor(() => expect(hoisted.confirmWithCheckbox).toHaveBeenCalledTimes(2));
    expect(hoisted.confirmWithCheckbox.mock.calls[1][0].checkboxHint).toContain(
      "leaves that album.",
    );
  });
});
