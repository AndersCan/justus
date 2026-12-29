import type { Whose } from "../devices/known-devices";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../../test/fakes/fake-world";
import { describe, expect, it } from "vite-plus/test";
import type { Drive } from "../ports/drive-store";
import { decideServing } from "./serve-rule";
import { removedPeopleIn } from "./removed-people";
import {
  holdersOf,
  joiningAlbumOf,
  leftDrivesOf,
  listsNewsOf,
  MAX_LEFT_DRIVES,
  parseHolders,
  parsePeople,
  readNewestLists,
  readServingLists,
  type ServingAlbumOptions,
  servingAlbumOf,
  standingsIn,
  type ServingLists,
  type ServingRecord,
} from "./serving-album";

const SHARE = "01".repeat(32);
const SELF = "02".repeat(32);
const BENS_DRIVE = "03".repeat(32);
const CYS_DRIVE = "04".repeat(32);
const KEYRING = "05".repeat(32);
const ADMIN = "aa".repeat(32);
const BEN = "bb".repeat(32);
const CYRUS = "cc".repeat(32);

function noteOf(identity: string, state: "in" | "out"): string {
  const signed = { publicKey: "0".repeat(64), signature: "0".repeat(128) };
  return JSON.stringify({
    version: 1,
    album: SHARE,
    identity,
    state,
    counter: 1,
    at: 1,
    ...signed,
  });
}

const identities = new Map([
  [SHARE, ADMIN],
  [BENS_DRIVE, BEN],
]);

function record(overrides: Partial<ServingRecord> = {}): ServingRecord {
  return { id: "album", role: "member", shareKey: SHARE, invite: { owner: ADMIN }, ...overrides };
}

function lists(overrides: Partial<ServingLists> = {}): ServingLists {
  return {
    members: [SELF, BENS_DRIVE, CYS_DRIVE],
    viewers: [],
    removed: [],
    areNewest: true,
    isRemovedNewest: true,
    ...overrides,
  };
}

/** A phone is its own person. */
function ownPerson(person: string): Whose {
  return { person, isShutOut: false };
}

function known(overrides: Partial<ServingAlbumOptions> = {}): ServingAlbumOptions {
  return {
    lists: lists(),
    openDrives: [],
    adminDrive: SHARE,
    selfDrive: SELF,
    identityOf: (key) => identities.get(key),
    whose: ownPerson,
    ...overrides,
  };
}

describe("what this phone knows of an album", () => {
  it("knows who holds a listed drive, and which drives have no known holder", () => {
    const { unknownHolders } = servingAlbumOf(record(), known());
    const news = listsNewsOf(record(), known());
    expect(news?.listed).toEqual(new Set([ADMIN, BEN]));
    expect(news?.isSomebodyUnknown).toBe(true);
    expect([...unknownHolders]).toEqual([CYS_DRIVE]);
  });

  it("knows a holder from before the restart, and believes what it read since before that", () => {
    const holders = { [CYS_DRIVE]: CYRUS, [BENS_DRIVE]: CYRUS };
    const { unknownHolders } = servingAlbumOf(record({ holders }), known());
    const news = listsNewsOf(record({ holders }), known());
    expect(news?.listed).toEqual(new Set([ADMIN, BEN, CYRUS]));
    expect(news?.isSomebodyUnknown).toBe(false);
    expect([...unknownHolders]).toEqual([]);
  });

  it("forgets the holder of a drive that left the lists, and nobody while there are no lists", () => {
    const before = record({ holders: { [CYS_DRIVE]: CYRUS } });
    const left = lists({ members: [SELF, BENS_DRIVE] });
    expect(holdersOf(before, known({ lists: left }))).toEqual({
      [SHARE]: ADMIN,
      [BENS_DRIVE]: BEN,
    });
    const none = lists({ members: undefined, viewers: undefined });
    expect(holdersOf(before, known({ lists: none }))).toEqual({
      [SHARE]: ADMIN,
      [CYS_DRIVE]: CYRUS,
    });
  });

  it("saves no holder for a drive nobody proved", () => {
    expect(holdersOf(record(), known())).not.toHaveProperty(CYS_DRIVE);
  });

  it("does not count the holder of an earlier drive as in the album", () => {
    const earlier = record({ earlier: [{ key: BENS_DRIVE }] });
    const options = known({ lists: lists({ members: [SELF] }) });
    const album = servingAlbumOf(earlier, options);
    expect(listsNewsOf(earlier, options)?.listed.has(BEN)).toBe(false);
    expect(album.drives.has(BENS_DRIVE)).toBe(true);
  });

  it("has not read the lists while the album is not open", () => {
    const album = servingAlbumOf(record(), known({ lists: undefined }));
    expect(album.serving.areListsRead).toBe(false);
  });

  it("finds a removed person by the identity on the list, or by their drive", () => {
    const removed = [{ key: CYS_DRIVE, identity: CYRUS, counter: 4 }, { key: BENS_DRIVE }];
    const news = listsNewsOf(record(), known({ lists: lists({ removed }) }));
    expect(news?.removed).toEqual(
      new Map([
        [CYRUS, 4],
        // Whoever has a signed note by now stays what that note says.
        [BEN, 0],
      ]),
    );
  });

  it("takes nobody for removed by an entry without a name once they are listed with another drive", () => {
    const removed = [{ key: "ef".repeat(32) }];
    const options = known({ lists: lists({ members: [SELF, BENS_DRIVE], removed }) });
    const { identityOf } = options;
    const news = listsNewsOf(record(), {
      ...options,
      identityOf: (key) => (key === "ef".repeat(32) ? BEN : identityOf(key)),
    });
    expect(news).toEqual({
      listed: new Set([ADMIN, BEN]),
      removed: new Map(),
      isSomebodyUnknown: false,
    });
  });

  it("goes by the lists of an album that never had a Viewer, and by none before they are read", () => {
    const removed = [{ key: BENS_DRIVE, identity: BEN, counter: 2 }];
    const noViewers = lists({ members: [SELF, CYS_DRIVE], viewers: undefined, removed });
    expect(listsNewsOf(record(), known({ lists: noViewers }))).toMatchObject({
      listed: new Set([ADMIN]),
      removed: new Map([[BEN, 2]]),
    });
    const unread = lists({ members: undefined, viewers: undefined });
    expect(listsNewsOf(record(), known({ lists: unread }))).toBeUndefined();
  });

  it("takes nobody off lists that are not the newest this phone knows of", () => {
    const holders = { [BENS_DRIVE]: BEN };
    const areNewest = false;
    const mixed = lists({ members: [SELF], viewers: undefined, areNewest });
    const news = listsNewsOf(record({ holders }), known({ lists: mixed }));
    expect(news?.isSomebodyUnknown).toBe(true);
  });

  it("holds a Remove on the Admin's phone before the list is written", () => {
    const removals = { [BEN]: { at: 1 } };
    const news = listsNewsOf(record({ role: "creator", removals }), known());
    expect(news?.removed.has(BEN)).toBe(true);
  });
});

describe("the saved holders", () => {
  it.each([
    { name: "no entries", raw: undefined },
    { name: "a list", raw: [[CYS_DRIVE, CYRUS]] },
    { name: "a short drive key", raw: { "04": CYRUS } },
    { name: "a short identity", raw: { [CYS_DRIVE]: "cc" } },
    { name: "an identity that is no text", raw: { [CYS_DRIVE]: 4 } },
  ])("reads nobody from $name", ({ raw }) => {
    expect(parseHolders(raw)).toEqual({});
  });

  it("reads the people of an album put away the same way, and tells an older record from one with nobody", () => {
    expect(parsePeople([CYRUS.toUpperCase(), "cc", 4])).toEqual([CYRUS]);
    expect(parsePeople([])).toEqual([]);
    // Undefined makes the store look on the disk for them.
    expect(parsePeople(undefined)).toBeUndefined();
    const away = record({ role: "reader", invite: {}, people: [CYRUS] });
    expect(Object.keys(standingsIn(away))).toEqual([CYRUS]);
  });

  it("reads the good entries in lower case, and leaves out the rest", () => {
    const raw = { [CYS_DRIVE]: CYRUS.toUpperCase(), [BENS_DRIVE]: "nobody" };
    expect(parseHolders(raw)).toEqual({ [CYS_DRIVE]: CYRUS });
  });
});

describe("drives that are the album's without being a person's", () => {
  it("has the Admin's own keyring, and the drive of a removed person", () => {
    const removed = [{ key: CYS_DRIVE, identity: CYRUS }];
    const options = { ownKeyring: KEYRING, lists: lists({ members: [SELF], removed }) };
    const { drives } = servingAlbumOf(record(), known(options));
    expect(drives).toContain(KEYRING);
    expect(drives).toContain(CYS_DRIVE);
  });
});

describe("drives that left the lists", () => {
  const OLD = "06".repeat(32);
  const now = lists({ members: [SELF, BENS_DRIVE] });

  it("has a drive that was listed before, was saved before or is a removed person's, and none that is listed", () => {
    const saved = record({
      holders: { [CYS_DRIVE]: CYRUS, [SHARE]: ADMIN },
      leftDrives: [OLD, BENS_DRIVE],
    });
    const removed = [{ key: KEYRING }];
    const left = leftDrivesOf(saved, {
      ...known({ lists: { ...now, removed } }),
      before: undefined,
    });
    expect(left).toEqual([CYS_DRIVE, OLD, KEYRING]);
    expect(leftDrivesOf(record(), { ...known({ lists: now }), before: lists() })).toEqual([
      CYS_DRIVE,
    ]);
    const { drives } = servingAlbumOf(record({ leftDrives: left }), known({ lists: now }));
    expect(drives).toContain(CYS_DRIVE);
  });

  it("has no own drive of this phone, and stays as it was while there are no lists", () => {
    const saved = record({ formerSelf: [OLD], leftDrives: [KEYRING] });
    const before = lists({ members: [SELF, OLD] });
    expect(leftDrivesOf(saved, { ...known({ lists: now }), before })).toEqual([KEYRING]);
    const none = lists({ members: undefined });
    expect(leftDrivesOf(saved, { ...known({ lists: none }), before })).toEqual([KEYRING]);
  });

  it("keeps those that left last when there are too many, and the same ones each time", () => {
    const removed = Array.from({ length: MAX_LEFT_DRIVES + 20 }, (_, n) => ({
      key: (0x1000 + n).toString(16).padStart(64, "0"),
    }));
    const options = known({ lists: { ...now, removed } });
    const first = leftDrivesOf(record(), { ...options, before: lists() });
    expect(first).toHaveLength(MAX_LEFT_DRIVES);
    expect(first[0]).toBe(CYS_DRIVE);
    const again = leftDrivesOf(record({ leftDrives: first }), { ...options, before: now });
    expect(again).toEqual(first);
  });
});

describe("people of an album from v0.6.0 whose drive nothing on the Admin's phone names", () => {
  const DORA = "dd".repeat(32);
  const inAlbum = { name: "inAlbum", counter: 1, wasListed: true } as const;

  interface Served {
    record?: Partial<ServingRecord>;
    /** The Collaborators' drives still listed. */
    members: string[];
  }

  /** Ben's drive is named by nothing, and neither is Cyrus's nor Dora's. */
  function onAdminsPhone(options: Served) {
    const asAdmin = known({
      adminDrive: SHARE,
      selfDrive: SHARE,
      ownKeyring: KEYRING,
      identityOf: () => undefined,
      lists: lists({ members: options.members }),
    });
    const album = servingAlbumOf(
      record({
        role: "creator",
        standings: { [BEN]: inAlbum, [CYRUS]: inAlbum },
        ...options.record,
      }),
      asAdmin,
    );
    const isServed = (identity: string) => decideServing(identity, album.serving).isServed;
    return { album, isServed };
  }

  it("serves each of them while every one can have one of those drives", () => {
    const { isServed } = onAdminsPhone({ members: [BENS_DRIVE, CYS_DRIVE] });
    expect([BEN, CYRUS, DORA].map(isServed)).toEqual([true, true, false]);
  });

  it.each([
    { what: "a drive went off the lists", members: [CYS_DRIVE] },
    {
      what: "a Remove is taking a drive off",
      members: [BENS_DRIVE, CYS_DRIVE],
      record: { moveOwed: [BENS_DRIVE] },
    },
  ])("serves none of them once $what, and still takes the name of the drive left", (options) => {
    const { album, isServed } = onAdminsPhone(options);
    expect([BEN, CYRUS].map(isServed)).toEqual([false, false]);
    for (const identity of [BEN, CYRUS]) {
      expect(album.mayBringName?.(identity, { drive: CYS_DRIVE })).toBe(true);
      // Their phone cannot open its own drive without the key sealed to it.
      expect(album.mayBringName?.(identity, { drive: KEYRING })).toBe(true);
      expect(album.mayBringName?.(identity, { drive: SHARE })).toBe(false);
      expect(album.mayBringName?.(identity, { drive: BENS_DRIVE })).toBe(false);
    }
    for (const drive of [CYS_DRIVE, KEYRING]) {
      expect(album.mayBringName?.(DORA, { drive })).toBe(false);
    }
  });

  it.each(["unknown", "removing"] as const)(
    "takes the names of those whose yes ended with the Remove of somebody unknown, and are %s since",
    (name) => {
      const ended = { name, counter: 0, wasListed: true } as const;
      const never = { name: "unknown", counter: 0, wasListed: false } as const;
      const standings = { [BEN]: ended, [CYRUS]: ended, [DORA]: never };
      for (const members of [[CYS_DRIVE], [BENS_DRIVE, CYS_DRIVE]]) {
        const { album, isServed } = onAdminsPhone({ members, record: { standings } });
        const mayName = (identity: string) => album.mayBringName?.(identity, { drive: CYS_DRIVE });
        expect([BEN, CYRUS, DORA].map(isServed)).toEqual([false, false, false]);
        expect([BEN, CYRUS, DORA].map(mayName)).toEqual([true, true, false]);
      }
      const removals = { [BEN]: { at: 1 } };
      const { album } = onAdminsPhone({ members: [CYS_DRIVE], record: { standings, removals } });
      expect(album.mayBringName?.(BEN, { drive: CYS_DRIVE })).toBe(name === "unknown");
    },
  );

  it("gives nothing for a name to somebody blocked whose yes is ending", () => {
    const { album, isServed } = onAdminsPhone({
      members: [CYS_DRIVE],
      record: { unsureYeses: [BEN] },
    });
    expect(isServed(BEN)).toBe(false);
    const mayName = (identity: string) => album.mayBringName?.(identity, { drive: CYS_DRIVE });
    expect([BEN, CYRUS].map(mayName)).toEqual([false, true]);
  });

  it("serves whose drive is known by then, also before the lists name it, and goes on holding the other", () => {
    const { isServed } = onAdminsPhone({
      members: [CYS_DRIVE],
      record: { holders: { [CYS_DRIVE]: CYRUS } },
    });
    expect([BEN, CYRUS].map(isServed)).toEqual([false, true]);
    const accepted = onAdminsPhone({ members: [], record: { holders: { [CYS_DRIVE]: CYRUS } } });
    expect(accepted.isServed(CYRUS)).toBe(true);
  });

  it.each([{ areHoldersKnown: true } as const, { role: "member" }])(
    "holds nobody with %o",
    (overrides) => {
      const { isServed } = onAdminsPhone({ members: [CYS_DRIVE], record: overrides });
      expect([BEN, CYRUS].map(isServed)).toEqual([true, true]);
    },
  );
});

describe("an album whose record changes in place", () => {
  it("has the drives and people of that moment, and leaves what was read before as it was", () => {
    const standings = { [BEN]: { name: "inAlbum", counter: 1, wasListed: true } } as const;
    const saved = record({ holders: { [BENS_DRIVE]: BEN }, standings });
    const before = servingAlbumOf(saved, known());
    expect(servingAlbumOf(saved, known()).drives).toBe(before.drives);
    expect(decideServing(BEN, before.serving).isServed).toBe(true);
    saved.earlier = [{ key: KEYRING }];
    saved.standings = { [BEN]: { name: "removed", counter: 1, wasListed: true } };
    const after = servingAlbumOf(saved, known());
    expect(after.drives).toContain(KEYRING);
    expect(before.drives).not.toContain(KEYRING);
    expect(decideServing(BEN, after.serving).isServed).toBe(false);
    saved.earlier = [];
    expect(servingAlbumOf(saved, known()).drives).not.toContain(KEYRING);
  });
});

describe("an album being joined", () => {
  const ask = {
    code: "code",
    owner: ADMIN,
    shareKey: SHARE,
    adminDrive: undefined,
    keyring: KEYRING,
    askDrive: SELF,
  };

  it("has the drives the Admin named, for the Admin only", () => {
    const joining = joiningAlbumOf(ask, { saved: [], whose: ownPerson });
    const { drives, serving, isJoining } = joining;
    expect(isJoining).toBe(true);
    expect([...drives]).toEqual([SHARE, KEYRING, SELF]);
    expect(decideServing(ADMIN, serving).isServed).toBe(true);
    expect(decideServing(BEN, serving).isServed).toBe(false);
  });

  it("gives it to the helper whose note came with the yes, and to no other", () => {
    const text = noteOf(BEN, "in");
    const { serving } = joiningAlbumOf(
      { ...ask, helperNote: text },
      { saved: [], whose: ownPerson },
    );
    expect(decideServing(BEN, serving).isServed).toBe(true);
    expect(decideServing(CYRUS, serving).isServed).toBe(false);
  });

  it.each([noteOf(BEN, "out"), "not a note"])("gives nothing on another note (%#)", (text) => {
    const { serving } = joiningAlbumOf(
      { ...ask, helperNote: text },
      { saved: [], whose: ownPerson },
    );
    expect(serving.standings).toEqual({});
  });

  it("does not take a drive from an album this phone has, whatever the answer names", () => {
    const saved = [servingAlbumOf(record(), known())];
    const answer = { ...ask, owner: CYRUS, adminDrive: BENS_DRIVE };
    expect([...joiningAlbumOf(answer, { saved, whose: ownPerson }).drives]).toEqual([KEYRING]);
  });
});

describe("the people on the removed list", () => {
  it("reads who they are and the counter, and keeps a key without an entry", () => {
    const people = [{ key: CYS_DRIVE, identity: CYRUS, counter: 2 }];
    const text = JSON.stringify({ version: 1, keys: [CYS_DRIVE, BENS_DRIVE], people });
    expect(removedPeopleIn(text)).toEqual([
      { key: CYS_DRIVE, identity: CYRUS, counter: 2 },
      { key: BENS_DRIVE },
    ]);
  });

  it("drops a counter that is not a whole number", () => {
    const people = [{ key: CYS_DRIVE, identity: CYRUS, counter: "9" }];
    const text = JSON.stringify({ version: 1, keys: [CYS_DRIVE], people });
    expect(removedPeopleIn(text)).toEqual([{ key: CYS_DRIVE, identity: CYRUS }]);
  });
});

describe("which drives an album names", () => {
  const holders = { [CYS_DRIVE]: CYRUS };

  it("names the drives of people it knew before any list is read, as proven", () => {
    const album = servingAlbumOf(record({ holders }), known({ lists: undefined }));
    expect([album.drives.has(CYS_DRIVE), album.provenDrives.has(CYS_DRIVE)]).toEqual([true, true]);
  });

  it("proves nothing about a drive that only a list names", () => {
    const album = servingAlbumOf(record({ earlier: [{ key: BENS_DRIVE }] }), known());
    const named = [BENS_DRIVE, CYS_DRIVE].map((key) => album.drives.has(key));
    expect(named).toEqual([true, true]);
    expect([...album.provenDrives]).toEqual([SELF, SHARE]);
  });

  it("knows a drive named in upper case as the same one", () => {
    const keyring = "ab".repeat(32);
    const album = servingAlbumOf(record({ keyring: keyring.toUpperCase() }), known());
    expect([...album.drives].filter((key) => key.toLowerCase() === keyring)).toEqual([keyring]);
  });
});

describe("readNewestLists", () => {
  it("says nothing until the list of earlier drives is here as well", async () => {
    const hub = createFakeHub();
    const drive = await createFakeDriveStore({ hub, node: addFakeNode(hub) }).openOwn();
    const members = { [BENS_DRIVE]: { key: BENS_DRIVE, name: "Ben", addedAt: 1 } };
    const earlier = [{ key: SHARE, name: "Lost phone" }];
    await drive.put("/members.json", Buffer.from(JSON.stringify({ version: 1, members })));
    await drive.put("/earlier.json", Buffer.from(JSON.stringify({ version: 1, earlier })));
    const options = { log() {}, timeoutMs: 100 };
    const read = drive.readSmall.bind(drive);
    let isHere = false;
    drive.readSmall = (path, maxBytes, reading) => {
      if (path !== "/earlier.json" || isHere) return read(path, maxBytes, reading);
      return reading?.older === false
        ? Promise.reject(new Error("not here yet"))
        : Promise.resolve(undefined);
    };
    expect(await readNewestLists(drive, options)).toBeUndefined();
    isHere = true;
    expect((await readNewestLists(drive, options))?.earlier).toEqual(earlier);
  });
});

it.each([{ isLate: true }, { isLate: false }])(
  "says whether the removed list is the newest too, late: $isLate",
  async ({ isLate }) => {
    const drive = {
      async readSmall(path: string, _max: number, options?: { older?: boolean }) {
        if (path !== "/removed-people.json") return undefined;
        if (isLate && options?.older === false) throw new Error("not here");
        return isLate ? undefined : JSON.stringify({ version: 1, keys: [BENS_DRIVE] });
      },
    } as unknown as Drive;
    const read = { log: () => {}, timeoutMs: 50, before: undefined };
    const found = await readServingLists(drive, read);
    expect(found).toEqual({
      members: undefined,
      viewers: undefined,
      removed: isLate ? undefined : [{ key: BENS_DRIVE }],
      areNewest: true,
      isRemovedNewest: !isLate,
    });
  },
);
