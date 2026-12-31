import { expect, test } from "vite-plus/test";
import type { SavedAlbum } from "../command-line/saved-albums";
import type { ComputerCodes } from "../devices/computer-code";
import type { Contact } from "../peers/contacts";
import { type ActivityLog, DAY_MS, type LatestEntry } from "./activity-log";
import {
  itemOf,
  LEAST_SENT,
  namesOf,
  photosHere,
  readActivity,
  type ReadActivityPorts,
  sentTotals,
} from "./read-activity";

/** Stands in for a method that the test never calls. */
function unused(): never {
  throw new Error("not used by readActivity");
}

interface Person {
  identity: string;
  name: string;
}

/** The computer's codes, with only `read` working: the owner it shows. */
function codesOf(owner: Person | undefined): ComputerCodes {
  return {
    start: unused,
    read: () => ({
      isComputer: true,
      computers: [],
      ...(owner === undefined ? {} : { owner: { ...owner, isShutOut: false } }),
    }),
    showCode: unused,
    hideCode: unused,
    add: unused,
    stopAdding: unused,
    rename: unused,
    shutOut: unused,
    startOver: unused,
    devicesChanged: unused,
    keepMeeting: unused,
    followPhone: unused,
    personNamed: unused,
    presenceChanged: unused,
    hear: unused,
    close: unused,
  };
}

const NOW = 100 * DAY_MS;

interface FakeOptions {
  log?: ActivityLog;
  owner?: Person;
  contacts?: Contact[];
  albums?: SavedAlbum[];
  friends?: Person[];
  freeBytes?: number;
}

/** Ports with a computer that is somebody's, and `log` as its activity. */
function portsOf(options: FakeOptions): ReadActivityPorts {
  const { owner, contacts = [], albums = [], friends = [], freeBytes } = options;
  return {
    store: {
      activityLog: () => Promise.resolve(options.log),
      computers: () => Promise.resolve(codesOf(owner)),
      contacts: () => Promise.resolve(contacts),
      savedAlbums: () => Promise.resolve({ albums, isPersonConnected: true }),
    },
    friends: () => friends,
    freeBytes: () => freeBytes,
    now: () => NOW,
  };
}

test("the owner's own name is theirs, over the name a contact gives", () => {
  const contacts: Contact[] = [{ id: "a", identity: "me", topic: "t", name: "Old", album: "A" }];
  expect(namesOf(contacts, { owner: { identity: "me", name: "Ann" }, friends: [] }).get("me")).toBe(
    "Ann",
  );
});

test("a friend's saved name is used before a contact's name", () => {
  const contacts: Contact[] = [{ id: "a", identity: "bo", topic: "t", name: "Bob", album: "A" }];
  const friends = [{ identity: "bo", name: "Bo" }];
  expect(namesOf(contacts, { owner: { identity: "me", name: "" }, friends }).get("bo")).toBe("Bo");
});

test("the first contact by id with a name names a person no list names", () => {
  const contacts: Contact[] = [
    { id: "b", identity: "cy", topic: "t", name: "Cy", album: "A" },
    { id: "a", identity: "cy", topic: "t", name: "", album: "B" },
    { id: "c", identity: "cy", topic: "t", name: "Other", album: "C" },
  ];
  expect(namesOf(contacts, { owner: { identity: "me", name: "" }, friends: [] }).get("cy")).toBe(
    "Cy",
  );
});

test("a person with no name anywhere is named by an empty string", () => {
  const contacts: Contact[] = [{ id: "a", identity: "di", topic: "t", name: "", album: "A" }];
  expect(namesOf(contacts, { owner: { identity: "me", name: "" }, friends: [] }).get("di")).toBe(
    "",
  );
});

test("photos here are those of every album, and unknown while one is not read", () => {
  const trip: SavedAlbum = { id: "1", name: "Trip", photos: 10, here: 7, isFull: false };
  const home: SavedAlbum = { id: "2", name: "Home", photos: 4, here: 4, left: 0, isFull: false };
  expect(photosHere([trip, home])).toBe(11);
  expect(photosHere([trip, { ...home, here: undefined }])).toBeUndefined();
});

test("a line without an album or person name leaves that field out", () => {
  const line = itemOf(
    { kind: "sent", album: "a", person: "p", bytes: 5, at: 1 },
    { names: new Map(), albums: new Map([["a", ""]]) },
  );
  expect(line).toStrictEqual({ kind: "sent", bytes: 5, at: 1 });
});

test("an asked line uses the name on the list, else the one in the request", () => {
  const entry: LatestEntry = { kind: "asked", album: "a", person: "p", name: "Req", at: 1 };
  const albums = new Map([["a", "Trip"]]);
  expect(itemOf(entry, { names: new Map([["p", "Listed"]]), albums })).toEqual({
    kind: "asked",
    album: "Trip",
    person: "Listed",
    at: 1,
  });
  expect(itemOf(entry, { names: new Map(), albums })).toEqual({
    kind: "asked",
    album: "Trip",
    person: "Req",
    at: 1,
  });
});

test("people with a name are listed most bytes first, each name once", () => {
  const sent = new Map([
    ["p1", 100],
    ["p2", 300],
    ["p3", 50],
  ]);
  const names = new Map([
    ["p1", "Ann"],
    ["p2", "Bo"],
    ["p3", "Ann"],
  ]);
  expect(sentTotals(sent, names)).toEqual({ bytes: 450, people: ["Bo", "Ann"], others: 0 });
});

test("people without a name, SOMEBODY included, are counted in others", () => {
  const sent = new Map([
    ["p1", 100],
    ["", 40],
  ]);
  expect(sentTotals(sent, new Map())).toEqual({ bytes: 140, people: [], others: 2 });
});

test("with no activity log, nothing else is read and nothing is shown", async () => {
  const result = await readActivity({
    ...portsOf({}),
    store: {
      activityLog: () => Promise.resolve(undefined),
      computers: unused,
      contacts: unused,
      savedAlbums: unused,
    },
  });
  expect(result).toBeUndefined();
});

test("bytes to one person under the least sent are left out of sent and latest", async () => {
  const contacts: Contact[] = [
    { id: "a", identity: "aa", topic: "t", name: "Ann", album: "A" },
    { id: "b", identity: "bb", topic: "t", name: "Bo", album: "A" },
  ];
  const log: ActivityLog = {
    owner: "me",
    since: NOW - DAY_MS,
    days: [{ day: 100, saved: 0, asked: [], sent: { aa: 150_000, bb: LEAST_SENT - 1 } }],
    latest: [
      { kind: "sent", album: "a", person: "aa", bytes: 150_000, at: NOW },
      { kind: "sent", album: "a", person: "bb", bytes: LEAST_SENT - 1, at: NOW - 1 },
    ],
  };
  const result = await readActivity(
    portsOf({
      log,
      owner: { identity: "me", name: "Me" },
      contacts,
      albums: [{ id: "a", name: "Trip", photos: 0, here: 0, isFull: false }],
    }),
  );
  expect(result).toStrictEqual({
    isPhoneConnected: true,
    photos: 0,
    saved: 0,
    sent: { bytes: 150_000, people: ["Ann"], others: 0 },
    asked: 0,
    latest: [{ kind: "sent", album: "Trip", person: "Ann", bytes: 150_000, at: NOW }],
    since: NOW - DAY_MS,
  });
});

test("photos and free space are left out when unknown, not set to undefined", async () => {
  const log: ActivityLog = { owner: "me", since: NOW, days: [], latest: [] };
  const albums: SavedAlbum[] = [{ id: "1", name: "A", photos: 4, left: "unread", isFull: false }];
  const result = await readActivity(
    portsOf({ log, owner: { identity: "me", name: "Me" }, albums }),
  );
  expect(result).toStrictEqual({
    isPhoneConnected: true,
    saved: 0,
    sent: { bytes: 0, people: [], others: 0 },
    asked: 0,
    latest: [],
    since: NOW,
  });
});

test("the start is shown only when it is less than 30 days ago", async () => {
  const owner = { identity: "me", name: "Me" };
  const recent = await readActivity(
    portsOf({ log: { owner: "me", since: NOW - 29 * DAY_MS, days: [], latest: [] }, owner }),
  );
  const old = await readActivity(
    portsOf({ log: { owner: "me", since: NOW - 31 * DAY_MS, days: [], latest: [] }, owner }),
  );
  expect([recent?.since, old?.since]).toEqual([NOW - 29 * DAY_MS, undefined]);
});
