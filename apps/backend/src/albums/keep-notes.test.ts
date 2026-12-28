import { describe, expect, it } from "vite-plus/test";
import {
  addFakeNode,
  createFakeDriveStore,
  createFakeHub,
  type FakeHub,
} from "../../test/fakes/fake-world";
import type { DriveStore } from "../ports/drive-store";
import { MAX_KNOWN_PEOPLE } from "./album-standings";
import {
  leaveSeenIn,
  nextClaim,
  notesFor,
  notesToWrite,
  putNote,
  readSavedNotes,
  receiveNote,
  type SavedNotes,
  wireTextOf,
} from "./keep-notes";
import { makeNote, type MembershipClaim, type MembershipNote, parseNote } from "./membership-note";

const ALBUM = "a".repeat(64);
const OTHER_ALBUM = "b".repeat(64);
const STRANGER = "e".repeat(64);
const NOW = 9000;

interface Phone {
  drives: DriveStore;
  identity: string;
}

interface World {
  ada: Phone;
  ben: Phone;
  cy: Phone;
}

interface Arrival {
  /** Whose phone gets the note. */
  at: Phone;
  from: Phone;
  admin?: Phone;
  /** The phone whose place the Admin's took. */
  before?: Phone;
  notes?: SavedNotes;
}

interface StartOptions {
  listed: (string | undefined)[];
}

async function phoneOn(hub: FakeHub): Promise<Phone> {
  const drives = createFakeDriveStore({ hub, node: addFakeNode(hub) });
  return { drives, identity: (await drives.openOwn()).key };
}

/** Ada is the Admin; Ben and Cy are members. */
async function world(): Promise<World> {
  const hub = createFakeHub();
  return { ada: await phoneOn(hub), ben: await phoneOn(hub), cy: await phoneOn(hub) };
}

async function sign(signer: Phone, claim: MembershipClaim): Promise<MembershipNote> {
  const [error, note] = await makeNote(claim, {
    sign: (message) => signer.drives.signAsIdentity(message),
  });
  if (error) throw error;
  return note;
}

function noteBy(signer: Phone, change: Partial<MembershipClaim>): Promise<MembershipNote> {
  return sign(signer, {
    album: ALBUM,
    identity: STRANGER,
    state: "in",
    counter: 1,
    at: 1,
    ...change,
  });
}

function saved(...notes: MembershipNote[]): SavedNotes {
  let all: SavedNotes = {};
  for (const note of notes) all = putNote(all, note);
  return all;
}

/** Sends `note` the whole way: to its wire text, read again, and into the album at `at`. */
function arrive(note: MembershipNote, arrival: Arrival) {
  const { at, from, admin, before, notes = {} } = arrival;
  function discoveryKeyOf(key: string) {
    return at.drives.discoveryKeyOf(key);
  }
  const [error, wire] = parseNote(wireTextOf(note, discoveryKeyOf));
  if (error) throw error;
  return receiveNote(wire, {
    album: {
      shareKey: ALBUM,
      notes,
      ...(admin ? { admin: admin.identity } : {}),
      ...(before ? { adminsBefore: [before.identity] } : {}),
    },
    sender: from.identity,
    self: at.identity,
    verify: (proof) => at.drives.verifyIdentity(proof),
    discoveryKeyOf,
  });
}

function refusal(note: MembershipNote, arrival: Arrival): string | undefined {
  return arrive(note, arrival)[0]?.message;
}

describe("receiveNote", () => {
  it("refuses somebody new once it has notes about too many people, but hears of who it knows", async () => {
    const { ada, ben } = await world();
    const known = await noteBy(ada, {});
    const others = Array.from({ length: MAX_KNOWN_PEOPLE }, (_, at) => {
      return { ...known, identity: at.toString(16).padStart(64, "0") };
    });
    const notes = saved(known, ...others);
    const arrival = { at: ben, from: ada, admin: ada, notes };
    const somebodyNew = await noteBy(ada, { identity: "d".repeat(64), state: "out" });
    expect(refusal(somebodyNew, arrival)).toBe("too many people in the album's notes");
    const newer = await noteBy(ada, { state: "out", counter: 2 });
    expect(arrive(newer, arrival)[1]?.isKept).toBe(true);
    const aboutBen = await noteBy(ada, { identity: ben.identity });
    expect(arrive(aboutBen, arrival)[1]?.isKept).toBe(true);
  });

  it('still believes an "out" of the phone whose place the Admin\'s took, but no "in"', async () => {
    const { ada, ben, cy: fresh } = await world();
    const arrival = { at: ben, from: ben, admin: fresh, before: ada };
    const out = await noteBy(ada, { state: "out", counter: 2 });
    expect(arrive(out, arrival)[1]?.isKept).toBe(true);
    expect(refusal(out, { ...arrival, before: undefined })).toContain("not signed by the Admin");
    const isIn = await noteBy(ada, { counter: 9 });
    expect(refusal(isIn, arrival)).toBeDefined();
  });

  it("compares the counters of one Admin's phones", async () => {
    const { ada, ben, cy: fresh } = await world();
    const known = { at: ben, from: fresh, admin: fresh, before: ada };
    const notes = saved(await noteBy(ada, { identity: ben.identity, state: "out", counter: 2 }));
    // From an old copy of the lists.
    const old = await noteBy(fresh, { identity: ben.identity, counter: 1 });
    expect(arrive(old, { ...known, notes })[1]?.isKept).toBe(false);
    const byHand = await noteBy(fresh, { identity: ben.identity, counter: 3 });
    expect(arrive(byHand, { ...known, notes })[1]?.isKept).toBe(true);
    // The same word, now signed by the phone that is Admin.
    const same = await noteBy(fresh, { identity: ben.identity, state: "out", counter: 2 });
    expect(arrive(same, { ...known, notes })[1]?.isKept).toBe(true);
    const back = { ...known, notes: saved(same) };
    expect(
      arrive(await noteBy(ada, { identity: ben.identity, state: "out", counter: 2 }), back)[1]
        ?.isKept,
    ).toBe(false);
  });

  it("keeps a member's own note with the share key put back", async () => {
    const { ada, ben, cy } = await world();
    const note = await noteBy(ada, { identity: cy.identity });
    expect(arrive(note, { at: ben, from: cy, admin: ada })).toEqual([
      null,
      { isKept: true, notes: saved(note), identity: cy.identity, amRemoved: false },
    ]);
  });

  it("tells the removed person, also when another member brings the note", async () => {
    const { ada, ben, cy } = await world();
    const wasIn = await noteBy(ada, { identity: ben.identity, counter: 1 });
    const out = await noteBy(ada, { identity: ben.identity, state: "out", counter: 2 });
    for (const from of [ada, cy]) {
      const [, got] = arrive(out, { at: ben, from, admin: ada, notes: saved(wasIn) });
      expect(got).toEqual({
        isKept: true,
        notes: saved(out),
        identity: ben.identity,
        amRemoved: true,
      });
    }
  });

  it('keeps an "out" about a third person without counting itself removed', async () => {
    const { ada, ben, cy } = await world();
    const out = await noteBy(ada, { identity: cy.identity, state: "out" });
    const [, got] = arrive(out, { at: ben, from: ada, admin: ada });
    expect(got).toMatchObject({ isKept: true, notes: saved(out), amRemoved: false });
  });

  it("does not count itself removed by an old own note when a note is about someone else", async () => {
    const { ada, ben, cy } = await world();
    const mine = await noteBy(ada, { identity: ben.identity, state: "out" });
    const note = await noteBy(ada, { identity: cy.identity, state: "out" });
    const [, got] = arrive(note, { at: ben, from: ada, admin: ada, notes: saved(mine) });
    expect(got).toMatchObject({ isKept: true, amRemoved: false });
  });

  it("changes nothing when an older note is replayed", async () => {
    const { ada, ben, cy } = await world();
    const about = { identity: ben.identity };
    const oldOut = await noteBy(ada, { ...about, state: "out", counter: 2 });
    const oldIn = await noteBy(ada, { ...about, state: "in", counter: 1 });
    const letBackIn = saved(await noteBy(ada, { ...about, state: "in", counter: 3 }));
    const removed = saved(oldOut);
    expect(arrive(oldOut, { at: ben, from: cy, admin: ada, notes: letBackIn })[1]).toEqual({
      isKept: false,
      notes: letBackIn,
      identity: ben.identity,
      amRemoved: false,
    });
    expect(arrive(oldIn, { at: cy, from: ben, admin: ada, notes: removed })[1]).toEqual({
      isKept: false,
      notes: removed,
      identity: ben.identity,
      amRemoved: false,
    });
  });

  it("reports the same note as not news, and still as removed", async () => {
    const { ada, ben } = await world();
    const out = await noteBy(ada, { identity: ben.identity, state: "out" });
    const [, got] = arrive(out, { at: ben, from: ada, admin: ada, notes: saved(out) });
    expect(got).toMatchObject({ isKept: false, amRemoved: true });
  });

  it('on the same counter "out" beats "in", whichever came first', async () => {
    const { ada, ben, cy } = await world();
    const isIn = await noteBy(ada, { identity: ben.identity, state: "in" });
    const out = await noteBy(ada, { identity: ben.identity, state: "out" });
    const [, first] = arrive(out, { at: cy, from: ada, admin: ada, notes: saved(isIn) });
    const [, second] = arrive(isIn, { at: cy, from: ben, admin: ada, notes: saved(out) });
    expect(first).toMatchObject({ isKept: true, notes: saved(out) });
    expect(second).toMatchObject({ isKept: false, notes: saved(out) });
  });

  it("refuses a note signed by an ordinary member", async () => {
    const { ada, ben, cy } = await world();
    const forged = await noteBy(cy, { identity: ben.identity, state: "out", counter: 9 });
    expect(refusal(forged, { at: ben, from: cy, admin: ada })).toBe(
      "membership note is not signed by the Admin",
    );
  });

  it("refuses a note by a former Admin", async () => {
    const { ada, ben, cy } = await world();
    const late = await noteBy(ada, { identity: ben.identity, state: "out", counter: 9 });
    expect(refusal(late, { at: ben, from: ada, admin: cy })).toBe(
      "membership note is not signed by the Admin",
    );
  });

  it("takes the new Admin's note over a former Admin's with a higher counter", async () => {
    const { ada, ben, cy } = await world();
    const former = await noteBy(ada, { identity: ben.identity, state: "in", counter: 7 });
    const out = await noteBy(cy, { identity: ben.identity, state: "out", counter: 2 });
    const [, got] = arrive(out, { at: ben, from: cy, admin: cy, notes: saved(former) });
    expect(got).toMatchObject({ isKept: true, notes: saved(out), amRemoved: true });
  });

  it("refuses a note about another album", async () => {
    const { ada, ben } = await world();
    const note = await noteBy(ada, { album: OTHER_ALBUM, identity: ben.identity, state: "out" });
    expect(refusal(note, { at: ben, from: ada, admin: ada })).toBe(
      "membership note is about another album",
    );
  });

  it("refuses a note of another album that is relabelled on the way", async () => {
    const { ada, ben } = await world();
    const note = await noteBy(ada, { album: OTHER_ALBUM, identity: ben.identity, state: "out" });
    expect(refusal({ ...note, album: ALBUM }, { at: ben, from: ada, admin: ada })).toBe(
      "membership note is not signed by the Admin",
    );
  });

  it('refuses an "in" note about somebody else, also from the Admin', async () => {
    const { ada, ben, cy } = await world();
    const note = await noteBy(ada, { identity: STRANGER });
    for (const from of [ada, cy]) {
      expect(refusal(note, { at: ben, from, admin: ada })).toBe('an "in" note about somebody else');
    }
  });

  it("refuses every note while the Admin is not known", async () => {
    const { ada, ben } = await world();
    const note = await noteBy(ada, { identity: ben.identity });
    expect(refusal(note, { at: ben, from: ada })).toBe("the album's Admin is not known");
  });
});

describe("wireTextOf", () => {
  it("does not hold the share key", async () => {
    const { ada, ben } = await world();
    const note = await noteBy(ada, { identity: ben.identity });
    const text = wireTextOf(note, (key) => ada.drives.discoveryKeyOf(key));
    expect(JSON.parse(text)).toEqual({ ...note, album: ada.drives.discoveryKeyOf(ALBUM) });
    expect(text.includes(ALBUM)).toBe(false);
  });
});

describe("readSavedNotes", () => {
  it("reads back what was saved, and drops only the bad entries", async () => {
    const { ada, ben, cy } = await world();
    const good = await noteBy(ada, { identity: ben.identity });
    const bad = await noteBy(ada, { identity: cy.identity });
    const text = JSON.stringify({
      [ben.identity]: good,
      [cy.identity]: { ...bad, counter: 0 },
      [STRANGER]: bad,
      garbage: "x",
      ["f".repeat(64)]: null,
    });
    expect(readSavedNotes(JSON.parse(text), { shareKey: ALBUM })).toEqual(saved(good));
  });

  it("drops the notes of an earlier share key", async () => {
    const { ada, ben } = await world();
    const notes = saved(await noteBy(ada, { identity: ben.identity }));
    expect(readSavedNotes(notes, { shareKey: OTHER_ALBUM })).toEqual({});
  });

  it.each([undefined, null, "x", 3, []])("reads %j as no notes", (damaged) => {
    expect(readSavedNotes(damaged, { shareKey: ALBUM })).toEqual({});
  });
});

describe("notesFor", () => {
  /** Ben and Cy are in, Dan is out. */
  async function threeNotes() {
    const people = await world();
    const { ada, ben, cy } = people;
    const benIn = await noteBy(ada, { identity: ben.identity });
    const cyIn = await noteBy(ada, { identity: cy.identity });
    const danOut = await noteBy(ada, { identity: "d".repeat(64), state: "out", counter: 2 });
    const album = {
      shareKey: ALBUM,
      admin: ada.identity,
      notes: saved(benIn, cyIn, danOut),
    };
    return { ...people, benIn, cyIn, danOut, album };
  }

  it('the Admin gives a member their own note and every "out" note', async () => {
    const { ada, ben, benIn, danOut, album } = await threeNotes();
    const options = { album, self: ada.identity, sharesAlbum: true };
    expect(notesFor(ben.identity, options)).toEqual([benIn, danOut]);
  });

  it('the Admin gives a removed person only their own "out"', async () => {
    const { ada, danOut, album } = await threeNotes();
    const elsewhere = await noteBy(ada, { identity: STRANGER, state: "out" });
    const notes = putNote(album.notes, elsewhere);
    const options = { album: { ...album, notes }, self: ada.identity, sharesAlbum: false };
    expect(notesFor(danOut.identity, options)).toEqual([danOut]);
  });

  it('a member shows its own "in" to the people of the album and to the Admin', async () => {
    const { ada, ben, cy, benIn, album } = await threeNotes();
    const self = ben.identity;
    expect(notesFor(cy.identity, { album, self, sharesAlbum: true })).toEqual([benIn]);
    expect(notesFor(ada.identity, { album, self, sharesAlbum: false })).toEqual([benIn]);
  });

  it('a member hands a removed person their "out", and nothing else', async () => {
    const { ben, danOut, album } = await threeNotes();
    for (const sharesAlbum of [true, false]) {
      const options = { album, self: ben.identity, sharesAlbum };
      expect(notesFor(danOut.identity, options)).toEqual([danOut]);
    }
  });

  it('a removed member does not show its "out"', async () => {
    const { cy, danOut, album } = await threeNotes();
    const options = { album, self: danOut.identity, sharesAlbum: true };
    expect(notesFor(cy.identity, options)).toEqual([]);
  });

  it("nobody gives an outsider anything", async () => {
    const { ada, ben, album } = await threeNotes();
    for (const self of [ada.identity, ben.identity]) {
      expect(notesFor(STRANGER, { album, self, sharesAlbum: false })).toEqual([]);
    }
  });

  it("gives nothing to another phone of the same identity", async () => {
    const { ben, album } = await threeNotes();
    const options = { album, self: ben.identity, sharesAlbum: true };
    expect(notesFor(ben.identity, options)).toEqual([]);
  });
});

describe("notesToWrite", () => {
  function startOf(phone: Phone, options: StartOptions) {
    return {
      self: phone.identity,
      listed: options.listed,
      now: NOW,
      verify: phone.drives.verifyIdentity.bind(phone.drives),
    };
  }

  it('writes one "in" for each listed person with a known identity and no note', async () => {
    const { ada, ben, cy } = await world();
    const notes = saved(await noteBy(ada, { identity: cy.identity }));
    const album = { shareKey: ALBUM, admin: ada.identity, notes };
    const listed = [ada.identity, ben.identity, undefined, cy.identity, ben.identity];
    expect(notesToWrite(album, startOf(ada, { listed }))).toEqual([
      { album: ALBUM, identity: ben.identity, state: "in", counter: 1, at: NOW },
    ]);
  });

  it('leaves an own "out" of a listed person: the Remove may be half done', async () => {
    const { ada, ben } = await world();
    const notes = saved(await noteBy(ada, { identity: ben.identity, state: "out" }));
    const album = { shareKey: ALBUM, admin: ada.identity, notes };
    expect(notesToWrite(album, startOf(ada, { listed: [ben.identity] }))).toEqual([]);
  });

  it('leaves an "out" of the phone whose place this one took, and signs its "in" again', async () => {
    const { ada, ben, cy: fresh } = await world();
    const notes = saved(
      await noteBy(ada, { identity: ben.identity, state: "out", counter: 2 }),
      await noteBy(ada, { counter: 3 }),
    );
    const album = {
      shareKey: ALBUM,
      admin: fresh.identity,
      adminsBefore: [ada.identity],
      notes,
    };
    expect(notesToWrite(album, startOf(fresh, { listed: [ben.identity, STRANGER] }))).toEqual([
      { album: ALBUM, identity: STRANGER, state: "in", counter: 4, at: NOW },
    ]);
  });

  it("after a handover writes again over the former Admin's notes, with a higher counter", async () => {
    const { ada, ben, cy } = await world();
    const notes = saved(await noteBy(ada, { identity: ben.identity, counter: 4 }));
    const album = { shareKey: ALBUM, admin: cy.identity, notes };
    expect(notesToWrite(album, startOf(cy, { listed: [ben.identity] }))).toEqual([
      { album: ALBUM, identity: ben.identity, state: "in", counter: 5, at: NOW },
    ]);
  });

  it("writes nothing on a phone that is not the Admin's", async () => {
    const { ada, ben, cy } = await world();
    const album = { shareKey: ALBUM, admin: ada.identity, notes: {} };
    expect(notesToWrite(album, startOf(ben, { listed: [cy.identity] }))).toEqual([]);
  });
});

describe("nextClaim", () => {
  it("counts on from the newest note, so the new one wins", async () => {
    const { ada, ben } = await world();
    const known = await noteBy(ada, { identity: ben.identity, counter: 4 });
    const album = { shareKey: ALBUM, admin: ada.identity, notes: saved(known) };
    const claim = nextClaim(album, { identity: ben.identity, state: "out", now: NOW });
    expect(claim).toMatchObject({ state: "out", counter: 5, at: NOW });
    const out = await sign(ada, claim);
    const [, got] = arrive(out, { at: ben, from: ada, admin: ada, notes: album.notes });
    expect(got?.amRemoved).toBe(true);
  });
});

describe("leaveSeenIn", () => {
  interface Wait {
    from: Phone;
    /** The note Ben had when he left. */
    had?: MembershipNote;
  }

  function seen(people: World, options: Wait & { note: MembershipNote }) {
    const { ada, ben } = people;
    const { from, had, note } = options;
    return leaveSeenIn(note, {
      album: { shareKey: ALBUM, admin: ada.identity, notes: had ? saved(had) : {} },
      sender: from.identity,
      self: ben.identity,
      verify: (proof) => ben.drives.verifyIdentity(proof),
      discoveryKeyOf: (key) => key,
    });
  }

  it('takes an "out" newer than the "in" from any phone', async () => {
    const people = await world();
    const { ada, ben, cy } = people;
    const had = await noteBy(ada, { identity: ben.identity, counter: 3 });
    const note = await noteBy(ada, { identity: ben.identity, state: "out", counter: 4 });
    expect(seen(people, { from: ada, had, note })).toEqual(note);
    expect(seen(people, { from: cy, had, note })).toEqual(note);
  });

  it('keeps waiting on an "out" from an earlier Remove', async () => {
    const people = await world();
    const { ada, ben, cy } = people;
    const had = await noteBy(ada, { identity: ben.identity, counter: 3 });
    const note = await noteBy(ada, { identity: ben.identity, state: "out", counter: 2 });
    expect(seen(people, { from: cy, had, note })).toBeUndefined();
  });

  it('without an "in" believes only the Admin\'s own phone', async () => {
    const people = await world();
    const { ada, ben, cy } = people;
    const note = await noteBy(ada, { identity: ben.identity, state: "out", counter: 2 });
    expect(seen(people, { from: cy, note })).toBeUndefined();
    expect(seen(people, { from: ada, note })).toEqual(note);
  });

  it('keeps waiting on a note about somebody else, an own "in", or one the Admin did not sign', async () => {
    const people = await world();
    const { ada, ben, cy } = people;
    const notes = [
      await noteBy(ada, { identity: cy.identity, state: "out", counter: 9 }),
      await noteBy(ada, { identity: ben.identity, counter: 9 }),
      await noteBy(cy, { identity: ben.identity, state: "out", counter: 9 }),
    ];
    for (const note of notes) expect(seen(people, { from: ada, note })).toBeUndefined();
  });
});
