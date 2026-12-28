import { VirtualClock } from "@mantaq/core";
import { createHash } from "node:crypto";
import { expect, it } from "vite-plus/test";
import { createFakeFiles } from "../../test/fakes/fake-files.ts";
import type { DriveStore } from "../ports/drive-store.ts";
import { createFormatAsker } from "./format-asker.ts";
import { createFormatMaker } from "./format-maker.ts";
import { type FormatMessage, parseFormatMessage } from "./format-messages.ts";
import { createFormatNoes } from "./format-noes.ts";
import { createFormatRefusals } from "./format-refusals.ts";
import { createTakeMade } from "./format-take.ts";
import { CONVERTED, createPhones, putPhoto, settle, testDrive } from "./format-testing.ts";
import { createMadeFiles } from "./made-files.ts";

const ALBUM = "a".repeat(64);

interface PhoneOptions {
  name: string;
  store: DriveStore;
  canConvert: boolean;
}

/** Ben and Eva may add photos, Dan and Fay are Viewers. Their phones are joined by the messages as they go over the wire. */
async function album(options: { broken?: string } = {}) {
  const clock = VirtualClock();
  const phones = createPhones();
  const names = ["ben", "eva", "dan", "fay"];
  const makers = ["ben", "eva"];
  const stores = new Map(names.map((name) => [name, phones.add()]));
  const keys = new Map<string, string>();
  for (const [name, store] of stores) keys.set(name, (await store.openOwn("summer")).key);
  const converted: string[] = [];
  const inboxes = new Map<string, (from: string, message: FormatMessage) => void>();
  const adder = await phones.add().openOwn("summer");
  const { facts, path } = await putPhoto(adder, { id: "beach" });

  function post(from: string, letter: { to: string; message: FormatMessage }): void {
    const message = parseFormatMessage(JSON.parse(JSON.stringify(letter.message)));
    if (message !== undefined) inboxes.get(letter.to)?.(from, message);
  }

  async function startPhone({ name, store, canConvert }: PhoneOptions) {
    const fs = createFakeFiles();
    const now = () => clock.now();
    async function openDrive(key: string) {
      const isOwn = key === keys.get(name);
      if (isOwn) return testDrive(await store.openOwn("summer"));
      const [, drive] = await store.open(key, { timeoutMs: 100 });
      return drive === null ? undefined : testDrive(drive);
    }
    const originals = await openDrive(adder.key);
    if (originals === undefined) throw new Error("the album did not open");
    const photo = { folderId: "summer", id: "beach", drive: originals, path, facts };
    const madeFiles = createMadeFiles({
      fs,
      dir: "/data",
      name: "made.json",
      isDownloadAll: () => false,
      now,
      driveOf: ({ driveKey }) => openDrive(driveKey),
    });
    const maker = createFormatMaker({
      fs,
      workFolder: "/cache/work",
      crashNote: "/data/note.json",
      convert(job) {
        if (!canConvert) return Promise.resolve("cannot");
        converted.push(name);
        fs.writeFileSync(job.out, CONVERTED);
        return Promise.resolve("made");
      },
      photoFor: () => Promise.resolve(photo),
      mayAsk: () => Promise.resolve(makers.includes(name)),
      hasRoom: () => true,
      ownDriveOf: () => openDrive(keys.get(name) ?? ""),
      madeFiles,
      send: (to, message) => post(name, { to, message }),
      now,
    });
    const asker = createFormatAsker({
      clock,
      convertHere: (wanted) => maker.makeHere(wanted),
      makers: () =>
        makers.map((identity, conn) => ({ identity, conn, mayAdd: true, isAdder: false })),
      onPhonesChanged: () => () => {},
      send(conn, message) {
        post(name, { to: makers[conn] ?? "", message });
        return true;
      },
      discoveryKeysOf: () => ({ album: ALBUM, drive: photo.drive.discoveryKey }),
      newAskId: () => `${name}-${clock.now()}-${Math.random()}`,
      hash: (text) => createHash("sha256").update(text).digest("hex"),
      takeMade: createTakeMade({
        clock,
        driveOf: (_photo, { identity }) => openDrive(keys.get(identity) ?? ""),
      }),
      madeFiles,
      refusals: createFormatRefusals({ fs, dir: "/data", name: "no.json", version: "1" }),
      noes: createFormatNoes({ now }),
      silent: createFormatNoes({ now }),
      onState: () => {},
    });
    inboxes.set(name, (from, message) => {
      if (message.kind === "formatAsk") maker.received(from, message);
      else asker.received(from, message);
    });
    return { want: () => asker.want(photo, { format: "jpeg-1", isWanted: () => true }) };
  }

  const started = new Map<string, Awaited<ReturnType<typeof startPhone>>>();
  for (const [name, store] of stores) {
    const canConvert = makers.includes(name) && name !== options.broken;
    started.set(name, await startPhone({ name, store, canConvert }));
  }
  async function open(name: string): Promise<number | undefined> {
    const file = await started.get(name)?.want();
    return file?.bytes;
  }
  return { converted, open };
}

it("two Viewers whose phones ask at once get the file one maker made once", async () => {
  const { converted, open } = await album();
  const got = await Promise.all([open("dan"), open("fay")]);
  await settle();
  expect({ got, conversions: converted.length }).toEqual({
    got: [CONVERTED.length, CONVERTED.length],
    conversions: 1,
  });
});

it.each([
  ["ben", "eva"],
  ["eva", "ben"],
])("when %s cannot convert, both get the file from %s", async (broken, other) => {
  const { converted, open } = await album({ broken });
  const got = await Promise.all([open("dan"), open("fay")]);
  expect({ got, converted }).toEqual({
    got: [CONVERTED.length, CONVERTED.length],
    converted: [other],
  });
});
