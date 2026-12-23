import { describe, expect, it } from "vite-plus/test";
import { decideServing } from "./serve-rule";
import { removedPeopleIn } from "./removed-people";
import {
  holdersOf,
  joiningAlbumOf,
  NO_LISTS,
  parseHolders,
  parsePeople,
  type ServingAlbumOptions,
  servingAlbumOf,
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

const identities = new Map([
  [SHARE, ADMIN],
  [BENS_DRIVE, BEN],
]);

function record(overrides: Partial<ServingRecord> = {}): ServingRecord {
  return { id: "album", role: "member", shareKey: SHARE, invite: { owner: ADMIN }, ...overrides };
}

function lists(overrides: Partial<ServingLists> = {}): ServingLists {
  return { members: [SELF, BENS_DRIVE, CYS_DRIVE], viewers: [], removed: [], ...overrides };
}

function known(overrides: Partial<ServingAlbumOptions> = {}): ServingAlbumOptions {
  return {
    lists: lists(),
    openDrives: [],
    adminDrive: SHARE,
    selfDrive: SELF,
    identityOf: (key) => identities.get(key),
    ...overrides,
  };
}

describe("what this phone knows of an album", () => {
  it("knows who holds a listed drive, and which drives have no known holder", () => {
    const { serving, unknownHolders } = servingAlbumOf(record(), known());
    expect([...serving.holders]).toEqual([ADMIN, BEN]);
    expect([...unknownHolders]).toEqual([CYS_DRIVE]);
  });

  it("knows a holder from before the restart, and believes what it read since before that", () => {
    const holders = { [CYS_DRIVE]: CYRUS, [BENS_DRIVE]: CYRUS };
    const { serving, unknownHolders } = servingAlbumOf(record({ holders }), known());
    expect([...serving.holders]).toEqual([ADMIN, BEN, CYRUS]);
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
    const album = servingAlbumOf(
      record({ earlier: [{ key: BENS_DRIVE }] }),
      known({ lists: lists({ members: [SELF] }) }),
    );
    expect(album.serving.holders.has(BEN)).toBe(false);
    expect(album.drives.has(BENS_DRIVE)).toBe(true);
  });

  it("has not read the lists while the album is not open", () => {
    const album = servingAlbumOf(record(), known({ lists: undefined }));
    expect(album.serving.areListsRead).toBe(false);
  });

  it("finds a removed person by the identity on the list, or by their drive", () => {
    const removed = [{ key: CYS_DRIVE, identity: CYRUS, counter: 4 }, { key: BENS_DRIVE }];
    const { serving } = servingAlbumOf(record(), known({ lists: lists({ removed }) }));
    expect([...serving.removed]).toEqual([
      [CYRUS, 4],
      [BEN, undefined],
    ]);
  });

  it("lets in who the Admin accepted or moves along, on the Admin's phone", () => {
    const asked: Partial<ServingRecord> = {
      answers: { [BEN]: "accepted", [ADMIN]: "declined" },
      moving: { [CYRUS]: { key: CYS_DRIVE } },
    };
    const onAdmin = servingAlbumOf(record({ role: "creator", ...asked }), known());
    expect([...onAdmin.serving.arriving]).toEqual([BEN, CYRUS]);
    const onMember = servingAlbumOf(record({ answers: asked.answers }), known());
    expect([...onMember.serving.arriving]).toEqual([]);
  });

  it("holds a Remove on the Admin's phone before the list is written", () => {
    const removals = { [BEN]: { at: 1 } };
    const { serving } = servingAlbumOf(record({ role: "creator", removals }), known());
    expect(serving.removed.has(BEN)).toBe(true);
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
    const { serving } = servingAlbumOf(away, known({ adminDrive: undefined, lists: NO_LISTS }));
    expect([...serving.holders]).toEqual([CYRUS]);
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
    const { drives, serving } = joiningAlbumOf(ask, { saved: [] });
    expect([...drives]).toEqual([SHARE, KEYRING, SELF]);
    expect(decideServing(ADMIN, serving).isServed).toBe(true);
    expect(decideServing(BEN, serving).isServed).toBe(false);
  });

  it("does not take a drive from an album this phone has, whatever the answer names", () => {
    const saved = [servingAlbumOf(record(), known())];
    const answer = { ...ask, owner: CYRUS, adminDrive: BENS_DRIVE };
    expect([...joiningAlbumOf(answer, { saved }).drives]).toEqual([KEYRING]);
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
