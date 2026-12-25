import { err, ok } from "@ekrooh/bare/core";
import { describe, expect, test } from "vite-plus/test";
import {
  createPictureSharing,
  type PictureMessage,
  type Relation,
  type SharingStore,
} from "./sharing";

const ADA = "a".repeat(64);
const BEN = "b".repeat(64);
const CAT = "c".repeat(64);
const OWN_JPEG = new Uint8Array([0xff, 0xd8, 1, 2]);
const JPEG_1 = new Uint8Array([0xff, 0xd8, 1, 2, 3]);
const JPEG_2 = new Uint8Array([0xff, 0xd8, 9, 9]);

interface SameOptions {
  other: Uint8Array | undefined;
}

function same(bytes: Uint8Array | undefined, options: SameOptions): boolean {
  const other = options.other;
  if (bytes === undefined || other === undefined) return bytes === other;
  return bytes.length === other.length && bytes.every((byte, index) => byte === other[index]);
}

/** An in-memory picture store with the same contract as the file store. */
function memoryStore(): { store: SharingStore; pictures: Map<string, Uint8Array> } {
  let own: Uint8Array | undefined;
  const pictures = new Map<string, Uint8Array>();
  const store: SharingStore = {
    own: () => own,
    setOwn(bytes) {
      const before = own;
      own = bytes;
      return ok(!same(before, { other: bytes }));
    },
    of: (identity) => pictures.get(identity),
    set({ identity, bytes }) {
      const before = pictures.get(identity);
      if (bytes === undefined) pictures.delete(identity);
      else pictures.set(identity, bytes);
      return ok(!same(before, { other: bytes }));
    },
    identities: () => [...pictures.keys()],
  };
  return { store, pictures };
}

function harness() {
  const relations = new Map<string, Relation>();
  const sent: PictureMessage[] = [];
  const changed: string[] = [];
  const { store, pictures } = memoryStore();
  const sharing = createPictureSharing({
    store,
    relationOf: (identity) => relations.get(identity) ?? "stranger",
    send: (message) => sent.push(message),
    onChanged: (identity) => changed.push(identity),
  });
  return { relations, sent, changed, pictures, store, ...sharing };
}

const conn1 = 1;
const conn2 = 2;
const conn3 = 3;

describe("picture sharing", () => {
  test("a close person gets our picture when proven", () => {
    const world = harness();
    world.relations.set(ADA, "close");
    world.store.setOwn(OWN_JPEG);
    world.proven({ conn: conn1, identity: ADA });
    expect(world.sent).toEqual([{ conn: conn1, picture: OWN_JPEG }]);
  });

  test("a close person with no own picture gets the empty message", () => {
    const world = harness();
    world.relations.set(ADA, "close");
    world.proven({ conn: conn1, identity: ADA });
    expect(world.sent).toEqual([{ conn: conn1, picture: undefined }]);
  });

  test("a stranger's, an unknown's and an unproven peer's picture is not stored, and ours is never sent to them", () => {
    const world = harness();
    world.relations.set(BEN, "stranger");
    world.relations.set(CAT, "unknown");
    world.store.setOwn(OWN_JPEG);
    world.proven({ conn: conn1, identity: BEN });
    world.proven({ conn: conn2, identity: CAT });
    world.received({ conn: conn1, picture: JPEG_1 });
    world.received({ conn: conn2, picture: JPEG_1 });
    world.received({ conn: conn3, picture: JPEG_1 });
    world.recheck();
    expect(world.pictures.size).toBe(0);
    expect(world.changed).toEqual([]);
    expect(world.sent.filter((message) => message.picture !== undefined)).toEqual([]);
  });

  test("a held picture of an unknown is taken once a recheck says close", () => {
    const world = harness();
    world.relations.set(CAT, "unknown");
    world.proven({ conn: conn1, identity: CAT });
    world.received({ conn: conn1, picture: JPEG_1 });
    expect(world.pictures.has(CAT)).toBe(false);
    world.relations.set(CAT, "close");
    world.recheck();
    expect({ held: world.pictures.get(CAT), changed: world.changed }).toEqual({
      held: JPEG_1,
      changed: [CAT],
    });
  });

  test("a person who removes their picture while unknown has none once they are close", () => {
    const world = harness();
    world.store.set({ identity: CAT, bytes: JPEG_1 });
    world.relations.set(CAT, "unknown");
    world.proven({ conn: conn1, identity: CAT });
    world.received({ conn: conn1, picture: undefined });
    expect(world.pictures.has(CAT)).toBe(true);
    world.relations.set(CAT, "close");
    world.recheck();
    expect(world.pictures.has(CAT)).toBe(false);
  });

  test("a picture sent before we added the person shows once we add them", () => {
    const world = harness();
    world.proven({ conn: conn1, identity: BEN });
    world.received({ conn: conn1, picture: JPEG_1 });
    world.recheck();
    expect(world.pictures.has(BEN)).toBe(false);
    world.relations.set(BEN, "close");
    world.recheck();
    expect(world.pictures.get(BEN)).toEqual(JPEG_1);
  });

  test("a stranger who connects is told to drop our picture", () => {
    const world = harness();
    world.store.setOwn(OWN_JPEG);
    world.proven({ conn: conn1, identity: BEN });
    expect(world.sent).toEqual([{ conn: conn1, picture: undefined }]);
  });

  test("a picture that cannot be saved is not sent", () => {
    const { store } = memoryStore();
    const sent: PictureMessage[] = [];
    const sharing = createPictureSharing({
      store: { ...store, setOwn: () => err("test.disk-full", "disk full") },
      relationOf: () => "close",
      send: (message) => sent.push(message),
      onChanged: () => {},
    });
    sharing.proven({ conn: conn1, identity: ADA });
    sent.length = 0;
    const saved = sharing.setOwn(JPEG_1);
    expect(saved[0]?.code).toBe("test.disk-full");
    expect(sent).toEqual([]);
  });

  test("close becoming stranger: the empty message goes out once, their picture is deleted, a second recheck does nothing", () => {
    const world = harness();
    world.relations.set(ADA, "close");
    world.store.setOwn(OWN_JPEG);
    world.proven({ conn: conn1, identity: ADA });
    world.received({ conn: conn1, picture: JPEG_2 });
    expect(world.pictures.get(ADA)).toEqual(JPEG_2);
    world.sent.length = 0;
    world.changed.length = 0;

    world.relations.set(ADA, "stranger");
    world.recheck();
    expect(world.sent).toEqual([{ conn: conn1, picture: undefined }]);
    expect(world.pictures.has(ADA)).toBe(false);
    expect(world.changed).toEqual([ADA]);

    world.recheck();
    expect(world.sent).toEqual([{ conn: conn1, picture: undefined }]);
    expect(world.changed).toEqual([ADA]);
  });

  test("an offline stranger's stored picture is deleted on recheck; an offline unknown's is kept", () => {
    const world = harness();
    world.store.set({ identity: BEN, bytes: JPEG_1 });
    world.store.set({ identity: CAT, bytes: JPEG_1 });
    world.relations.set(BEN, "stranger");
    world.relations.set(CAT, "unknown");
    world.recheck();
    expect({
      strangerKept: world.pictures.has(BEN),
      unknownKept: world.pictures.get(CAT),
      changed: world.changed,
    }).toEqual({
      strangerKept: false,
      unknownKept: JPEG_1,
      changed: [BEN],
    });
  });

  test("setOwn reaches every connected close person and nobody else", () => {
    const world = harness();
    world.relations.set(ADA, "close");
    world.relations.set(BEN, "stranger");
    world.relations.set(CAT, "close");
    world.proven({ conn: conn1, identity: ADA });
    world.proven({ conn: conn2, identity: BEN });
    world.proven({ conn: conn3, identity: CAT });
    world.sent.length = 0;
    world.setOwn(JPEG_2);
    expect(world.sent).toEqual([
      { conn: conn1, picture: JPEG_2 },
      { conn: conn3, picture: JPEG_2 },
    ]);
  });

  test("two connections of one person: closing one keeps the other working", () => {
    const world = harness();
    world.relations.set(ADA, "close");
    world.proven({ conn: conn1, identity: ADA });
    world.proven({ conn: conn2, identity: ADA });
    world.closed(conn1);
    world.received({ conn: conn2, picture: JPEG_1 });
    expect(world.pictures.get(ADA)).toEqual(JPEG_1);
    world.sent.length = 0;
    world.setOwn(JPEG_2);
    expect(world.sent).toEqual([{ conn: conn2, picture: JPEG_2 }]);
  });

  test("the same picture again gives no onChanged", () => {
    const world = harness();
    world.relations.set(ADA, "close");
    world.proven({ conn: conn1, identity: ADA });
    world.received({ conn: conn1, picture: JPEG_1 });
    world.received({ conn: conn1, picture: JPEG_1 });
    expect(world.changed).toEqual([ADA]);
  });

  test("recheck called from inside onChanged does not loop", () => {
    const relations = new Map<string, Relation>([[ADA, "close"]]);
    const { store } = memoryStore();
    const calls: string[] = [];
    const sharing = createPictureSharing({
      store,
      relationOf: (identity) => relations.get(identity) ?? "stranger",
      send: () => {},
      onChanged: (identity) => {
        calls.push(identity);
        sharing.recheck();
      },
    });
    sharing.proven({ conn: conn1, identity: ADA });
    sharing.received({ conn: conn1, picture: JPEG_1 });
    expect(calls).toEqual([ADA]);
  });
});
