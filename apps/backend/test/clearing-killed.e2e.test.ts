/** Two phones with real drives clear the same photos, and are closed at any moment and started again: no photo is lost. */
import * as nodeFs from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, expect, it } from "vite-plus/test";
import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { clearPhotos, type CopiesPort, finishClears } from "../src/originals/clear-photos.ts";
import { type ClearedRef, createClearedList } from "../src/originals/cleared-list.ts";
import type { HoldAnswer, HoldAsk } from "../src/originals/hold-messages.ts";
import { heldPath } from "../src/photos/holders.ts";
import type { Drive } from "../src/ports/drive-store.ts";
import { type SlowLink, slowLink } from "./slow-link.ts";

const ALBUM = "a".repeat(64);
const WAIT = { timeoutMs: 5_000 };
const PHOTO_BYTES = 70_000;
const DELAY_MS = 5;
const undo: Array<() => unknown> = [];

afterEach(async () => {
  for (const run of undo.splice(0).reverse()) await run();
});

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Mulberry32: the same numbers for the same seed. */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

interface Life {
  store: HyperDriveStore;
  /** Ada's drive with the photos, on this phone. */
  photos: Drive;
  /** The drive with this phone's notes: for Ada the one with the photos, so each note makes Ben's index late. */
  notes: Drive;
  port: CopiesPort;
  listeners: Set<(answer: HoldAnswer, conn: number) => void>;
  isOver: boolean;
}

interface Phone {
  dir: string;
  life: Life | undefined;
}

let driveKey = "";

function refOf(id: string): ClearedRef {
  return { folderId: "trip", driveKey, id };
}

function pathOf(id: string): string {
  return `/photos/${id}.jpg`;
}

function noteOf(id: string): string {
  return String(heldPath(id));
}

function newPhone(): Phone {
  const dir = nodeFs.mkdtempSync(join(tmpdir(), "justus-killed-"));
  const phone: Phone = { dir, life: undefined };
  undo.push(
    () => nodeFs.rmSync(dir, { recursive: true, force: true }),
    () => close(phone),
  );
  return phone;
}

async function start(phone: Phone, isAda: boolean): Promise<Life> {
  const store = createHyperDriveStore(join(phone.dir, "store"));
  const own = await store.openOwn("album");
  if (isAda) driveKey = own.key;
  const [failed, photos] = isAda ? [null, own] : await store.open(driveKey, WAIT);
  if (failed) throw failed;
  const file = join(phone.dir, "cleared.json");
  const fs = {
    ...nodeFs,
    renameSync(from: string, to: string) {
      if (life.isOver) throw new Error("the app is closed");
      nodeFs.renameSync(from, to);
    },
  };
  const life: Life = {
    store,
    photos,
    notes: own,
    listeners: new Set(),
    isOver: false,
    port: {
      cleared: createClearedList({ fs: fs as never, file }),
      fileOf: ({ id }) => ({
        // Every round fetches photos again, and those would all count as in use.
        drive: { ...photos, sentWithin: () => Promise.resolve(false) },
        path: pathOf(id),
        bytes: PHOTO_BYTES,
      }),
      withdrawNote: ({ id }) => own.del(noteOf(id)),
      putNoteBack: ({ id }) => own.put(noteOf(id), Buffer.from("1")),
      stopUsing: () => {},
      giveSpaceBack: () => Promise.resolve("given"),
    },
  };
  phone.life = life;
  return life;
}

async function close(phone: Phone): Promise<void> {
  const { life } = phone;
  phone.life = undefined;
  if (!life) return;
  life.isOver = true;
  await life.store.close();
}

async function isHeld(life: Life, id: string): Promise<boolean> {
  const isNoted = await life.notes.has(noteOf(id));
  const whole = await life.photos.wholeHere(pathOf(id), { bytes: PHOTO_BYTES });
  return whole === "here" && isNoted && !life.port.cleared.has(refOf(id));
}

/** Hands an ask or an answer to the other phone, as long as that runs. */
async function deliver(message: HoldAsk | HoldAnswer, to: Phone, from: Phone): Promise<void> {
  await pause(DELAY_MS);
  const { life } = to;
  if (!life || life.isOver) return;
  if (message.kind === "holdAnswer") {
    for (const listener of life.listeners) listener(message, 1);
    return;
  }
  const photos: HoldAsk["photos"] = [];
  for (const photo of message.photos) {
    // The store may close meanwhile.
    if (await isHeld(life, photo.id).catch(() => false)) photos.push(photo);
  }
  if (!life.isOver) await deliver({ ...message, kind: "holdAnswer", photos }, from, to);
}

let asks = 0;

function clearOn(phone: Phone, options: { other: Phone; ids: readonly string[] }) {
  const { other, ids } = options;
  const { life } = phone;
  if (!life) throw new Error("the phone is off");
  return clearPhotos(ids.map(refOf), {
    ...life.port,
    album: ALBUM,
    discoveryKeyOf: life.store.discoveryKeyOf,
    newAskId: () => String(++asks),
    phones: () => (other.life ? [{ conn: 1, identity: "other" }] : []),
    send(_conn, ask) {
      void deliver(ask, other, phone);
      return true;
    },
    onAnswer(listener) {
      life.listeners.add(listener);
      return () => life.listeners.delete(listener);
    },
    onProgress: () => {},
  });
}

function link(ada: Life, ben: Life): SlowLink {
  return slowLink(ada.store as never, ben.store as never, { mbit: 200, delayMs: DELAY_MS });
}

/** Ada's drive with these photos, whole and noted on both phones. */
async function shared(ids: readonly string[]) {
  const [ada, ben] = [newPhone(), newPhone()];
  const adas = await start(ada, true);
  const bens = await start(ben, false);
  for (const id of ids) {
    await adas.photos.put(pathOf(id), randomBytes(PHOTO_BYTES));
    await adas.port.putNoteBack(refOf(id));
  }
  const wire = link(adas, bens);
  await expect.poll(() => bens.photos.version()).toBe(adas.photos.version());
  for (const id of ids) {
    expect(await bens.photos.download(pathOf(id), WAIT)).toBe("here");
    await bens.port.putNoteBack(refOf(id));
  }
  await bens.photos.fetchIndex(WAIT);
  wire.cut();
  return { ada, ben };
}

function idsOf(count: number): string[] {
  return Array.from({ length: count }, (_, at) => `p${at}`);
}

function wholeOn(life: Life, ids: readonly string[]) {
  return Promise.all(ids.map((id) => life.photos.wholeHere(pathOf(id), { bytes: PHOTO_BYTES })));
}

it("keeps every photo nobody confirmed when it starts while the adder's drive grows", async () => {
  const ids = idsOf(20);
  const { ada, ben } = await shared(ids);
  const adas = ada.life;
  if (!adas) throw new Error("Ada's phone is off");
  for (let round = 0; round < 15; round++) {
    // Closed while it asked: on the list and without notes, whole, and nobody said yes.
    ben.life?.port.cleared.add(ids.map(refOf));
    await close(ben);
    const bens = await start(ben, false);
    const { port, photos } = bens;
    const wire = link(adas, bens);
    await expect.poll(() => photos.stats().peers).toBe(1);
    await adas.port.putNoteBack(refOf(ids[round]));
    let owed = port.cleared.owed();
    for (let look = 0; look < 100 && owed.length > 0; look++) {
      owed = await finishClears(owed, port);
      await pause(1);
    }
    expect(owed).toEqual([]);
    await photos.fetchIndex(WAIT);
    expect(await wholeOn(bens, ids)).toEqual(ids.map(() => "here"));
    expect(ids.filter((id) => port.cleared.has(refOf(id)))).toEqual([]);
    wire.cut();
  }
}, 60_000);

it("has every photo whole on one phone at least, however often the phones clear and are closed", async () => {
  const ids = idsOf(12);
  const { ada, ben } = await shared(ids);
  const random = randomFrom(7);
  let cleared = 0;
  for (let round = 0; round < 40; round++) {
    const adas = ada.life ?? (await start(ada, true));
    const bens = ben.life ?? (await start(ben, false));
    const wire = link(adas, bens);
    const finishing = [adas, bens].map(({ port }) => finishClears(port.cleared.owed(), port));
    const [clearing, other] = random() < 0.5 ? [ada, ben] : [ben, ada];
    const some = ids.filter(() => random() < 0.6);
    const working = clearOn(clearing, { other, ids: some }).then(
      (result) => void (cleared += result.cleared),
      () => {},
    );
    await pause(random() * 150);
    const isClosed = random() < 0.7;
    if (isClosed) await close(random() < 0.6 ? clearing : other);
    else await Promise.all([...finishing, working]);
    void Promise.allSettled(finishing);
    wire.cut();
    // Both are closed before the look, so nothing goes on during it.
    await close(ada);
    await close(ben);

    const again = [await start(ada, true), await start(ben, false)];
    const wireAgain = link(again[0], again[1]);
    await expect.poll(() => again[1].photos.stats().peers).toBe(1);
    await expect.poll(() => again[1].photos.version()).toBe(again[0].photos.version());
    await again[1].photos.fetchIndex(WAIT);
    const [onAda, onBen] = await Promise.all(again.map((life) => wholeOn(life, ids)));
    const lost = ids.filter((_, at) => onAda[at] !== "here" && onBen[at] !== "here");
    expect(lost).toEqual([]);

    // Then each phone gets its photos back, as when they are opened.
    for (const { port, photos } of again) {
      await finishClears(port.cleared.owed(), port);
      for (const id of ids) {
        port.cleared.remove(refOf(id));
        expect(await photos.download(pathOf(id), WAIT)).toBe("here");
        await port.putNoteBack(refOf(id));
      }
    }
    wireAgain.cut();
  }
  // Without clears it would prove nothing.
  expect(cleared).toBeGreaterThan(20);
}, 120_000);
