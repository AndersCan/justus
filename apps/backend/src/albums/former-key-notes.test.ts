import { expect, it } from "vite-plus/test";
import {
  addFakeNode,
  createFakeDriveStore,
  createFakeHub,
  type FakeHub,
} from "../../test/fakes/fake-world";
import type { DriveStore } from "../ports/drive-store";
import {
  formerClaimsOwed,
  formerKeyNotesFor,
  hearFormerKeyNote,
  readFormerKeyNotes,
  withFormerKeyNote,
} from "./former-key-notes";
import { wireTextOf } from "./keep-notes";
import { makeNote, type MembershipClaim, type MembershipNote, parseNote } from "./membership-note";

const FORMER = "a".repeat(64);
const OLDER = "b".repeat(64);
const OTHER_ALBUM = "c".repeat(64);
const BEN = "d".repeat(64);
const CY = "e".repeat(64);
const NOW = 9000;

interface Phone {
  drives: DriveStore;
  identity: string;
}

async function phoneOn(hub: FakeHub): Promise<Phone> {
  const drives = createFakeDriveStore({ hub, node: addFakeNode(hub) });
  return { drives, identity: (await drives.openOwn()).key };
}

async function signedBy(signer: Phone, change: Partial<MembershipClaim> = {}) {
  const claim = { album: FORMER, identity: BEN, state: "out", counter: 1, at: NOW } as const;
  const [error, note] = await makeNote(
    { ...claim, ...change },
    { sign: (message) => signer.drives.signAsIdentity(message) },
  );
  if (error) throw error;
  return note;
}

/** The note as another phone reads it off the wire. */
function sent(note: MembershipNote, phone: Phone): MembershipNote {
  const [error, wire] = parseNote(wireTextOf(note, (key) => phone.drives.discoveryKeyOf(key)));
  if (error) throw error;
  return wire;
}

function hear(wire: MembershipNote, options: { phone: Phone; admin: Phone }) {
  const { drives } = options.phone;
  return hearFormerKeyNote(wire, {
    formerKeys: [OLDER, FORMER],
    admin: options.admin.identity,
    verify: (proof) => drives.verifyIdentity(proof),
    discoveryKeyOf: (key) => drives.discoveryKeyOf(key),
  });
}

it("asks for one note per person removed and former key, without those signed already", async () => {
  const ada = await phoneOn(createFakeHub());
  const notes = [await signedBy(ada)];

  const owed = formerClaimsOwed(notes, {
    removed: [BEN, CY],
    formerKeys: [FORMER, OLDER],
    now: NOW,
  });

  expect(owed.map(({ album, identity }) => [album, identity])).toEqual([
    [OLDER, BEN],
    [FORMER, CY],
    [OLDER, CY],
  ]);
});

it("keeps a note of the Admin about a former key, and nobody else's", async () => {
  const hub = createFakeHub();
  const [ada, cy] = [await phoneOn(hub), await phoneOn(hub)];
  const good = await signedBy(ada);
  const refused = [
    await signedBy(cy),
    await signedBy(ada, { album: OTHER_ALBUM }),
    await signedBy(ada, { state: "in" }),
  ];
  // Signed for another album, sent as if it were about this one.
  const moved = { ...(await signedBy(ada, { album: OTHER_ALBUM })), album: FORMER };

  const heard = [good, ...refused, moved].map((note) => {
    return hear(sent(note, ada), { phone: cy, admin: ada });
  });

  expect(heard).toEqual([good, undefined, undefined, undefined, undefined]);
});

it("gives each person their own note, and a member everybody's, but none about somebody let in again", async () => {
  const ada = await phoneOn(createFakeHub());
  const aboutBen = await signedBy(ada);
  const aboutCy = await signedBy(ada, { identity: CY });
  const notes = [aboutBen, aboutCy];

  expect({
    toBen: formerKeyNotesFor(BEN, { notes, removed: [BEN, CY], isGivenAll: false }),
    toMember: formerKeyNotesFor("f".repeat(64), { notes, removed: [BEN, CY], isGivenAll: true }),
    byMemberToBen: formerKeyNotesFor(BEN, { notes, removed: undefined, isGivenAll: false }),
    toBenLetInAgain: formerKeyNotesFor(BEN, { notes, removed: [CY], isGivenAll: true }),
  }).toEqual({
    toBen: [aboutBen],
    toMember: [aboutBen, aboutCy],
    byMemberToBen: [aboutBen],
    toBenLetInAgain: [aboutCy],
  });
});

it("reads saved notes back without damaged ones, and keeps one per person and key", async () => {
  const ada = await phoneOn(createFakeHub());
  const note = await signedBy(ada);
  const isIn = await signedBy(ada, { state: "in" });

  const read = readFormerKeyNotes([note, isIn, { ...note, signature: "x" }, 7]);

  expect({ read, broken: readFormerKeyNotes("x"), again: withFormerKeyNote(read, note) }).toEqual({
    read: [note],
    broken: [],
    again: [note],
  });
});
