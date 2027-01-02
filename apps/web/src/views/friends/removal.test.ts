// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { gallery, galleryActor } from "../../machines/gallery-machine";
import { readFriendAlbums, removeFriend, type RemoveFriendOptions } from "./removal";

const hoisted = vi.hoisted(() => ({
  confirmAction: vi.fn(),
  confirmWithCheckbox: vi.fn(),
  folders: vi.fn(),
  list: vi.fn(),
}));
vi.mock("../../gateway", () => ({
  gateway: { folders: hoisted.folders, list: hoisted.list },
}));
vi.mock("../confirm", () => ({
  confirmAction: hoisted.confirmAction,
  confirmWithCheckbox: hoisted.confirmWithCheckbox,
}));

const BEN = "b".repeat(64);
const CY = "c".repeat(64);

const album = (id: string, name: string, keys: [string, string][]) => ({
  id,
  name,
  role: "creator",
  identities: keys.map(([key, identity]) => ({ key, identity })),
});

const summer = { id: "s", name: "Summer", keys: ["bs"] };
const winter = { id: "w", name: "Winter", keys: ["bw"] };

/** Options for removing Ben, with the album read and the removal both recorded. */
function benOptions(
  remove = vi.fn(),
  readAlbums = () => readFriendAlbums(BEN),
): RemoveFriendOptions {
  return { identity: BEN, name: "Ben", remove, readAlbums };
}

beforeEach(() => {
  for (const mock of Object.values(hoisted)) mock.mockReset();
  hoisted.folders.mockResolvedValue([
    null,
    {
      folders: [album("s", "Summer", [["bs", BEN]])],
      archived: [album("w", "Winter", [["bw", BEN]])],
    },
  ]);
  hoisted.list.mockResolvedValue([null, { photos: [] }]);
});

describe("removing a friend who is in no album this phone runs", () => {
  beforeEach(() => {
    hoisted.folders.mockResolvedValue([null, { folders: [], archived: [] }]);
  });

  test("asks in a danger dialog that names the friend, and keeping them removes nothing", async () => {
    hoisted.confirmAction.mockResolvedValue(false);
    const remove = vi.fn();
    await removeFriend(benOptions(remove));
    expect(hoisted.confirmAction.mock.calls[0][0]).toMatchObject({
      title: "Remove Ben from friends?",
      tone: "danger",
    });
    expect(hoisted.confirmWithCheckbox).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  test("a confirmed Remove removes that friend with no albums", async () => {
    hoisted.confirmAction.mockResolvedValue(true);
    const remove = vi.fn();
    await removeFriend(benOptions(remove));
    expect(remove).toHaveBeenCalledWith(BEN);
  });
});

describe("removing a friend who is in albums this phone runs", () => {
  test("the box names the albums, and ticking it passes them to remove", async () => {
    hoisted.confirmWithCheckbox.mockResolvedValue({ ok: true, checked: true });
    const remove = vi.fn();
    await removeFriend(benOptions(remove));
    expect(hoisted.confirmWithCheckbox.mock.calls[0][0]).toMatchObject({
      checkboxLabel: "Also remove Ben from Summer and Winter",
    });
    expect(hoisted.confirmAction).not.toHaveBeenCalled();
    expect(remove.mock.calls).toEqual([[BEN, [summer, winter]]]);
  });

  test("leaving the box unticked removes the friend and no album", async () => {
    hoisted.confirmWithCheckbox.mockResolvedValue({ ok: true, checked: false });
    const remove = vi.fn();
    await removeFriend(benOptions(remove));
    expect(remove.mock.calls).toEqual([[BEN, undefined]]);
  });

  test("Keep in the box removes nothing", async () => {
    hoisted.confirmWithCheckbox.mockResolvedValue({ ok: false, checked: false });
    const remove = vi.fn();
    await removeFriend(benOptions(remove));
    expect(remove).not.toHaveBeenCalled();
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
    gallery.load();
    await galleryActor.settled();
    hoisted.confirmWithCheckbox.mockResolvedValue({ ok: false, checked: false });
    await removeFriend(benOptions());
    expect(hoisted.confirmWithCheckbox.mock.calls[0][0].checkboxHint).toBe(
      "Ben's phone keeps what it has. What Ben added leaves those albums. Summer: 1 photo may be only on Ben's phone, and gone for everyone else after this.",
    );
  });

  test("the box hint says album or albums to match the box", async () => {
    hoisted.confirmWithCheckbox.mockResolvedValue({ ok: false, checked: false });
    await removeFriend(benOptions());
    expect(hoisted.confirmWithCheckbox.mock.calls[0][0].checkboxHint).toContain(
      "leaves those albums.",
    );
    hoisted.folders.mockResolvedValue([
      null,
      { folders: [album("s", "Summer", [["bs", BEN]])], archived: [] },
    ]);
    await removeFriend(benOptions());
    expect(hoisted.confirmWithCheckbox.mock.calls[1][0].checkboxHint).toContain(
      "leaves that album.",
    );
  });

  test("two removals while the albums are read open one dialog", async () => {
    const answers: ((value: unknown) => void)[] = [];
    hoisted.folders.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    hoisted.confirmAction.mockResolvedValue(false);
    const options = benOptions(vi.fn(), () => readFriendAlbums(BEN));
    const first = removeFriend(options);
    void removeFriend(options);
    answers[0]([null, { folders: [], archived: [] }]);
    await first;
    expect(hoisted.confirmAction).toHaveBeenCalledTimes(1);
  });

  test("an identity saved in capitals matches its albums", async () => {
    expect(await readFriendAlbums(BEN.toUpperCase())).toEqual([summer, winter]);
  });
});

describe("removing a friend when the albums cannot be read", () => {
  test("asks the plain dialog and offers no album box", async () => {
    hoisted.folders.mockResolvedValue([new Error("offline"), undefined]);
    hoisted.confirmAction.mockResolvedValue(true);
    const remove = vi.fn();
    await removeFriend(benOptions(remove));
    expect(hoisted.confirmWithCheckbox).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledWith(BEN);
  });

  test("albums with only Cy in them are not Ben's", async () => {
    hoisted.folders.mockResolvedValue([
      null,
      { folders: [album("s", "Summer", [["cs", CY]])], archived: [] },
    ]);
    expect(await readFriendAlbums(BEN)).toEqual([]);
  });
});

describe("the question names the friend by their ID too", () => {
  test("with no album, the ID of the friend is asked about", async () => {
    hoisted.folders.mockResolvedValue([null, { folders: [], archived: [] }]);
    hoisted.confirmAction.mockResolvedValue(false);
    await removeFriend(benOptions());
    expect(hoisted.confirmAction.mock.calls[0][0]).toMatchObject({
      about: [{ identity: BEN, name: "Ben" }],
    });
  });

  test("with an album, the ID of the friend is asked about too", async () => {
    hoisted.confirmWithCheckbox.mockResolvedValue({ ok: false, checked: false });
    await removeFriend(benOptions());
    expect(hoisted.confirmWithCheckbox.mock.calls[0][0]).toMatchObject({
      about: [{ identity: BEN, name: "Ben" }],
    });
  });
});
