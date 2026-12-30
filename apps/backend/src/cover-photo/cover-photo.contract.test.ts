import { describe, expect, it } from "vite-plus/test";
import { coverUpdate, MAX_COVER_ID_LENGTH, readCoverKey } from "./cover-photo.ts";
import { MAX_FOLDER_BYTES } from "../albums/keyring.ts";
import type { P2pLog } from "../p2p-log.ts";
import type { Drive } from "../ports/drive-store.ts";
import {
  addFakeNode,
  createFakeDriveStore,
  createFakeHub,
  setFakeNodeConnected,
} from "../../test/fakes/fake-world.ts";

/** A drive key: 64 lower-case hex digits. */
const KEY = "3f9c2a7b1d4e6f80".repeat(4);

/** One `/folder.json` to read, with the Cover photo this phone has saved. */
interface FolderCase {
  text: string;
  current: string | undefined;
}

/** A fresh, connected album folder drive with no `/folder.json` yet. */
function folder(): Promise<Drive> {
  const hub = createFakeHub();
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const drives = createFakeDriveStore({ hub, node });
  return drives.openOwn("folder/cover");
}

/** Collects the events a P2pLog receives: the event name and the fields a failed read is checked on. */
function recorder() {
  const calls: unknown[][] = [];
  const log: P2pLog = (event, fields) => {
    calls.push([event, fields?.where, fields?.path, fields?.err]);
  };
  return { calls, log };
}

/** Writes the case's `/folder.json` to a new drive and runs coverUpdate on it. */
async function updateFor(options: FolderCase): Promise<unknown> {
  const drive = await folder();
  await drive.put("/folder.json", Buffer.from(options.text));
  return coverUpdate(drive, { current: options.current, timeoutMs: 1000, log: recorder().log });
}

describe("readCoverKey", () => {
  it("a value that is not a string gives undefined", () => {
    const values = [42, undefined, true, [`${KEY}:p1`], { cover: `${KEY}:p1` }];
    expect(values.map((cover) => readCoverKey(cover))).toStrictEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('a value with no ":" gives undefined', () => {
    expect([KEY, "IMG_20261224_104512.jpg"].map((cover) => readCoverKey(cover))).toStrictEqual([
      undefined,
      undefined,
    ]);
  });

  it('an id that holds a further ":" keeps everything after the first ":"', () => {
    expect(readCoverKey(`${KEY}:2026:IMG_1.jpg`)).toStrictEqual(`${KEY}:2026:IMG_1.jpg`);
  });

  it("a drive key that is not 64 hex digits gives undefined", () => {
    const shortKey = KEY.slice(1);
    const keys = [shortKey, `0${KEY}`, `g${shortKey}`, ` ${KEY}`, ""];
    expect(keys.map((key) => readCoverKey(`${key}:IMG_1.jpg`))).toStrictEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("a drive key of 64 hex digits in capitals is given in lower case", () => {
    const upperKey = KEY.toUpperCase();
    expect(readCoverKey(`${upperKey}:IMG_1.jpg`)).toStrictEqual(`${KEY}:IMG_1.jpg`);
  });

  it("an empty id gives undefined", () => {
    expect(readCoverKey(`${KEY}:`)).toStrictEqual(undefined);
  });

  it("an id of exactly MAX_COVER_ID_LENGTH units is kept", () => {
    const id = "p".repeat(MAX_COVER_ID_LENGTH);
    expect(readCoverKey(`${KEY}:${id}`)).toStrictEqual(`${KEY}:${id}`);
  });

  it("an id longer than MAX_COVER_ID_LENGTH units gives undefined", () => {
    const id = "p".repeat(MAX_COVER_ID_LENGTH + 1);
    expect(readCoverKey(`${KEY}:${id}`)).toStrictEqual(undefined);
  });

  it("the id is counted in UTF-16 units: MAX_COVER_ID_LENGTH units of emoji are kept, one more unit is refused", () => {
    const emoji = "😀".repeat(MAX_COVER_ID_LENGTH / 2);
    expect([readCoverKey(`${KEY}:${emoji}`), readCoverKey(`${KEY}:${emoji}a`)]).toStrictEqual([
      `${KEY}:${emoji}`,
      undefined,
    ]);
  });

  it('an id that holds a "/" gives undefined', () => {
    expect(readCoverKey(`${KEY}:2026/IMG_1.jpg`)).toStrictEqual(undefined);
  });

  it('an id that holds a "\\" gives undefined', () => {
    expect(readCoverKey(`${KEY}:2026\\IMG_1.jpg`)).toStrictEqual(undefined);
  });

  it("an id that holds a character below U+0020 gives undefined", () => {
    const controls = ["\u0000", "\u001f", "\t", "\n"];
    expect(controls.map((control) => readCoverKey(`${KEY}:IMG${control}1.jpg`))).toStrictEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("an id is kept as it is, with nothing trimmed", () => {
    expect(readCoverKey(`${KEY}: IMG_1.jpg `)).toStrictEqual(`${KEY}: IMG_1.jpg `);
  });
});

describe("coverUpdate", () => {
  it("a missing /folder.json resolves to undefined, and never rejects", async () => {
    const drive = await folder();
    await expect(
      coverUpdate(drive, { current: `${KEY}:p1`, timeoutMs: 1000, log: recorder().log }),
    ).resolves.toStrictEqual(undefined);
  });

  it("a /folder.json larger than MAX_FOLDER_BYTES resolves to undefined though it names a good cover", async () => {
    const text = JSON.stringify({
      version: 1,
      cover: `${KEY}:IMG_1.jpg`,
      pad: "x".repeat(MAX_FOLDER_BYTES),
    });
    expect(await updateFor({ text, current: undefined })).toStrictEqual(undefined);
  });

  it("a read that does not finish within timeoutMs resolves to undefined and logs the failed read", async () => {
    const drive = await folder();
    const { calls, log } = recorder();
    const slow = {
      ...drive,
      readSmall: (...args: Parameters<Drive["readSmall"]>) => {
        const timeoutMs = args[2]?.timeoutMs;
        return new Promise<never>((_resolve, reject) => {
          setTimeout(() => reject(new Error("timed out")), timeoutMs);
        });
      },
    };
    expect(await coverUpdate(slow, { current: undefined, timeoutMs: 20, log })).toStrictEqual(
      undefined,
    );
    expect(calls).toStrictEqual([["error", "drive.read", "/folder.json", "timed out"]]);
  });

  it("an unreadable /folder.json resolves to undefined and logs the failed read", async () => {
    const drive = await folder();
    const { calls, log } = recorder();
    const broken = {
      ...drive,
      readSmall: () => Promise.reject(new Error("io")),
    };
    expect(await coverUpdate(broken, { current: `${KEY}:p1`, timeoutMs: 1000, log })).toStrictEqual(
      undefined,
    );
    expect(calls).toStrictEqual([["error", "drive.read", "/folder.json", "io"]]);
  });

  it("a /folder.json that is not JSON resolves to undefined", async () => {
    const results = await Promise.all(
      ["not json", "", '{"version":1,'].map((text) => updateFor({ text, current: `${KEY}:p1` })),
    );
    expect(results).toStrictEqual([undefined, undefined, undefined]);
  });

  it("a /folder.json that is JSON but not an object resolves to undefined", async () => {
    const results = await Promise.all(
      ["[1]", "null", '"text"', "7"].map((text) => updateFor({ text, current: `${KEY}:p1` })),
    );
    expect(results).toStrictEqual([undefined, undefined, undefined, undefined]);
  });

  it("a /folder.json whose version is other than the number 1 resolves to undefined", async () => {
    const cover = `${KEY}:IMG_1.jpg`;
    const texts = [
      JSON.stringify({ version: "1", cover }),
      JSON.stringify({ version: 2, cover }),
      JSON.stringify({ version: 0, cover }),
      JSON.stringify({ cover }),
    ];
    const results = await Promise.all(texts.map((text) => updateFor({ text, current: undefined })));
    expect(results).toStrictEqual([undefined, undefined, undefined, undefined]);
  });

  it("a /folder.json without cover gives {} when a photo is saved", async () => {
    const text = JSON.stringify({ version: 1, name: "Summer" });
    expect(await updateFor({ text, current: `${KEY}:p1` })).toStrictEqual({});
  });

  it("a /folder.json without cover resolves to undefined when no photo is saved", async () => {
    const text = JSON.stringify({ version: 1, name: "Summer" });
    expect(await updateFor({ text, current: undefined })).toStrictEqual(undefined);
  });

  it("a cover that readCoverKey refuses gives {} when a photo is saved", async () => {
    const results = await Promise.all(
      [7, false, "IMG_1.jpg", `${KEY}:`].map((cover) =>
        updateFor({ text: JSON.stringify({ version: 1, cover }), current: `${KEY}:p1` }),
      ),
    );
    expect(results).toStrictEqual([{}, {}, {}, {}]);
  });

  it("a cover that readCoverKey refuses resolves to undefined when no photo is saved", async () => {
    const results = await Promise.all(
      [7, "IMG_1.jpg"].map((cover) =>
        updateFor({ text: JSON.stringify({ version: 1, cover }), current: undefined }),
      ),
    );
    expect(results).toStrictEqual([undefined, undefined]);
  });

  it("a good cover gives { cover } as readCoverKey gives it", async () => {
    const upperKey = KEY.toUpperCase();
    const text = JSON.stringify({ version: 1, cover: `${upperKey}:IMG_1.jpg` });
    expect(await updateFor({ text, current: undefined })).toStrictEqual({
      cover: `${KEY}:IMG_1.jpg`,
    });
  });

  it("a good cover different from the saved photo gives { cover }", async () => {
    const text = JSON.stringify({ version: 1, cover: `${KEY}:IMG_1.jpg` });
    expect(await updateFor({ text, current: `${KEY}:IMG_0.jpg` })).toStrictEqual({
      cover: `${KEY}:IMG_1.jpg`,
    });
  });

  it("a good cover equal to the saved photo resolves to undefined", async () => {
    const text = JSON.stringify({ version: 1, cover: `${KEY}:IMG_1.jpg` });
    expect(await updateFor({ text, current: `${KEY}:IMG_1.jpg` })).toStrictEqual(undefined);
  });
});
