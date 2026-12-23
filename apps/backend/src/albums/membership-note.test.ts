import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  addFakeNode,
  createFakeDriveStore,
  createFakeHub,
  type FakeHub,
} from "../../test/fakes/fake-world";
import { createHyperDriveStore } from "../adapters/hyper-drive-store";
import { MAX_MEMBERSHIP_NOTE_CHARS } from "../membership/records";
import type { DriveStore } from "../ports/drive-store";
import {
  checkNote,
  makeNote,
  newerNote,
  nextCounter,
  parseNote,
  type MembershipClaim,
  type MembershipNote,
} from "./membership-note";

const ALBUM = "a".repeat(64);
const OTHER_ALBUM = "b".repeat(64);
const BEN = "c".repeat(64);
const CARL = "d".repeat(64);
const CLAIM: MembershipClaim = { album: ALBUM, identity: BEN, state: "in", counter: 3, at: 5000 };

type Phone = { drives: DriveStore; identity: string };

async function phoneOf(drives: DriveStore): Promise<Phone> {
  return { drives, identity: (await drives.openOwn()).key };
}

function fakePhone(hub: FakeHub): Promise<Phone> {
  return phoneOf(createFakeDriveStore({ hub, node: addFakeNode(hub) }));
}

async function signedBy(phone: Phone, change: Partial<MembershipClaim> = {}) {
  const sign = (message: Uint8Array) => phone.drives.signAsIdentity(message);
  const [error, note] = await makeNote({ ...CLAIM, ...change }, { sign });
  if (error) throw error;
  return note;
}

function errorFor(note: MembershipNote, options: { admin: Phone; album?: string }) {
  const { admin, album = ALBUM } = options;
  const verify = admin.drives.verifyIdentity.bind(admin.drives);
  return checkNote(note, { album, admin: admin.identity, verify })[0]?.message;
}

function parseError(value: unknown) {
  return parseNote(value)[0]?.message;
}

describe("make and check a membership note", () => {
  it("a note survives the way to another phone and checks there", async () => {
    const hub = createFakeHub();
    const [admin, reader] = [await fakePhone(hub), await fakePhone(hub)];
    const made = await signedBy(admin);
    const [error, note] = parseNote(JSON.stringify(made));
    expect(error).toBeNull();
    expect(note).toEqual(made);
    expect(errorFor(note!, { admin: { ...reader, identity: admin.identity } })).toBeUndefined();
  });

  it("signs one fixed text that starts with the context", async () => {
    let signedText = "";
    await makeNote(CLAIM, {
      sign: async (message) => {
        signedText = Buffer.from(message).toString("utf8");
        return [new Error("not needed"), null];
      },
    });
    expect(signedText).toBe(`justus/membership/v1:${ALBUM}:${BEN}:in:3:5000`);
  });

  it("refuses a note signed by somebody else", async () => {
    const hub = createFakeHub();
    const [admin, member] = [await fakePhone(hub), await fakePhone(hub)];
    const notAdmin = "membership note is not signed by the Admin";
    expect(errorFor(await signedBy(member), { admin })).toBe(notAdmin);
    const { publicKey } = await signedBy(admin);
    expect(errorFor({ ...(await signedBy(member)), publicKey }, { admin })).toBe(notAdmin);
  });

  it("refuses a good note of another album", async () => {
    const admin = await fakePhone(createFakeHub());
    expect(errorFor(await signedBy(admin), { admin, album: OTHER_ALBUM })).toBe(
      "membership note is about another album",
    );
  });

  it.each<[string, Partial<Record<keyof MembershipNote, unknown>>]>([
    ["version", { version: 2 }],
    ["album", { album: OTHER_ALBUM }],
    ["identity", { identity: CARL }],
    ["state", { state: "out" }],
    ["counter", { counter: 4 }],
    ["at", { at: 5001 }],
    ["publicKey", { publicKey: "e".repeat(64) }],
    ["signature", { signature: "f".repeat(128) }],
  ])("refuses a note with a changed %s", async (_field, change) => {
    const admin = await fakePhone(createFakeHub());
    const changed = { ...(await signedBy(admin)), ...change } as MembershipNote;
    // Asked about the album it now names, so only the signature can catch a changed album.
    expect(errorFor(changed, { admin, album: changed.album })).toBeDefined();
  });

  it("gives an error value for a wrong claim, and the signer's own error", async () => {
    const admin = await fakePhone(createFakeHub());
    const sign = (message: Uint8Array) => admin.drives.signAsIdentity(message);
    const wrong = [{ counter: 0 }, { counter: 2 ** 53 }, { at: 1.5 }, { album: "abc" }];
    for (const change of wrong) {
      const [error] = await makeNote({ ...CLAIM, ...change }, { sign });
      expect(error?.message).toBe("membership claim has a wrong field");
    }
    const closed = new Error("store is closed");
    expect(await makeNote(CLAIM, { sign: async () => [closed, null] })).toEqual([closed, null]);
  });

  it("works with the real signatures of the drive store", async () => {
    const dir = mkdtempSync(join(tmpdir(), "membership-note-"));
    const stores = ["admin", "member"].map((name) => createHyperDriveStore(join(dir, name)));
    try {
      const [admin, member] = await Promise.all(stores.map((store) => phoneOf(store)));
      const note = await signedBy(admin);
      expect(parseNote(JSON.stringify(note))).toEqual([null, note]);
      expect(errorFor(note, { admin })).toBeUndefined();
      expect(errorFor(note, { admin: member })).toBeDefined();
      expect(errorFor({ ...note, state: "out" }, { admin })).toBeDefined();
    } finally {
      await Promise.all(stores.map((store) => store.close()));
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("which note counts", () => {
  async function winner(one: Partial<MembershipClaim>, two: Partial<MembershipClaim>) {
    const admin = await fakePhone(createFakeHub());
    const [first, second] = [await signedBy(admin, one), await signedBy(admin, two)];
    const newer = newerNote(first, second);
    expect(newerNote(second, first)).toBe(newer);
    return newer.state;
  }

  it("a newer out from a clock set back beats the older in", async () => {
    expect(
      await winner({ state: "in", counter: 1, at: 9000 }, { state: "out", counter: 2, at: 10 }),
    ).toBe("out");
  });

  it("a later in beats the out", async () => {
    expect(await winner({ state: "out", counter: 2 }, { state: "in", counter: 3 })).toBe("in");
  });

  it("out wins on the same counter", async () => {
    expect(
      await winner({ state: "in", counter: 2, at: 9000 }, { state: "out", counter: 2, at: 10 }),
    ).toBe("out");
  });

  it("counts from 1, then one more than the newest known", async () => {
    expect(nextCounter(undefined)).toBe(1);
    expect(nextCounter(await signedBy(await fakePhone(createFakeHub())))).toBe(4);
  });
});

describe("a note from a peer", () => {
  it.each([undefined, null, 7, {}, [], Buffer.from("{}"), "", "nope", "null", "[]", "{}", "1"])(
    "gives an error value for %j",
    (garbage) => {
      expect(parseError(garbage)).toBeDefined();
    },
  );

  it.each<[string, unknown]>([
    ["album", "A".repeat(64)],
    ["album", `${ALBUM}\n`],
    ["identity", "c".repeat(63)],
    ["identity", [BEN]],
    ["state", "IN"],
    ["counter", 0],
    ["counter", 1.5],
    ["counter", "3"],
    ["counter", 2 ** 53],
    ["at", -1],
    ["at", null],
    ["publicKey", "E".repeat(64)],
    ["signature", "f".repeat(127)],
    ["signature", undefined],
  ])("refuses the %s %j", async (field, value) => {
    const note = await signedBy(await fakePhone(createFakeHub()));
    expect(parseError(JSON.stringify({ ...note, [field]: value }))).toBe(
      "membership note has a wrong field",
    );
  });

  it("refuses an unknown version", async () => {
    const note = await signedBy(await fakePhone(createFakeHub()));
    for (const version of [0, 2, "1", undefined])
      expect(parseError(JSON.stringify({ ...note, version }))).toBe(
        "membership note has an unknown version",
      );
  });

  it("refuses a text over the limit, and drops fields it does not know", async () => {
    const note = await signedBy(await fakePhone(createFakeHub()));
    const text = JSON.stringify(note);
    expect(parseError(text.padEnd(MAX_MEMBERSHIP_NOTE_CHARS))).toBeUndefined();
    expect(parseError(text.padEnd(MAX_MEMBERSHIP_NOTE_CHARS + 1))).toBe(
      "membership note is too large",
    );
    expect(parseNote(JSON.stringify({ ...note, extra: 1 }))).toEqual([null, note]);
  });
});
