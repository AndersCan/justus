// @vitest-environment happy-dom
import { beforeEach, expect, test, vi } from "vite-plus/test";
import { buildInviteLink } from "../../utils/invite-link";

const calls = vi.hoisted(() => ({ folders: vi.fn(), ask: vi.fn() }));
vi.mock("../../gateway", () => ({
  gateway: {
    folders: calls.folders,
    ask: calls.ask,
    linkTurnedOff: async () => [null, { turnedOff: false }],
    friends: { list: async () => [null, { friends: [] }] },
  },
}));

const CODE = "a".repeat(64);
const OWNER = "b".repeat(64);
const LINK = buildInviteLink({ code: CODE, owner: OWNER, album: "Garden", ownerName: "Tom" });
const NO_ALBUMS = { folders: [], archived: [], deleted: [], asks: [], offers: [] };

/** The app as it starts: the link is there before the album list is. */
async function startWithLink() {
  let answer: (outcome: unknown) => void = () => {};
  calls.folders.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  const { openLinkFromOutside } = await import("../friend-link/friend-links");
  const { join, joinActor, joinViewOf } = await import("./join-request");
  const { folders, foldersActor } = await import("../folders-machine");
  openLinkFromOutside(LINK);
  folders.refresh();
  async function listAnswers(outcome: unknown) {
    answer(outcome);
    await foldersActor.settled();
    await joinActor.settled();
  }
  return { join, joinActor, listAnswers, state: () => joinViewOf(joinActor.snapshot()).state };
}

const albumOf = (role: string) => ({ id: "f1", name: "Garden", role, invite: { code: CODE } });

beforeEach(() => {
  vi.resetModules();
  calls.folders.mockReset();
  calls.ask.mockReset();
  window.history.replaceState({}, "", "/join");
});

test.each(["member", "creator"])(
  "a link that starts the app opens the album when this phone is its %s",
  async (role) => {
    const app = await startWithLink();
    await app.joinActor.settled();
    expect(app.state()).toBe("noInviteOpen");
    await app.listAnswers([null, { ...NO_ALBUMS, folders: [albumOf(role)] }]);
    expect(app.state()).toBe("alreadyInAlbum");
    expect(location.pathname).toBe("/albums/f1");
  },
);

test("a link that starts the app opens an archived album too", async () => {
  const app = await startWithLink();
  await app.listAnswers([null, { ...NO_ALBUMS, archived: [albumOf("member")] }]);
  expect(location.pathname).toBe("/albums/f1");
});

test("a link that starts the app shows the request that already waits", async () => {
  const app = await startWithLink();
  const ask = { code: CODE, owner: OWNER, status: "waiting", albumName: "", ownerName: "" };
  await app.listAnswers([null, { ...NO_ALBUMS, asks: [ask] }]);
  expect(app.state()).toBe("waitingForAdminToAccept");
});

test("a link that starts the app asks to join an album this phone does not have", async () => {
  const app = await startWithLink();
  await app.listAnswers([null, NO_ALBUMS]);
  expect(app.state()).toBe("decidingToAsk");
});

test("an album list that does not load keeps the link, and Join opens an album this phone has", async () => {
  const app = await startWithLink();
  await app.listAnswers([{ message: "no answer" }, null]);
  expect(app.state()).toBe("decidingToAsk");
  calls.folders.mockResolvedValue([null, { ...NO_ALBUMS, folders: [albumOf("member")] }]);
  const refused = {
    code: "justus.photos/already-enrolled",
    message: "You already have this album",
  };
  calls.ask.mockResolvedValue([refused, null]);
  app.join.askToJoin({ keepAll: false });
  await vi.waitFor(() => expect(location.pathname).toBe("/albums/f1"));
  expect(app.state()).toBe("alreadyInAlbum");
});
