// @vitest-environment happy-dom
import { type AcceptedFriendLink, friendLinkOwnerText } from "@justus/core";
import { html, render } from "lit-html";
import { createHash } from "node:crypto";
import { beforeEach, expect, test, vi } from "vite-plus/test";

const LINK = { secret: "5e".repeat(32), owner: "0a".repeat(32), name: "Anders" };
const ANDERS = "a1".repeat(32);
const BEN = { identity: "62".repeat(32), name: "Ben" };

/** The backend of one phone, as far as friend links go. */
const backend = vi.hoisted(() => ({
  met: [] as string[],
  accepted: [] as unknown[],
  came: [] as unknown[],
  full: undefined as string | undefined,
  calls: [] as unknown[][],
  blocked: [] as { identity: string; name: string; otherPhones?: string[] }[],
  refuse: undefined as string | undefined,
}));

function done(name: string, ...args: unknown[]) {
  backend.calls.push([name, ...args]);
  return Promise.resolve([null, {}]);
}

vi.mock("../gateway", () => ({
  gateway: {
    blocks: {
      list: () => Promise.resolve([null, { blocked: backend.blocked }]),
      remove: () => Promise.resolve([null, {}]),
    },
    friends: {
      list: () => Promise.resolve([null, { friends: [BEN] }]),
      link: () => Promise.resolve([null, { link: LINK, full: backend.full }]),
      words: (identity: string) =>
        Promise.resolve([null, { words: { theirs: `words of ${identity}`, yours: "" } }]),
      met: () => Promise.resolve([null, { identities: backend.met }]),
      acceptLink: () =>
        backend.refuse === undefined
          ? Promise.resolve([null, { accepted: backend.accepted }])
          : Promise.resolve([{ code: backend.refuse }, null]),
      acceptedLinks: () => Promise.resolve([null, { accepted: backend.accepted }]),
      newcomers: () => Promise.resolve([null, { friends: backend.came, full: backend.full }]),
      newcomerSeen: (identity: string) => done("newcomerSeen", identity),
      forgetAccept: (secret: string) => done("forgetAccept", secret),
      remove: (identity: string) => done("remove", identity),
    },
  },
}));

const { addFriendRows, friendLinkSheets } = await import("./friend-link-sheet");
const {
  answerFriendLinkActor,
  openLinkFromOutside,
  readFriendLinks,
  shareFriendLinkActor,
  startFriendLinks,
} = await import("../machines/friend-link/friend-links");
const { blocks, blocksActor } = await import("../machines/blocks-machine");
const { buildFriendLink } = await import("../utils/friend-link");
const { ownComputersActor } = await import("../machines/own-computer/own-computers");
const { computersRead } = await import("../machines/own-computer/own-computers-machine");

startFriendLinks();
render(html`${addFriendRows({ isMain: true })} ${friendLinkSheets()}`, document.body);

beforeEach(() => {
  backend.calls.length = 0;
});

async function settled(): Promise<void> {
  await vi.waitFor(() => shareFriendLinkActor.settled());
  await answerFriendLinkActor.settled();
}

function title(): string | undefined {
  return document.querySelector("dialog h3")?.textContent?.trim();
}

function tap(label: string): void {
  const all = [...document.querySelectorAll("button")];
  const button = all.findLast((each) => each.textContent?.trim() === label);
  if (button === undefined) throw new Error(`no button ${label}`);
  button.click();
}

/** What a link says of the person who made it. */
function ownerOf(identity: string): string {
  const text = friendLinkOwnerText({ secret: LINK.secret, identity });
  return createHash("sha256").update(text).digest("hex");
}

function acceptedAs(state: AcceptedFriendLink["state"]): AcceptedFriendLink[] {
  return [{ ...LINK, state }];
}

test("Add a friend shows the link as a QR code, and Close puts it away", async () => {
  tap("Add a friend");
  await settled();
  expect(document.querySelector("dialog svg")?.getAttribute("aria-label")).toBe(
    "QR code for your friend link",
  );
  tap("Close");
  expect(title()).toBeUndefined();
});

test("somebody who came is shown with their ID, and can be removed", async () => {
  backend.came = [BEN];
  await readFriendLinks();
  await settled();
  expect(title()).toBe("Ben is your friend");
  expect(document.querySelector("[data-friend-words]")?.textContent).toBe(
    `words of ${BEN.identity}`,
  );
  backend.came = [];
  tap("Remove Ben");
  expect(document.querySelector("wa-dialog h3")?.textContent).toBe("Remove Ben from friends?");
  expect(
    document.querySelector("wa-dialog [data-asked-about]"),
    "the question names Ben's ID",
  ).not.toBeNull();
  expect(backend.calls, "nobody is removed before the answer").toEqual([]);
  tap("Remove");
  document.querySelector("wa-dialog")?.dispatchEvent(new Event("wa-after-hide"));
  await vi.waitFor(() => expect(title()).toBeUndefined());
  expect(backend.calls).toEqual([["remove", BEN.identity]]);
  expect(title()).toBeUndefined();
});

test("an opened link is accepted, waits in the friends list, and ends as friends", async () => {
  backend.accepted = acceptedAs("waiting");
  openLinkFromOutside(buildFriendLink(LINK));
  expect(title()).toBe("Anders wants to be friends");
  await settled();
  expect(document.querySelector("[data-friend-words]"), "nothing proves an ID yet").toBeNull();
  tap("Accept");
  await settled();
  expect(title()).toBe("Waiting for Anders");
  tap("Keep waiting");
  expect(document.querySelector("[data-friend-waiting]")?.textContent).toContain(
    "Waiting for Anders",
  );
  backend.accepted = [{ ...LINK, state: "friends", identity: ANDERS }];
  await readFriendLinks();
  await settled();
  expect(title()).toBe("You and Anders are friends");
  expect(document.querySelector("[data-friend-words]")?.textContent).toBe(`words of ${ANDERS}`);
  tap("Close");
  expect(backend.calls).toEqual([["forgetAccept", LINK.secret]]);
});

test("a link that was renewed says so and whom to ask", async () => {
  backend.accepted = acceptedAs("linkOff");
  await readFriendLinks();
  expect(title()).toBe("This friend link no longer works.");
  expect(document.querySelector("dialog")?.textContent).toContain("Ask Anders for a new one.");
  tap("Close");
});

test("a link of somebody who is blocked says so", async () => {
  backend.accepted = acceptedAs("blocked");
  await readFriendLinks();
  expect(title()).toBe("You blocked Anders.");
  tap("Close");
});

test("a new link of somebody who is blocked says so when it opens, with no Accept", async () => {
  backend.accepted = [];
  for (const phones of [
    { identity: ANDERS },
    { identity: "a0".repeat(32), otherPhones: [ANDERS] },
  ]) {
    backend.blocked = [{ name: "Anders", ...phones }];
    // The list is still being read, as when the link starts the app.
    blocks.refresh();
    openLinkFromOutside(buildFriendLink({ ...LINK, owner: ownerOf(ANDERS) }));
    await vi.waitFor(() => expect(title()).toBe("You blocked Anders."));
    const sheet = document.querySelector("dialog")?.textContent;
    expect(sheet).toContain("Unblock them, then open the link again.");
    expect(sheet).not.toContain("Accept");
    tap("Close");
  }
  openLinkFromOutside(buildFriendLink({ ...LINK, owner: ownerOf(ANDERS) }));
  await vi.waitFor(() => expect(title()).toBe("You blocked Anders."));
  tap("Open Settings");
  expect(title()).toBeUndefined();
  expect(location.pathname).toBe("/settings");

  // Unblocked, as the sheet says: the link on their other phone asks now.
  blocks.unblock("a0".repeat(32));
  await blocksActor.settled();
  openLinkFromOutside(buildFriendLink({ ...LINK, owner: ownerOf(ANDERS) }));
  await settled();
  expect(title()).toBe("Anders wants to be friends");
  tap("Decline");
  backend.blocked = [];
});

test("each of several answers shows in its turn, with that friend's own ID", async () => {
  const kari = { secret: "5f".repeat(32), owner: "0b".repeat(32), name: "Kari" };
  const cyrus = { secret: "60".repeat(32), owner: "0c".repeat(32), name: "Cyrus" };
  backend.accepted = [
    ...acceptedAs("linkOff"),
    { ...kari, state: "friends", identity: "k1" },
    { ...cyrus, state: "friends", identity: "c1" },
  ];
  await readFriendLinks();
  expect(title()).toBe("This friend link no longer works.");
  for (const [name, identity] of [
    ["Kari", "k1"],
    ["Cyrus", "c1"],
  ]) {
    tap("Close");
    await settled();
    expect(title()).toBe(`You and ${name} are friends`);
    expect(document.querySelector("[data-friend-words]")?.textContent).toBe(`words of ${identity}`);
  }
  tap("Close");
  expect(title()).toBeUndefined();
});

test("a full link and a full friends list say so where the link was, and where somebody came", async () => {
  backend.full = "link";
  backend.came = [BEN];
  backend.accepted = [];
  await readFriendLinks();
  await settled();
  const isFull = "This link is full. Make a new one.";
  expect(document.querySelector("dialog")?.textContent).toContain(isFull);
  tap("Close");
  tap("Add a friend");
  await settled();
  expect(document.querySelector("dialog")?.textContent).toContain(isFull);
  expect(document.querySelector("dialog svg")).toBeNull();
  expect(document.querySelector("[data-new-friend-link]")).not.toBeNull();
  tap("Close");
  backend.full = "friends";
  tap("Add a friend");
  await settled();
  expect(document.querySelector("dialog")?.textContent).toContain("Your friends list is full.");
  expect(document.querySelector("[data-new-friend-link]")).toBeNull();
  tap("Close");
  backend.full = undefined;
});

test("the link of somebody who is a friend already says so", async () => {
  Object.assign(backend, { accepted: [], came: [], met: [BEN.identity] });
  await readFriendLinks();
  const { secret } = LINK;
  openLinkFromOutside(buildFriendLink({ secret, owner: ownerOf(BEN.identity), name: "Ben" }));
  await vi.waitFor(() => expect(title()).toBe("You and Ben are friends"));
  tap("Close");
  await settled();
  expect(title()).toBeUndefined();
  expect(backend.calls, "their phone may still have to hear of it").toEqual([]);
  openLinkFromOutside(buildFriendLink(LINK));
  await settled();
  expect(title(), "somebody else's link still asks").toBe("Anders wants to be friends");
  tap("Decline");
});

test("on somebody's computer there is no Add a friend, and there is one again once it is not", async () => {
  const owned = { identity: ANDERS, name: "Anders", isShutOut: false };
  ownComputersActor.send(
    computersRead.create({ summary: { computers: [], isComputer: true, owner: owned } }),
  );
  await vi.waitFor(() => expect(document.querySelector("[data-add-friend]")).toBeNull());
  ownComputersActor.send(computersRead.create({ summary: { computers: [], isComputer: false } }));
  await vi.waitFor(() => expect(document.querySelector("[data-add-friend]")).not.toBeNull());
});

test("a computer of somebody that is opened a link says so, with no Try again", async () => {
  backend.accepted = acceptedAs("waiting");
  backend.refuse = "justus.friends/not-their-phone";
  openLinkFromOutside(buildFriendLink(LINK));
  await settled();
  tap("Accept");
  await settled();
  expect(document.querySelector("dialog [role='alert']")?.textContent).toBe(
    "Open this link on your phone.",
  );
  const labels = [...document.querySelectorAll("button")].map((each) => each.textContent?.trim());
  expect(labels).not.toContain("Try again");
  backend.refuse = undefined;
  tap("Close");
  expect(backend.calls).toEqual([]);
});

test("a friend link opened on somebody's computer offers no Accept, only the way on", async () => {
  const owner = { identity: ANDERS, name: "Anders", isShutOut: false };
  ownComputersActor.send(
    computersRead.create({ summary: { computers: [], isComputer: true, owner } }),
  );
  openLinkFromOutside(buildFriendLink(LINK));
  await vi.waitFor(() =>
    expect(document.querySelector("dialog [role='alert']")?.textContent).toBe(
      "Open this link on your phone.",
    ),
  );
  const labels = [...document.querySelectorAll("dialog button")].map((each) =>
    each.textContent?.trim(),
  );
  expect(labels).toEqual(["Close"]);
  tap("Close");
  expect(title()).toBeUndefined();
  ownComputersActor.send(computersRead.create({ summary: { computers: [], isComputer: false } }));
});
