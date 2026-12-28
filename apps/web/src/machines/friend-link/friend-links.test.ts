// @vitest-environment happy-dom
import { beforeEach, expect, test, vi } from "vite-plus/test";

const LINK = { secret: "5e".repeat(32), owner: "0a".repeat(32), name: "Anders" };
const BEN = { identity: "62".repeat(32), name: "Ben" };
const EVA = { identity: "63".repeat(32), name: "Eva" };

/** The backend of one phone. The list answers at once, the links only when the albums are open. */
const backend = vi.hoisted(() => ({
  friends: [] as { identity: string; name: string }[],
  accepted: [] as unknown[],
  came: [] as unknown[],
  albumsOpen: Promise.resolve(),
  isDiskFull: false,
  toasts: [] as string[],
}));

vi.mock("../../views/toast", async (original) => ({
  ...(await original<typeof import("../../views/toast")>()),
  toast: (text: string) => backend.toasts.push(text),
}));

vi.mock("../../gateway", () => {
  /** What holds when it is asked, told once the albums are open. */
  async function onceOpen(answer: unknown): Promise<[null, unknown]> {
    await backend.albumsOpen;
    return [null, answer];
  }
  function saved(answer: unknown): Promise<[unknown, unknown]> {
    const error = { code: "justus.friends/write-failed", message: "disk full" };
    return Promise.resolve(backend.isDiskFull ? [error, null] : [null, answer]);
  }
  return {
    gateway: {
      friends: {
        list: () => Promise.resolve([null, { friends: backend.friends }]),
        words: () => Promise.resolve([null, {}]),
        acceptedLinks: () => onceOpen({ accepted: backend.accepted }),
        newcomers: () => onceOpen({ friends: backend.came }),
        newcomerSeen: () => Promise.resolve([null, {}]),
        acceptLink: () => saved({ accepted: backend.accepted }),
        forgetAccept: () => saved({}),
        remove(identity: string) {
          backend.friends = backend.friends.filter((each) => each.identity !== identity);
          return Promise.resolve([null, {}]);
        },
      },
    },
  };
});

const { answerFriendLink, answerFriendLinkActor, readFriendLinks, shareFriendLink, ...links } =
  await import("./friend-links");
const { friends, friendsActor } = await import("../friends-machine");

links.startFriendLinks();

beforeEach(async () => {
  Object.assign(backend, { friends: [], accepted: [], came: [], isDiskFull: false, toasts: [] });
  backend.albumsOpen = Promise.resolve();
  await readFriendLinks();
  await friendsActor.settled();
});

/** The albums are still opening, until the returned function is called. */
function startOpeningAlbums(): () => void {
  let open = () => {};
  backend.albumsOpen = new Promise((resolve) => {
    open = resolve;
  });
  return open;
}

function savedNames(): string[] {
  return Object.values(friendsActor.snapshot().context.friends);
}

test("a friend removed while the albums open stays removed", async () => {
  backend.friends = [BEN, EVA];
  await readFriendLinks();
  expect(savedNames()).toEqual(["Ben", "Eva"]);
  const open = startOpeningAlbums();
  const read = readFriendLinks();
  // The list has answered by now.
  await new Promise((resolve) => setTimeout(resolve, 0));
  friends.remove(EVA.identity);
  await friendsActor.settled();
  open();
  await read;
  expect(savedNames()).toEqual(["Ben"]);
});

test("only the last read counts", async () => {
  const open = startOpeningAlbums();
  backend.accepted = [{ ...LINK, state: "waiting" }];
  const early = readFriendLinks();
  backend.albumsOpen = Promise.resolve();
  backend.accepted = [];
  await readFriendLinks();
  open();
  await early;
  expect(answerFriendLinkActor.snapshot().context.accepted).toEqual([]);
});

test("a new friend whose sheet was closed isn't shown again by an earlier read, and the next one is", async () => {
  backend.came = [BEN];
  await readFriendLinks();
  const open = startOpeningAlbums();
  backend.came = [BEN, EVA];
  const read = readFriendLinks();
  shareFriendLink.close();
  open();
  await read;
  expect(links.shareFriendLinkActor.snapshot().payload).toEqual(EVA);
  shareFriendLink.close();
});

test("an accept that was taken back isn't shown again by an earlier read", async () => {
  backend.accepted = [{ ...LINK, state: "waiting" }];
  await readFriendLinks();
  const open = startOpeningAlbums();
  const read = readFriendLinks();
  answerFriendLink.takeBack(LINK.secret);
  open();
  await read;
  expect(answerFriendLinkActor.snapshot().context.accepted).toEqual([]);
});

test("a wait that couldn't be stopped is said, and shows again", async () => {
  backend.accepted = [{ ...LINK, state: "waiting" }];
  await readFriendLinks();
  backend.isDiskFull = true;
  answerFriendLink.takeBack(LINK.secret);
  await vi.waitFor(() => {
    expect(backend.toasts).toEqual(["Couldn't stop waiting for Anders. Try again."]);
  });
  await vi.waitFor(() => {
    expect(answerFriendLinkActor.snapshot().context.accepted).toEqual(backend.accepted);
  });
});

test("an answer that was seen stays closed when the disk is full", async () => {
  backend.accepted = [{ ...LINK, state: "friends" }];
  await readFriendLinks();
  expect(answerFriendLinkActor.state.name).toBe("becameFriends");
  backend.isDiskFull = true;
  answerFriendLink.close();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(answerFriendLinkActor.state.name).toBe("noFriendLinkOpen");
  expect(backend.toasts).toEqual([]);
});

/** The disk is full, so Accept says that it was not saved, and the person closes the sheet. */
async function giveUpAccept(): Promise<void> {
  backend.isDiskFull = true;
  answerFriendLink.follow(LINK);
  answerFriendLink.accept();
  await answerFriendLinkActor.settled();
  expect(answerFriendLinkActor.state.name).toBe("acceptNotSaved");
  answerFriendLink.close();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

test("an accept that was given up but goes on waiting is said, and shows again", async () => {
  backend.accepted = [{ ...LINK, state: "waiting" }];
  await giveUpAccept();
  expect(backend.toasts).toEqual(["Couldn't stop waiting for Anders. Try again."]);
  expect(answerFriendLinkActor.snapshot().context.accepted).toEqual(backend.accepted);
});

test("an accept that was given up and never saved says nothing more", async () => {
  await giveUpAccept();
  expect(backend.toasts).toEqual([]);
});
