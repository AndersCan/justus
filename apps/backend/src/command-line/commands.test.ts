import type { ComputerActivity, ComputersSummary } from "@justus/core";
import { expect, test } from "vite-plus/test";
import { type CommandPorts, createCommands } from "./commands";
import type { SavedAlbum } from "./saved-albums";

const ANDERS = { identity: "a".repeat(64), name: "Anders", isShutOut: false };
const CODE = {
  secret: "5".repeat(64),
  computer: "c".repeat(64),
  name: "Home Mac",
  endsAt: Date.UTC(2027, 0, 27, 12, 15),
};

/** This computer's own identity: nothing above is its own. */
const OWN = "b".repeat(64);

const NEEDS_SCREEN =
  "To get the albums on a new phone or to start over, open Justus here. That needs a screen.";

interface AlbumFacts extends Partial<SavedAlbum> {
  name: string;
}

function album(facts: AlbumFacts): SavedAlbum {
  return { id: facts.name.toLowerCase(), photos: 1, left: 0, isFull: false, ...facts };
}

interface SetUp {
  summary?: Partial<ComputersSummary>;
  albums?: SavedAlbum[];
  hasWindow?: boolean;
  isPersonConnected?: boolean;
  isClosing?: boolean;
  activity?: ComputerActivity;
  /** Until the store has read its identity, nothing says what this computer is known by. */
  unknownIdentity?: boolean;
}

function setUp(options: SetUp = {}) {
  const {
    albums = [],
    hasWindow = false,
    isPersonConnected = false,
    isClosing = false,
    unknownIdentity = false,
  } = options;
  let summary: ComputersSummary = { isComputer: true, computers: [], ...options.summary };
  const listeners = new Set<() => void>();
  const said: string[] = [];
  const gone: (() => void)[] = [];
  let wayGiven = 0;

  function change(next: Partial<ComputersSummary>): void {
    summary = { ...summary, ...next };
    for (const listener of [...listeners]) listener();
  }

  const ports: CommandPorts = {
    version: "2.0.0",
    hasWindow,
    folder: "/home/ada/justus",
    computers: () =>
      Promise.resolve({
        read: () => summary,
        showCode() {
          change({ code: CODE });
          return undefined;
        },
        hideCode: () => change({ code: undefined }),
      }),
    savedAlbums: () => Promise.resolve({ albums, isPersonConnected }),
    activity: () => Promise.resolve(options.activity),
    freeBytes: () => 1000,
    onComputersChanged(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    isClosing: () => isClosing,
    giveWay: () => (wayGiven += 1),
    ownIdentity: () => (unknownIdentity ? undefined : OWN),
    // Each identity has its own words, so that a mix-up of two identities fails.
    idOf: (identity) => `words of ${identity[0]}`,
  };
  const run = createCommands(ports);
  return {
    said,
    change,
    leave: () => gone.forEach((listener) => listener()),
    summary: () => summary,
    listeners: () => listeners.size,
    wayGiven: () => wayGiven,
    ask(words: string, { isTerminal = false } = {}) {
      const client = {
        say: (line: string) => said.push(line),
        onGone: (listener: () => void) => gone.push(listener),
      };
      return run({ args: words.split(" "), client, isTerminal, program: "bin/justus" });
    },
  };
}

/** Until the code shows and the command waits. */
async function codeShows({ listeners }: ReturnType<typeof setUp>): Promise<void> {
  await expect.poll(listeners).toBe(1);
}

test("status says whose computer it is and what is left to save", async () => {
  const albums = [album({ name: "Cabin", photos: 120, left: 3 }), album({ name: "Trip" })];
  const summary = { owner: ANDERS, deletedPhotos: 2 };
  const justus = setUp({ summary, albums, isPersonConnected: true });
  expect(await justus.ask("status")).toBe(0);
  expect(justus.said).toEqual([
    "Justus 2.0.0 is running without a window.",
    "This computer's ID: words of b",
    "This is Anders's computer. It saves every album Anders is in.",
    "Anders's ID: words of a",
    "Anders's phone is connected.",
    "2 albums, 121 photos.",
    "3 photos left to save.",
    "2 deleted photos, each kept here for 30 days after it was deleted.",
    NEEDS_SCREEN,
  ]);
});

test("status says when everything is saved, and when the computer is full", async () => {
  const done = setUp({ summary: { owner: ANDERS }, albums: [album({ name: "Trip" })] });
  await done.ask("status");
  expect(done.said.slice(4)).toEqual([
    "Anders's phone isn't connected.",
    "1 album, 1 photo.",
    "Had everything when last connected.",
    NEEDS_SCREEN,
  ]);

  const albums = [
    album({ name: "A", left: 1, isFull: true }),
    album({ name: "B", left: "unread" }),
  ];
  const full = setUp({ summary: { owner: ANDERS }, albums });
  await full.ask("status");
  expect(full.said.slice(6)).toEqual([
    "1 photo left to save.",
    "1 album left to save.",
    "This computer is full. Free up space to save the rest.",
    NEEDS_SCREEN,
  ]);
});

const DID: ComputerActivity = {
  isPhoneConnected: false,
  photos: 1,
  freeBytes: 212_300_000_000,
  saved: 2,
  sent: { bytes: 45_000_000, people: ["Cl\u001b[2Jeo"], others: 0 },
  asked: 1,
  latest: [
    { kind: "sent", at: 0, bytes: 45_000_000, album: "Tr\u001bip", person: "Cl\u001b[2Jeo" },
  ],
};

test("status says what the computer did, with names that cannot steer the terminal", async () => {
  const albums = [album({ name: "Trip" })];
  const justus = setUp({ summary: { owner: ANDERS }, albums, activity: DID });
  await justus.ask("status");
  const from = justus.said.indexOf("212.3 GB free.");
  expect(justus.said.slice(from + 1, from + 5)).toEqual([
    "In the last 30 days:",
    "  Saved 2 photos and videos.",
    "  Sent 45 MB to Cl[2Jeo.",
    "  1 person wanted to join while Anders's phone wasn't connected.",
  ]);
  expect(justus.said.join("")).not.toContain("\u001b");
});

test("status --json has what the computer did", async () => {
  const justus = setUp({ summary: { owner: ANDERS }, activity: DID });
  await justus.ask("status --json");
  expect(JSON.parse(justus.said.join("\n"))).toMatchObject({
    id: "words of b",
    owner: { id: "words of a" },
    freeBytes: 1000,
    activity: {
      photosHere: 1,
      saved: 2,
      sentBytes: 45_000_000,
      sentTo: ["Cl[2Jeo"],
      joinRequests: 1,
      latest: [{ kind: "sent", at: "1970-01-01T00:00:00.000Z", album: "Trip" }],
    },
  });
});

test("status of a computer that no phone added says how to add it", async () => {
  const justus = setUp({ hasWindow: true });
  await justus.ask("status");
  expect(justus.said).toEqual([
    "Justus 2.0.0 is running.",
    "This computer's ID: words of b",
    "No phone has added this computer. To add it: bin/justus pair",
    "No albums yet.",
  ]);
});

test("status of a computer that was removed does not wait for the phone", async () => {
  const owner = { ...ANDERS, name: "", isShutOut: true, willStartOver: true } as const;
  const justus = setUp({ summary: { owner } });
  await justus.ask("status");
  expect(justus.said.slice(2)).toEqual([
    "The phone that added this computer removed this computer. It keeps what it has saved and gets nothing new.",
    "ID of the phone: words of a",
    "The next time Justus starts, it deletes everything it saved here.",
    "No albums yet.",
  ]);
});

test("status and pair leave out the owner's ID when the owner is this computer", async () => {
  const owner = { ...ANDERS, identity: OWN };
  const justus = setUp({ summary: { owner } });
  await justus.ask("status");
  expect(justus.said.slice(0, 3)).toEqual([
    "Justus 2.0.0 is running without a window.",
    "This computer's ID: words of b",
    "This is Anders's computer. It saves every album Anders is in.",
  ]);
  await justus.ask("status --json");
  expect(JSON.parse(justus.said.at(-1) ?? "").owner).not.toHaveProperty("id");
  await justus.ask("pair --json");
  expect(JSON.parse(justus.said.at(-1) ?? "")).toEqual({ added: false, owner: "Anders" });
});

test("status without this computer's identity leaves its own words out, and keeps the owner's", async () => {
  const justus = setUp({ summary: { owner: ANDERS }, unknownIdentity: true });
  await justus.ask("status");
  expect(justus.said.slice(0, 3)).toEqual([
    "Justus 2.0.0 is running without a window.",
    "This is Anders's computer. It saves every album Anders is in.",
    "Anders's ID: words of a",
  ]);
  await justus.ask("status --json");
  const facts = JSON.parse(justus.said.at(-1) ?? "");
  expect(facts).not.toHaveProperty("id");
  expect(facts.owner).toMatchObject({ id: "words of a" });
});

test("status as JSON is one line with the same facts", async () => {
  const albums = [
    album({ name: "Cabin", photos: 120, left: 3 }),
    album({ name: "B", left: "unread" }),
  ];
  const justus = setUp({ summary: { owner: ANDERS }, albums });
  expect(await justus.ask("status --json")).toBe(0);
  expect(justus.said).toHaveLength(1);
  expect(JSON.parse(justus.said[0])).toEqual({
    running: true,
    window: false,
    version: "2.0.0",
    id: "words of b",
    owner: {
      name: "Anders",
      id: "words of a",
      connected: false,
      removed: false,
      startsOver: false,
    },
    albums: 2,
    photos: 121,
    photosLeft: 3,
    albumsLeft: 1,
    originalsNotKept: 0,
    deletedPhotos: 0,
    full: false,
    freeBytes: 1000,
  });
});

const ALL_KINDS = [
  album({ name: "Cabin", photos: 120, left: 3 }),
  album({ name: "Été 🏖", photos: 7 }),
  album({ name: "Old", endsAt: Date.UTC(2027, 0, 27, 12) }),
  album({ name: "New", photos: 0, left: "unread" }),
  album({ name: "Own", left: undefined }),
  album({ name: "Big", photos: 9, left: 9, isFull: true }),
];

test("albums lists each album in columns", async () => {
  const justus = setUp({ albums: ALL_KINDS });
  expect(await justus.ask("albums")).toBe(0);
  expect(justus.said).toEqual([
    "Cabin  120 photos  3 left to save",
    "Été 🏖    7 photos  has everything",
    "Old       1 photo  kept until 2027-01-27",
    "New                album left to save",
    "Own       1 photo",
    "Big      9 photos  9 left to save, computer is full",
  ]);
  const none = setUp();
  await none.ask("albums");
  expect(none.said).toEqual(["No albums yet."]);
});

test("albums as JSON leaves out what is not known", async () => {
  const justus = setUp({ albums: ALL_KINDS.slice(2, 4) });
  await justus.ask("albums --json");
  expect(JSON.parse(justus.said[0])).toEqual([
    { id: "old", name: "Old", photos: 1, photosLeft: 0, keptUntil: "2027-01-27" },
    { id: "new", name: "New", photos: 0 },
  ]);
});

test("a name cannot steer the terminal", async () => {
  const name = "\u001B[2JCabin\u009B31m\n";
  const justus = setUp({
    albums: [album({ name, id: "one" })],
    summary: { owner: { ...ANDERS, name } },
  });
  await justus.ask("albums");
  await justus.ask("albums --json");
  await justus.ask("status");
  await justus.ask("pair");
  await justus.ask("\u001B[2J");
  // oxlint-disable-next-line no-control-regex
  expect(justus.said.filter((line) => /[\u0000-\u001F\u007F-\u009F]/.test(line))).toEqual([]);
});

test("pair shows the words of the code, a link and a QR code, and ends when a phone has added the computer", async () => {
  const justus = setUp();
  const answer = justus.ask("pair", { isTerminal: true });
  await codeShows(justus);
  const link = `https://anderscan.github.io/justus/join/#c=${CODE.secret}&m=${CODE.computer}&n=Home%20Mac&v=1`;
  // The words are those of the computer in the link, not of this computer's own identity.
  expect(justus.said.slice(0, 5)).toEqual([
    "This computer's ID: words of c",
    "Compare it with the computer's ID on your phone. Not the same? Don't add this computer.",
    "",
    "Open this link on your phone within 15 minutes:",
    link,
  ]);
  const qr = justus.said.slice(7);
  // 80 characters is how wide a terminal opens. Colours take no room.
  // oxlint-disable-next-line no-control-regex
  const widths = qr.map((line) => line.replace(/\u001B\[[\d;]*m/g, "").length);
  expect(new Set(widths).size).toBe(1);
  expect(widths[0]).toBeLessThan(80);
  expect(qr.length).toBe(Math.ceil(widths[0] / 2));

  justus.said.length = 0;
  justus.change({ code: { ...CODE, isFound: true } });
  justus.change({ deletedPhotos: 1 });
  expect(justus.said).toEqual(["Found your phone.", "Adding this computer."]);
  justus.change({ owner: ANDERS, code: undefined });
  expect(await answer).toBe(0);
  expect(justus.said.slice(2)).toEqual([
    "Added this computer.",
    "This is Anders's computer. It saves every album Anders is in.",
    "Anders's ID: words of a",
    "Keep Justus running here and open on the phone.",
    "To see how much is saved: bin/justus status",
  ]);
  expect(justus.listeners()).toBe(0);
});

test("pair into a file shows no QR code", async () => {
  const justus = setUp();
  void justus.ask("pair");
  await codeShows(justus);
  expect(justus.said).toHaveLength(5);
});

test("pair as JSON says the link and its words, then how it ended", async () => {
  const justus = setUp();
  const answer = justus.ask("pair --json", { isTerminal: true });
  await codeShows(justus);
  expect(JSON.parse(justus.said[0])).toEqual({
    link: expect.stringContaining(CODE.secret),
    id: "words of c",
    endsAt: "2027-01-27T12:15:00.000Z",
  });
  justus.change({ owner: ANDERS, code: undefined });
  await answer;
  expect(JSON.parse(justus.said[1])).toEqual({
    added: true,
    owner: "Anders",
    ownerId: "words of a",
  });
});

test("pair goes on while something else about the computers changes, and ends with the code", async () => {
  const justus = setUp();
  const answer = justus.ask("pair");
  await codeShows(justus);
  justus.change({ deletedPhotos: 0 });
  expect(justus.listeners()).toBe(1);
  justus.change({ code: { ...CODE, secret: "6".repeat(64) } });
  expect(await answer).toBe(1);
  expect(justus.said.at(-1)).toBe("This code no longer works. For a new one: bin/justus pair");
});

test("the code ends when nobody waits any more, but not a newer one", async () => {
  const justus = setUp();
  const answer = justus.ask("pair");
  await codeShows(justus);
  justus.leave();
  await answer;
  expect([justus.summary().code, justus.listeners()]).toEqual([undefined, 0]);

  justus.change({ code: { ...CODE, secret: "6".repeat(64) } });
  justus.leave();
  expect(justus.summary().code).toBeDefined();
});

test("without a window, pair on somebody's computer says what needs a screen, and what to do without", async () => {
  const justus = setUp({ summary: { owner: ANDERS }, hasWindow: false });
  expect(await justus.ask("pair")).toBe(1);
  expect(justus.said.slice(4)).toEqual([
    "",
    "To get the albums on a new phone, choose Show code there. A computer",
    "without a screen can't show that code: connect a screen first.",
    "",
    "To start over without a screen, stop Justus and delete this folder:",
    "/home/ada/justus",
    "Photos and videos that are only there are gone for good.",
  ]);
  const removed = setUp({ summary: { owner: { ...ANDERS, isShutOut: true } }, hasWindow: false });
  await removed.ask("pair");
  expect(removed.said.join(" ")).not.toContain("new phone");
});

test("pair on somebody's computer shows no code", async () => {
  const justus = setUp({ summary: { owner: ANDERS }, hasWindow: true });
  expect(await justus.ask("pair")).toBe(1);
  expect(justus.said).toEqual([
    "This is Anders's computer. It saves every album Anders is in.",
    "Anders's ID: words of a",
    "To add it to a phone again, open Justus here and choose",
    "Settings › Your computers › Delete albums from this computer.",
  ]);
  expect(justus.summary().code).toBeUndefined();
  await justus.ask("pair --json");
  expect(JSON.parse(justus.said.at(-1) ?? "")).toEqual({
    added: false,
    owner: "Anders",
    ownerId: "words of a",
  });
});

test("a word it does not know is refused", async () => {
  const justus = setUp();
  expect(await justus.ask("status --jsn")).toBe(2);
  expect(await justus.ask("constructor")).toBe(2);
  expect(justus.said).toEqual([
    'There is no "--jsn". See all commands: bin/justus help',
    'There is no "constructor". See all commands: bin/justus help',
  ]);
});

test("a removed computer says what it never got, and one that has it all with its phone here says so", async () => {
  const owner = { ...ANDERS, isShutOut: true };
  const removed = setUp({ albums: ALL_KINDS.slice(0, 4), summary: { owner } });
  await removed.ask("albums");
  expect(removed.said).toEqual([
    "Cabin  120 photos  3 not saved",
    "Été 🏖    7 photos  has everything",
    "Old       1 photo  kept until 2027-01-27",
    "New                not saved",
  ]);
  const albums = [album({ name: "Trip" })];
  const here = setUp({ albums, summary: { owner: ANDERS }, isPersonConnected: true });
  await here.ask("status");
  expect(here.said.slice(-2)).toEqual(["Has everything.", NEEDS_SCREEN]);
});

test.each([
  { notKept: 1, except: "except 1 original" },
  { notKept: 3, except: "except 3 originals" },
])("originals it does not fetch again are told: $notKept", async ({ notKept, except }) => {
  const albums = [album({ name: "Trip", photos: 9, notKept }), album({ name: "Cabin" })];
  const summary = { owner: ANDERS };
  const here = setUp({ albums, summary, isPersonConnected: true });
  await here.ask("status");
  expect(here.said).toContain(`Has everything ${except}.`);
  await here.ask("albums");
  expect(here.said.at(-2)).toBe(`Trip   9 photos  has everything ${except}`);
  await here.ask("status --json");
  expect(JSON.parse(here.said.at(-1) ?? "")).toMatchObject({ originalsNotKept: notKept });
  await here.ask("albums --json");
  const [trip, cabin] = JSON.parse(here.said.at(-1) ?? "");
  expect(trip).toMatchObject({ photosLeft: 0, originalsNotKept: notKept });
  expect(cabin).not.toHaveProperty("originalsNotKept");
  const away = setUp({ albums, summary });
  await away.ask("status");
  expect(away.said).toContain(`Had everything ${except} when last connected.`);
  const stillSaving = setUp({ albums: [album({ name: "Trip", left: 2, notKept })], summary });
  await stillSaving.ask("status");
  expect(stillSaving.said).toContain("2 photos left to save.");
});

test("a Justus that is stopping says so to the next one", async () => {
  const closing = setUp({ isClosing: true });
  expect([await closing.ask("has-window"), await closing.ask("give-way")]).toEqual([2, 2]);
  expect(closing.wayGiven()).toBe(0);
});

test("only a Justus without a window gives way to one that has a window", async () => {
  const without = setUp({ hasWindow: false });
  expect([await without.ask("has-window"), await without.ask("give-way")]).toEqual([1, 0]);
  expect(without.wayGiven()).toBe(1);
  const open = setUp({ hasWindow: true });
  expect([await open.ask("has-window"), await open.ask("give-way")]).toEqual([0, 1]);
  expect(open.wayGiven()).toBe(0);
});
