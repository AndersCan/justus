/**
 * Sealing album keys for an accepted asker: which albums get a key entry, what
 * the asker is owed afterwards, and what reaches the log.
 */
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vite-plus/test";
import {
  hasKeyEntry,
  keyringNamespace,
  readKeyEntry,
  writeKeyEntry,
} from "../../src/albums/keyring.ts";
import {
  type AnswerLog,
  answersOwed,
  type KeySealPorts,
  keysSealedFor,
  type OwingAlbum,
  type SealingAlbum,
} from "../../src/membership/answers.ts";
import type { AlbumKey } from "../../src/membership/records.ts";
import type { DriveStore, OpenResult } from "../../src/ports/drive-store.ts";
import {
  addFakeNode,
  createFakeDriveStore,
  createFakeHub,
  type FakeHub,
  type FakeNode,
  setFakeNodeConnected,
} from "../fakes/fake-world.ts";

const ID = "1".repeat(64);
const XWING = "a".repeat(2432);

type TestAlbum = SealingAlbum & OwingAlbum;

type LogEntry = { event: string; fields?: Record<string, unknown> };

type Recorder = {
  hasEntry: string[];
  deviceText: string[];
  writeEntry: Array<{ albumId: string; entry: WriteEntryOptions }>;
  logs: LogEntry[];
};

interface WriteEntryOptions {
  identity: string;
  xwingKey: string;
}

interface WithKeyringOptions {
  sealedTo: string[];
}

interface OwedTextOptions {
  identity: string;
}

interface PhoneOptions {
  connected?: boolean;
}

type Overrides = {
  deviceText?: (identity: string) => Promise<string | undefined>;
  hasEntry?: (albumId: string, identity: string) => Promise<boolean>;
  writeEntry?: (
    albumId: string,
    entry: WriteEntryOptions,
  ) => ReturnType<KeySealPorts["writeEntry"]>;
};

/** Handwritten ports that record every call; each port answers by default as a healthy phone would. */
function fakePorts(overrides: Overrides = {}): {
  ports: KeySealPorts;
  calls: Recorder;
  log: AnswerLog;
} {
  const calls: Recorder = { hasEntry: [], deviceText: [], writeEntry: [], logs: [] };
  const log: AnswerLog = (event, fields) => {
    calls.logs.push({ event, fields });
  };
  const ports: KeySealPorts = {
    deviceText: (identity: string) => {
      calls.deviceText.push(identity);
      return overrides.deviceText
        ? overrides.deviceText(identity)
        : Promise.resolve(JSON.stringify({ xwingKey: XWING }));
    },
    hasEntry: (albumId: string, identity: string) => {
      calls.hasEntry.push(albumId);
      return overrides.hasEntry ? overrides.hasEntry(albumId, identity) : Promise.resolve(false);
    },
    writeEntry: (albumId: string, entry: WriteEntryOptions) => {
      calls.writeEntry.push({ albumId, entry });
      return overrides.writeEntry
        ? overrides.writeEntry(albumId, entry)
        : Promise.resolve<OpenResult<void>>([null, undefined]);
    },
  };
  return { ports, calls, log };
}

function newKey(): AlbumKey {
  return { id: randomBytes(8).toString("hex"), key: randomBytes(32).toString("hex") };
}

function encryptedAlbum(id: string): TestAlbum {
  return {
    id,
    role: "creator",
    name: "Trip",
    shareKey: "e".repeat(64),
    invite: { code: "c".repeat(64) },
    albumKeys: [{ id: "0123456789abcdef", key: "9".repeat(64) }],
    answers: { [ID]: "accepted" },
  };
}

function withKeyring(album: TestAlbum, options: WithKeyringOptions): OwingAlbum {
  const owing: TestAlbum = {
    ...album,
    keySeal: { keyring: "f".repeat(64), sealedTo: options.sealedTo },
  };
  return owing;
}

/** The answers-owed result as text, so a check does not depend on its exact shape. */
function owedText(albums: OwingAlbum[], options: OwedTextOptions): string {
  return JSON.stringify(answersOwed(albums, options.identity));
}

type Phone = { node: FakeNode; drives: DriveStore };

function phone(hub: FakeHub, options: PhoneOptions): Phone {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: options.connected ?? true });
  return { node, drives: createFakeDriveStore({ hub, node }) };
}

/** Unwraps an OpenResult, throwing its error so a failed setup step stops the test. */
function must<T>(result: OpenResult<T>): T {
  if (result[0] !== null) throw result[0];
  return result[1];
}

async function identityOf(target: Phone): Promise<string> {
  return (await target.drives.openOwn()).key;
}

async function xwingOf(target: Phone): Promise<string> {
  return must(await target.drives.xwingPublicKey());
}

describe("sealing album keys for an accepted asker", () => {
  it("seals nothing until the asker has an xwing key, then seals and owes the accepted", async () => {
    const album = encryptedAlbum("a1");

    const none = fakePorts({
      deviceText: () => Promise.resolve(JSON.stringify({ name: "Ben" })),
    });
    const first = await keysSealedFor(none.ports, {
      albums: [album],
      identity: ID,
      log: none.log,
    });
    expect([...first]).toEqual([]);
    expect(none.calls.writeEntry).toHaveLength(0);
    expect(none.calls.logs.map((entry) => entry.event)).toEqual(["albumKey.noXwingKey"]);
    expect(
      owedText([withKeyring(album, { sealedTo: [...first] })], { identity: ID }).includes(
        "accepted",
      ),
    ).toBe(false);

    const missing = fakePorts({ deviceText: () => Promise.resolve(undefined) });
    const second0 = await keysSealedFor(missing.ports, {
      albums: [album],
      identity: ID,
      log: missing.log,
    });
    expect([...second0]).toEqual([]);
    expect(missing.calls.logs.map((entry) => entry.event)).toEqual(["albumKey.noXwingKey"]);

    const ready = fakePorts({
      deviceText: () => Promise.resolve(JSON.stringify({ xwingKey: "A".repeat(2432) })),
    });
    const sealed = await keysSealedFor(ready.ports, {
      albums: [album],
      identity: ID,
      log: ready.log,
    });
    expect(ready.calls.writeEntry).toHaveLength(1);
    expect(ready.calls.writeEntry[0]?.entry.xwingKey).toBe("a".repeat(2432));
    expect(sealed.has("a1")).toBe(true);
    expect(
      owedText([withKeyring(album, { sealedTo: [ID] })], { identity: ID }).includes("f".repeat(64)),
    ).toBe(true);
  });

  it("treats an existing entry as sealed without reading the device or writing", async () => {
    const { ports, calls, log } = fakePorts({ hasEntry: () => Promise.resolve(true) });
    const sealed = await keysSealedFor(ports, {
      albums: [encryptedAlbum("a1")],
      identity: ID,
      log,
    });
    expect(sealed.has("a1")).toBe(true);
    expect(calls.deviceText).toHaveLength(0);
    expect(calls.writeEntry).toHaveLength(0);
  });

  it("touches no port for a plain, non-creator, declined or unanswered album", async () => {
    const { ports, calls, log } = fakePorts();
    const creator = encryptedAlbum("a1");
    const plain: SealingAlbum = { ...creator, albumKeys: undefined };
    const member: SealingAlbum = { ...creator, role: "member" };
    const declined: SealingAlbum = { ...creator, answers: { [ID]: "declined" } };
    const unanswered: SealingAlbum = { ...creator, answers: {} };

    const sealed = await keysSealedFor(ports, {
      albums: [plain, member, declined, unanswered],
      identity: ID,
      log,
    });
    expect([...sealed]).toEqual([]);
    expect(calls.hasEntry).toHaveLength(0);
    expect(calls.deviceText).toHaveLength(0);
    expect(calls.writeEntry).toHaveLength(0);
  });

  it("logs a failed seal and a failing port as not sealed, and still resolves", async () => {
    const refused = fakePorts({
      writeEntry: () => Promise.resolve<OpenResult<void>>([new Error("refused"), null]),
    });
    const notSealed = await keysSealedFor(refused.ports, {
      albums: [encryptedAlbum("a1")],
      identity: ID,
      log: refused.log,
    });
    expect([...notSealed]).toEqual([]);
    expect(refused.calls.logs.map((entry) => entry.event)).toEqual(["albumKey.sealFailed"]);

    const noEntry = fakePorts({
      hasEntry: () => Promise.reject(new Error("drive gone")),
    });
    const notSealed2 = await keysSealedFor(noEntry.ports, {
      albums: [encryptedAlbum("a1")],
      identity: ID,
      log: noEntry.log,
    });
    expect([...notSealed2]).toEqual([]);
    expect(noEntry.calls.logs).toContainEqual(
      expect.objectContaining({
        event: "error",
        fields: expect.objectContaining({ where: "albumKey.seal" }),
      }),
    );

    const noDevice = fakePorts({
      deviceText: () => Promise.reject(new Error("device offline")),
    });
    const notSealed3 = await keysSealedFor(noDevice.ports, {
      albums: [encryptedAlbum("a1")],
      identity: ID,
      log: noDevice.log,
    });
    expect([...notSealed3]).toEqual([]);
    expect(noDevice.calls.logs).toContainEqual(
      expect.objectContaining({
        event: "error",
        fields: expect.objectContaining({ where: "albumKey.seal" }),
      }),
    );
  });

  it("reads the device once for two encrypted albums and seals both", async () => {
    const { ports, calls, log } = fakePorts();
    const sealed = await keysSealedFor(ports, {
      albums: [encryptedAlbum("a1"), encryptedAlbum("a2")],
      identity: ID,
      log,
    });
    expect(calls.deviceText).toHaveLength(1);
    const writtenAlbums = calls.writeEntry.map((write) => write.albumId);
    writtenAlbums.sort();
    expect(writtenAlbums).toEqual(["a1", "a2"]);
    const sealedIds = [...sealed];
    sealedIds.sort();
    expect(sealedIds).toEqual(["a1", "a2"]);
  });

  it("keeps the xwing key and album key out of every log field", async () => {
    const { ports, calls, log } = fakePorts({
      deviceText: () => Promise.resolve(JSON.stringify({ xwingKey: "a".repeat(2432) })),
      writeEntry: () => Promise.resolve<OpenResult<void>>([new Error("refused"), null]),
    });
    await keysSealedFor(ports, { albums: [encryptedAlbum("a1")], identity: ID, log });
    const logged = JSON.stringify(calls.logs);
    expect({
      leaksXwingKey: logged.includes("a".repeat(64)),
      leaksAlbumKey: logged.includes("9".repeat(64)),
    }).toEqual({ leaksXwingKey: false, leaksAlbumKey: false });
  });

  it("round-trips a sealed key entry through the fake drives to the asker", async () => {
    const hub = createFakeHub();
    const admin = phone(hub, {});
    const asker = phone(hub, {});

    const identity = await identityOf(asker);
    const xwingKey = await xwingOf(asker);
    const keys = [newKey()];
    const album: SealingAlbum = {
      ...encryptedAlbum("a1"),
      albumKeys: keys,
      answers: { [identity]: "accepted" },
    };
    const keyring = await admin.drives.openOwn(keyringNamespace("a1"));

    const ports: KeySealPorts = {
      deviceText: () => Promise.resolve(JSON.stringify({ xwingKey })),
      hasEntry: (_albumId: string, who: string) => hasKeyEntry(keyring, { identity: who }),
      writeEntry: (_albumId: string, entry: WriteEntryOptions) =>
        writeKeyEntry(
          { keyring, drives: admin.drives },
          { identity: entry.identity, xwingKey: entry.xwingKey, keys },
        ),
    };

    const sealed = await keysSealedFor(ports, { albums: [album], identity, log: () => {} });
    expect(sealed.has("a1")).toBe(true);

    const opened = must(await asker.drives.open(keyring.key, { timeoutMs: 500 }));
    const entry = await readKeyEntry(
      { keyring: opened, drives: asker.drives },
      { identity, timeoutMs: 500 },
    );
    expect(entry).toEqual([null, keys]);
  });
});
