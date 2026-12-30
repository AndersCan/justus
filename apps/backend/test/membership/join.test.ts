import type { FoundJoinRequest } from "../../src/membership/join.ts";
import { describe, expect, it, vi } from "vite-plus/test";
import type { Drive, OpenResult } from "../../src/ports/drive-store.ts";
import {
  addFakeNode,
  createFakeDriveStore,
  createFakeHub,
  createFakePeerNetwork,
  setFakeNodeConnected,
  type FakeHub,
  type FakeWorldOptions,
} from "../fakes/fake-world.ts";
import { DECLINE_SHOWN_MS, isEnrolled, sealedAskBytes } from "../../src/membership/records.ts";
import {
  MAX_PEER_JSON_BYTES,
  acceptJoinRequest,
  declinesShown,
  readRegistry,
  openAlbum,
  openWithTopic,
  applyAskMemory,
  noteListedAsks,
  isRefusedReturn,
  linkTurnsAway,
  pendingJoinRequests,
  readJoinRequests,
  readOutbox,
  rememberedIdentities,
  readRecord,
  writeJoinRequest,
  type JoinPorts,
} from "../../src/membership/join.ts";

type LogEntry = { event: string; fields?: Record<string, unknown> };

function devices(n: number, options?: FakeWorldOptions) {
  const hub = createFakeHub(options);
  return Array.from({ length: n }, () => deviceOn(hub));
}

function deviceOn(hub: FakeHub) {
  {
    const node = addFakeNode(hub);
    setFakeNodeConnected({ hub, node, connected: true });
    const drives = createFakeDriveStore({ hub, node });
    const network = createFakePeerNetwork({ hub });
    const events: LogEntry[] = [];
    const ports: JoinPorts = {
      drives,
      network,
      openTimeoutMs: 50,
      log: (event, fields) => events.push({ event, fields }),
    };
    return { ports, events };
  }
}

const json = (value: unknown) => Buffer.from(JSON.stringify(value));

describe("readRecord", () => {
  it("returns a record's text, and null when it is missing or larger than the cap", async () => {
    const [a] = devices(1);
    const drive = await a.ports.drives.openOwn();
    await drive.put("/small.json", Buffer.from("{}"));
    await drive.put("/big.json", Buffer.alloc(MAX_PEER_JSON_BYTES + 1, 97));
    const read = (path: string) => readRecord(drive, { path, log: a.ports.log });
    expect([
      await read("/small.json"),
      await read("/missing.json"),
      await read("/big.json"),
    ]).toEqual(["{}", null, null]);
  });

  it("returns null and logs drive.read when the read fails", async () => {
    const [a] = devices(1);
    const drive = await a.ports.drives.openOwn();
    const broken = {
      ...drive,
      readSmall: async () => {
        throw new Error("boom");
      },
    };
    const text = await readRecord(broken, { path: "/x.json", log: a.ports.log });
    expect({ text, events: a.events }).toEqual({
      text: null,
      events: [
        {
          event: "error",
          fields: {
            where: "drive.read",
            drive: drive.key.slice(0, 8),
            path: "/x.json",
            err: "boom",
          },
        },
      ],
    });
  });
});

describe("readRegistry", () => {
  it("gives an empty registry when the drive never answers within timeoutMs", async () => {
    vi.useFakeTimers();
    try {
      const [a] = devices(1);
      const drive = await a.ports.drives.openOwn();
      const readSmall = drive.readSmall.bind(drive);
      const silent = Object.assign(Object.create(drive) as Drive, {
        readSmall: (...args: Parameters<Drive["readSmall"]>) => {
          const [path, maxBytes, options] = args;
          if (path !== "/members.json") return readSmall(path, maxBytes, options);
          return new Promise<never>((_, reject) => {
            if (options?.timeoutMs !== undefined) {
              setTimeout(() => reject(new Error("REQUEST_TIMEOUT")), options.timeoutMs);
            }
          });
        },
      });
      const pending = readRegistry(silent, { log: a.ports.log, timeoutMs: 3_000 });
      await vi.advanceTimersByTimeAsync(3_000);
      const registry = await pending;
      expect(registry.members).toEqual({});
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("openWithTopic", () => {
  it("joins the drive topic client-only before opening the drive", async () => {
    const [admin, joiner] = devices(2);
    const folder = await admin.ports.drives.openOwn("folder/a");
    const [openErr, drive] = await openWithTopic(joiner.ports, { key: folder.key, server: false });
    expect({
      openErr,
      key: drive?.key,
      joins: joiner.ports.network.debug().joins,
      events: joiner.events.map((e) => e.event),
    }).toEqual({
      openErr: null,
      key: folder.key,
      joins: [{ topic: joiner.ports.drives.discoveryKeyOf(folder.key), served: false }],
      events: ["drive.open.start", "drive.open.ready"],
    });
  });
});

describe("openAlbum", () => {
  it("returns the share drive, its registry and its name", async () => {
    const [admin, joiner] = devices(2);
    const folder = await admin.ports.drives.openOwn("folder/a");
    const registry = {
      version: 1,
      members: { ["d".repeat(64)]: { key: "d".repeat(64), name: "Ann", addedAt: 1 } },
    };
    await folder.put("/folder.json", json({ version: 1, name: "Trip" }));
    await folder.put("/members.json", json(registry));
    const [err, album] = await openAlbum(joiner.ports, { shareKey: folder.key });
    expect({
      err,
      key: album?.folderDrive.key,
      registry: album?.registry,
      name: album?.folderName,
    }).toEqual({ err: null, key: folder.key, registry, name: "Trip" });
  });

  it("reads an album with no registry or name as empty values", async () => {
    const [admin, joiner] = devices(2);
    const folder = await admin.ports.drives.openOwn("folder/a");
    const [err, album] = await openAlbum(joiner.ports, { shareKey: folder.key });
    expect({ err, registry: album?.registry, name: album?.folderName }).toEqual({
      err: null,
      registry: { version: 1, members: {} },
      name: "",
    });
  });

  it("returns cannot-open when the share drive never becomes ready", async () => {
    let slowKey = "";
    const hub = createFakeHub({
      readyDelayMs: (k) => (k === slowKey ? Number.POSITIVE_INFINITY : 0),
    });
    const admin = deviceOn(hub);
    const joiner = deviceOn(hub);
    const key = (await admin.ports.drives.openOwn("folder/a")).key;
    slowKey = key;
    const result = await openAlbum(joiner.ports, { shareKey: key });
    expect({
      result,
      timedOut: joiner.events.some((e) => e.event === "drive.open.timeout"),
    }).toEqual({
      result: [{ kind: "cannot-open", message: `drive ${key.slice(0, 8)} not ready` }, null],
      timedOut: true,
    });
  });
});

const T0 = 1_700_000_000_000;

async function outboxOf(device: ReturnType<typeof deviceOn>, label: string) {
  const drive = await device.ports.drives.openOwn(label);
  return drive;
}

describe("writeJoinRequest", () => {
  it("adds this album's request and keeps the other outbox entries", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    try {
      const [admin, joiner] = devices(2);
      const folder = await admin.ports.drives.openOwn("folder/a");
      const identity = await outboxOf(joiner, "identity");
      const other = { requesterKey: "k0", shareKey: "s0", invite: "c0" };
      await identity.put("/requests.json", json({ version: 1, requests: { s0: other } }));
      const [err] = await writeJoinRequest(joiner.ports, {
        identityDrive: identity,
        folderDrive: folder,
        shareKey: folder.key,
        requesterKey: "rk",
        requesterName: "Bo",
        folderName: "Trip",
      });
      const text = await readRecord(identity, { path: "/requests.json", log: joiner.ports.log });
      expect({ err, file: JSON.parse(text ?? "null") }).toEqual({
        err: null,
        file: {
          version: 1,
          requests: {
            s0: other,
            [folder.key]: {
              requesterKey: "rk",
              requesterName: "Bo",
              shareKey: folder.key,
              folderName: "Trip",
              requestedAt: T0,
            },
          },
        },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("replaces a malformed outbox", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    try {
      const [admin, joiner] = devices(2);
      const folder = await admin.ports.drives.openOwn("folder/a");
      const identity = await outboxOf(joiner, "identity");
      await identity.put("/requests.json", Buffer.from("not json"));
      await writeJoinRequest(joiner.ports, {
        identityDrive: identity,
        folderDrive: folder,
        shareKey: "s",
        requesterKey: "rk",
        requesterName: "Bo",
        folderName: "Trip",
      });
      const text = await readRecord(identity, { path: "/requests.json", log: joiner.ports.log });
      expect(JSON.parse(text ?? "null")).toEqual({
        version: 1,
        requests: {
          s: {
            requesterKey: "rk",
            requesterName: "Bo",
            shareKey: "s",
            folderName: "Trip",
            requestedAt: T0,
          },
        },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("serves the album topic so the Admin can reach the outbox", async () => {
    const [admin, joiner] = devices(2);
    const folder = await admin.ports.drives.openOwn("folder/a");
    const identity = await outboxOf(joiner, "identity");
    await writeJoinRequest(joiner.ports, {
      identityDrive: identity,
      folderDrive: folder,
      shareKey: "s",
      requesterKey: "rk",
      requesterName: "Bo",
      folderName: "Trip",
    });
    expect(joiner.ports.network.debug().joins).toEqual([
      { topic: folder.discoveryKey, served: true },
    ]);
  });

  it("returns write-failed on a read-only identity drive and serves nothing", async () => {
    const [admin, joiner] = devices(2);
    const folder = await admin.ports.drives.openOwn("folder/a");
    const foreign = await admin.ports.drives.openOwn("identity");
    const [openErr, readOnly] = await joiner.ports.drives.open(foreign.key, { timeoutMs: 50 });
    if (openErr) throw openErr;
    const result = await writeJoinRequest(joiner.ports, {
      identityDrive: readOnly,
      folderDrive: folder,
      shareKey: "s",
      requesterKey: "rk",
      requesterName: "Bo",
      folderName: "Trip",
    });
    expect({ result, joins: joiner.ports.network.debug().joins }).toEqual({
      result: [{ kind: "write-failed", message: "Drive is not writable" }, null],
      joins: [],
    });
  });
});

const KEY_A = "a".repeat(64);
const KEY_B = "b".repeat(64);
const FOLDER = { id: "f1", name: "Trip", shareKey: "s".repeat(64) };

function request(requesterKey: string, extra?: Record<string, unknown>) {
  return {
    requesterKey,
    requesterName: "Bo",
    shareKey: FOLDER.shareKey,
    folderName: "Trip",
    requestedAt: 5,
    ...extra,
  };
}

async function outbox(device: ReturnType<typeof deviceOn>, label: string, requests: object) {
  const drive = await device.ports.drives.openOwn(label);
  await drive.put("/requests.json", json({ version: 1, requests }));
  return drive;
}

function opener(drives: Record<string, Drive>) {
  async function open(key: string): Promise<OpenResult<Drive>> {
    const drive = drives[key];
    return drive ? [null, drive] : [new Error("unreachable"), null];
  }
  return (identity: string) => readOutbox(open, { identity, log: () => {} });
}

describe("readJoinRequests", () => {
  it("finds a request in a peer's outbox", async () => {
    const [admin, joiner] = devices(2);
    const drive = await outbox(joiner, "id", { [FOLDER.shareKey]: request(KEY_A) });
    const found = await readJoinRequests(opener({ i1: drive }), {
      identities: ["i1"],
      folder: FOLDER,
      openSealed: (s) => admin.ports.drives.openSealed(s),
      log: admin.ports.log,
    });
    expect(found).toEqual({
      requests: [
        {
          request: {
            folderId: "f1",
            folderName: "Trip",
            requesterKey: KEY_A,
            requesterName: "Bo",
            requestedAt: 5,
            shareKey: FOLDER.shareKey,
          },
          identity: "i1",
          viaInvite: false,
        },
      ],
      ambiguous: [],
      listedKeys: new Map([["i1", new Set([KEY_A])]]),
    });
  });

  it("marks a request made through the album's invite code", async () => {
    const [admin, joiner] = devices(2);
    const code = "c".repeat(64);
    const identity = "1".repeat(64);
    const bytes = sealedAskBytes({ key: KEY_A, identity, invite: code });
    const drive = await outbox(joiner, "id", {
      [`invite:${code}`]: { sealedKey: "aa", requesterName: "Bo", invite: code, requestedAt: 5 },
    });
    const found = await readJoinRequests(opener({ [identity]: drive }), {
      identities: [identity],
      folder: { ...FOLDER, inviteCode: code },
      openSealed: async () => [null, bytes],
      log: admin.ports.log,
    });
    expect(found.requests.map((f) => f.viaInvite)).toEqual([true]);
  });

  it("drops a requester key that two outboxes list", async () => {
    const [admin, one, two] = devices(3);
    const d1 = await outbox(one, "id", { [FOLDER.shareKey]: request(KEY_A) });
    const d2 = await outbox(two, "id", { [FOLDER.shareKey]: request(KEY_A) });
    const found = await readJoinRequests(opener({ i1: d1, i2: d2 }), {
      identities: ["i1", "i2"],
      folder: FOLDER,
      openSealed: (s) => admin.ports.drives.openSealed(s),
      log: admin.ports.log,
    });
    expect(found).toEqual({
      requests: [],
      ambiguous: [KEY_A],
      listedKeys: new Map([
        ["i1", new Set([KEY_A])],
        ["i2", new Set([KEY_A])],
      ]),
    });
  });

  it("still finds the reachable outboxes when one never opens", async () => {
    const [admin, joiner] = devices(2);
    const drive = await outbox(joiner, "id", { [FOLDER.shareKey]: request(KEY_B) });
    const found = await readJoinRequests(opener({ i2: drive }), {
      identities: ["i1", "i2"],
      folder: FOLDER,
      openSealed: (s) => admin.ports.drives.openSealed(s),
      log: admin.ports.log,
    });
    expect({
      keys: found.requests.map((f) => [f.request.requesterKey, f.identity]),
      ambiguous: found.ambiguous,
    }).toEqual({ keys: [[KEY_B, "i2"]], ambiguous: [] });
  });

  it("drops an ask naming a key known under a different identity", async () => {
    const [admin, joiner] = devices(2);
    const drive = await outbox(joiner, "id", { [FOLDER.shareKey]: request(KEY_A) });
    const found = await readJoinRequests(opener({ i2: drive }), {
      identities: ["i2"],
      folder: FOLDER,
      known: new Map([[KEY_A, "i1"]]),
      openSealed: (s) => admin.ports.drives.openSealed(s),
      log: admin.ports.log,
    });
    expect({
      keys: found.requests.map((f) => f.request.requesterKey),
      ambiguous: found.ambiguous,
    }).toEqual({ keys: [], ambiguous: [KEY_A] });
  });

  it("keeps an ask naming a key known under the same identity", async () => {
    const [admin, joiner] = devices(2);
    const drive = await outbox(joiner, "id", { [FOLDER.shareKey]: request(KEY_A) });
    const found = await readJoinRequests(opener({ i2: drive }), {
      identities: ["i2"],
      folder: FOLDER,
      known: new Map([[KEY_A, "i2"]]),
      openSealed: (s) => admin.ports.drives.openSealed(s),
      log: admin.ports.log,
    });
    expect(found.requests.map((f) => f.identity)).toEqual(["i2"]);
  });

  it("keeps an ask naming a known key whose old identity is unknown", async () => {
    const [admin, joiner] = devices(2);
    const drive = await outbox(joiner, "id", { [FOLDER.shareKey]: request(KEY_A) });
    const found = await readJoinRequests(opener({ i2: drive }), {
      identities: ["i2"],
      folder: FOLDER,
      known: new Map<string, string | undefined>([[KEY_A, undefined]]),
      openSealed: (s) => admin.ports.drives.openSealed(s),
      log: admin.ports.log,
    });
    expect(found.requests.map((f) => f.identity)).toEqual(["i2"]);
  });

  it("drops a key shown for one identity when another identity asks for it in a later read", async () => {
    const [admin, joiner] = devices(2);
    const drive = await outbox(joiner, "id", { [FOLDER.shareKey]: request(KEY_A) });
    // i1 shown earlier with KEY_A; its outbox does not open this read.
    const found = await readJoinRequests(opener({ i2: drive }), {
      identities: ["i1", "i2"],
      folder: FOLDER,
      known: new Map([[KEY_A, "i1"]]),
      openSealed: (s) => admin.ports.drives.openSealed(s),
      log: admin.ports.log,
    });
    expect({
      keys: found.requests.map((f) => f.request.requesterKey),
      ambiguous: found.ambiguous,
    }).toEqual({ keys: [], ambiguous: [KEY_A] });
  });

  it("reports the keys each readable outbox lists", async () => {
    const [admin, joiner] = devices(2);
    const drive = await outbox(joiner, "id", { [FOLDER.shareKey]: request(KEY_B) });
    const found = await readJoinRequests(opener({ i2: drive }), {
      identities: ["i1", "i2"],
      folder: FOLDER,
      openSealed: (s) => admin.ports.drives.openSealed(s),
      log: admin.ports.log,
    });
    expect({
      i2: [...(found.listedKeys.get("i2") ?? [])],
      i1: found.listedKeys.has("i1"),
    }).toEqual({ i2: [KEY_B], i1: false });
  });

  describe("sealed asks", () => {
    const CODE = "c".repeat(64);
    const KEY_C = "d".repeat(64);
    const sealedFolder = { ...FOLDER, inviteCode: CODE };
    /** Opens only ids it knows; any other id is sealed to another phone. */
    const stub = (known: Record<string, Uint8Array>) => async (id: string) =>
      known[id] ? ([null, known[id]] as const) : ([new Error("not for us"), null] as const);
    const entry = (sealedKey: string, extra?: Record<string, unknown>) => ({
      sealedKey,
      requesterName: "Bo",
      invite: CODE,
      requestedAt: 5,
      ...extra,
    });
    const read = async (outboxes: Record<string, object>, known: Record<string, Uint8Array>) => {
      const [admin, joiner] = devices(2);
      const drives: Record<string, Drive> = {};
      for (const [identity, requests] of Object.entries(outboxes)) {
        drives[identity] = await outbox(joiner, identity, requests);
      }
      const events: string[] = [];
      const found = await readJoinRequests(opener(drives), {
        identities: Object.keys(outboxes),
        folder: sealedFolder,
        openSealed: stub(known) as never,
        log: (event, fields) => {
          admin.ports.log(event, fields);
          events.push(`${event}:${fields?.reason}`);
        },
      });
      return { found, events };
    };
    const IA = "1".repeat(64);
    const IB = "2".repeat(64);

    it("lists a sealed entry with the opened key and viaInvite", async () => {
      const bytes = sealedAskBytes({ key: KEY_A, identity: IA, invite: CODE });
      const { found } = await read({ [IA]: { [`invite:${CODE}`]: entry("aa") } }, { aa: bytes });
      expect(found.requests.map((f) => [f.request.requesterKey, f.viaInvite])).toEqual([
        [KEY_A, true],
      ]);
    });

    it("does not list an entry sealed to another phone", async () => {
      const { found, events } = await read({ [IA]: { [`invite:${CODE}`]: entry("bb") } }, {});
      expect(found.requests).toEqual([]);
      expect(events).toContain("requests.sealed.dropped:not-ours");
    });

    it("does not list a seal naming another identity, and lists its owner's copy once", async () => {
      const bytes = sealedAskBytes({ key: KEY_A, identity: IB, invite: CODE });
      const copy = { [`invite:${CODE}`]: entry("aa") };
      const { found, events } = await read({ [IA]: copy, [IB]: copy }, { aa: bytes });
      expect(found.requests.map((f) => f.identity)).toEqual([IB]);
      expect(found.ambiguous).toEqual([]);
      expect(events).toContain("requests.sealed.dropped:identity");
    });

    it("does not list a seal naming another invite code", async () => {
      const bytes = sealedAskBytes({ key: KEY_C, identity: IA, invite: "e".repeat(64) });
      const { found, events } = await read(
        { [IA]: { [`invite:${CODE}`]: entry("aa") } },
        { aa: bytes },
      );
      expect(found.requests).toEqual([]);
      expect(events).toContain("requests.sealed.dropped:invite");
    });

    it("does not list a sealedKey that is not hex", async () => {
      const bytes = sealedAskBytes({ key: KEY_A, identity: IA, invite: CODE });
      const { found } = await read({ [IA]: { [`invite:${CODE}`]: entry("zz") } }, { zz: bytes });
      expect(found.requests).toEqual([]);
    });

    it("drops a sealedKey that is not a string", async () => {
      const { found, events } = await read({ [IA]: { [`invite:${CODE}`]: entry(5 as never) } }, {});
      expect(found.requests).toEqual([]);
      expect(events).toContain("requests.sealed.dropped:not-ours");
    });

    it("does not list a plain-key invite entry", async () => {
      const plain = { requesterKey: KEY_A, requesterName: "Bo", invite: CODE, requestedAt: 5 };
      const { found, events } = await read({ [IA]: { [`invite:${CODE}`]: plain } }, {});
      expect(found.requests).toEqual([]);
      expect(events).toContain("requests.sealed.dropped:plain");
    });

    it("reads linkEnd from the seal only, and ignores a plain one on the entry", async () => {
      const sealed = sealedAskBytes({ key: KEY_A, identity: IA, invite: CODE, linkEnd: 7_000 });
      const bare = sealedAskBytes({ key: KEY_B, identity: IB, invite: CODE });
      const plain = { linkEnd: 9_000 };
      const withEnd = await read(
        { [IA]: { [`invite:${CODE}`]: entry("aa", plain) } },
        { aa: sealed },
      );
      expect(withEnd.found.requests.map((f) => f.linkEnd)).toEqual([7_000]);
      const without = await read(
        { [IB]: { [`invite:${CODE}`]: entry("bb", plain) } },
        { bb: bare },
      );
      expect(without.found.requests.map((f) => f.linkEnd)).toEqual([undefined]);
    });

    it("still lists an album-key entry with a plain key", async () => {
      const { found } = await read({ [IA]: { [FOLDER.shareKey]: request(KEY_A) } }, {});
      expect(found.requests.map((f) => [f.request.requesterKey, f.viaInvite])).toEqual([
        [KEY_A, false],
      ]);
    });
  });
});

describe("pendingJoinRequests", () => {
  it("drops enrolled, denied and answered invite requests", () => {
    const keys = ["1", "2", "3", "4", "5"].map((c) => c.repeat(64));
    const found = keys.map((k, i) => ({
      request: {
        folderId: "f1",
        folderName: "Trip",
        requesterKey: k,
        requesterName: "Bo",
        requestedAt: 5,
      },
      identity: `i${i}`,
      viaInvite: i >= 2,
    }));
    const pending = pendingJoinRequests(found, {
      registry: { version: 1, members: { m: { key: keys[0], name: "A", addedAt: 1 } } },
      denied: new Set([keys[1]]),
      answers: { i2: "declined" },
    });
    expect(pending.map((r) => r.requesterKey)).toEqual([keys[3], keys[4]]);
  });

  it("a held request is listed outside the current link times", () => {
    const found = (held: boolean) => [
      {
        request: {
          folderId: "f1",
          folderName: "Trip",
          requesterKey: "1".repeat(64),
          requesterName: "Bo",
          requestedAt: 1_000,
        },
        identity: "i",
        viaInvite: true,
        ...(held ? { held: true as const } : {}),
      },
    ];
    const options = {
      registry: { version: 1, members: {} },
      denied: new Set<string>(),
      answers: undefined,
      linkTimes: [{ from: 10_000_000, to: 20_000_000 }],
    };
    expect(pendingJoinRequests(found(true), options)).toHaveLength(1);
    expect(pendingJoinRequests(found(false), options)).toHaveLength(0);
  });

  it("carries each asker's identity key", () => {
    const found = ["x", "y"].map((id, i) => ({
      request: {
        folderId: "f1",
        folderName: "Trip",
        requesterKey: String(i).repeat(64),
        requesterName: "Bo",
        requestedAt: 5,
        shareKey: "s",
      },
      identity: `id-${id}`,
      viaInvite: i === 1,
    }));
    const pending = pendingJoinRequests(found, {
      registry: { version: 1, members: {} },
      denied: new Set<string>(),
      answers: undefined,
    });
    expect(pending.map((r) => r.requesterIdentity)).toEqual(["id-x", "id-y"]);
  });

  it("adds a check code per identity only when asked to", () => {
    const found = [
      {
        request: {
          folderId: "f1",
          folderName: "Trip",
          requesterKey: "a".repeat(64),
          requesterName: "Bo",
          requestedAt: 5,
          shareKey: "s",
        },
        identity: "idx",
        viaInvite: false,
      },
    ];
    const base = {
      registry: { version: 1 as const, members: {} },
      denied: new Set<string>(),
      answers: undefined,
    };
    const withCode = pendingJoinRequests(found, { ...base, checkCodeOf: (id) => "code-" + id });
    expect(withCode.map((r) => r.checkCode)).toEqual(["code-idx"]);
    const without = pendingJoinRequests(found, base);
    expect("checkCode" in without[0]!).toBe(false);
  });
});

describe("pendingJoinRequests after a decline", () => {
  const key = "1".repeat(64);
  const list = (
    requestedAt: number,
    answers: Record<string, "accepted" | "declined">,
    declinedAsks?: Record<string, number>,
  ) =>
    pendingJoinRequests(
      [
        {
          request: {
            folderId: "f1",
            folderName: "Trip",
            requesterKey: key,
            requesterName: "Bo",
            requestedAt,
          },
          identity: "i",
          viaInvite: true,
        },
      ],
      { registry: { version: 1, members: {} }, denied: new Set(), answers, declinedAsks },
    ).length;

  it("marks a newer ask from a declined phone, and nothing else", () => {
    const ask = (viaInvite: boolean, answers: Record<string, "accepted" | "declined">) =>
      pendingJoinRequests(
        [
          {
            request: {
              folderId: "f1",
              folderName: "Trip",
              requesterKey: key,
              requesterName: "Bo",
              requestedAt: 200,
            },
            identity: "i",
            viaInvite,
          },
        ],
        {
          registry: { version: 1, members: {} },
          denied: new Set(),
          answers,
          declinedAsks: { i: 100 },
        },
      )[0]!;
    expect(ask(true, { i: "declined" }).declinedEarlier).toBe(true);
    expect("declinedEarlier" in ask(true, {})).toBe(false);
    expect("declinedEarlier" in ask(false, { i: "declined" })).toBe(false);
  });

  describe("asks from somebody removed", () => {
    const REMOVED_AT = 5_000_000;
    const OLD_LINK = { from: 1_000_000, to: 90_000_000 };
    const NEW_LINK = { from: 6_000_000, to: 95_000_000 };
    const removal = { name: "Bo", at: REMOVED_AT, by: "Ada" };
    type Options = Parameters<typeof pendingJoinRequests>[1];
    interface RemovedAsk extends Partial<FoundJoinRequest> {
      requestedAt?: number;
    }
    function askOf(options: RemovedAsk): FoundJoinRequest {
      const { requestedAt = 7_000_000, ...ask } = options;
      const request = {
        folderId: "f1",
        folderName: "Trip",
        requesterKey: key,
        requesterName: "Bo",
        requestedAt,
      };
      return { request, identity: "i", viaInvite: true, ...ask };
    }
    function listed(ask: RemovedAsk, options: Partial<Options> = {}) {
      return pendingJoinRequests([askOf(ask)], {
        registry: { version: 1, members: {} },
        denied: new Set(),
        answers: undefined,
        linkTimes: [OLD_LINK, NEW_LINK],
        removals: { i: removal },
        ...options,
      });
    }

    it("does not list one made through a link from before the Remove", () => {
      expect(listed({ linkEnd: OLD_LINK.to })).toEqual([]);
    });

    it("lists a stranger's ask through that same link", () => {
      expect(listed({ linkEnd: OLD_LINK.to, identity: "j" })).toHaveLength(1);
    });

    it("judges one that names no link by the links that worked when it was made", () => {
      expect(listed({}, { linkTimes: [OLD_LINK] })).toEqual([]);
      expect(listed({})).toHaveLength(1);
    });

    it("judges one in an album without link times by its own time", () => {
      const albumWithout = { linkTimes: undefined };
      expect(listed({}, albumWithout)).toHaveLength(1);
      const early = { removals: { i: { ...removal, at: 8_000_000 } } };
      expect(listed({}, { ...albumWithout, ...early })).toEqual([]);
    });

    it("does not list one that was held or came without a link", () => {
      expect(listed({ linkEnd: NEW_LINK.to, held: true })).toEqual([]);
      expect(listed({ viaInvite: false })).toEqual([]);
    });

    it("lists one through a newer link, marked, though the Remove denied the key", () => {
      const found = listed({ linkEnd: NEW_LINK.to }, { denied: new Set([key]) });
      expect(found.map((ask) => ask.removedEarlier)).toEqual([removal]);
    });

    it("lists one through a newer link though the asker's clock is behind the Remove", () => {
      const justAfter = { from: REMOVED_AT + 60_000, to: 95_000_000 };
      const ask = { linkEnd: justAfter.to, requestedAt: REMOVED_AT - 60_000 };
      expect(listed(ask, { linkTimes: [OLD_LINK, justAfter] })).toHaveLength(1);
    });

    it("tells one whose clock is too far behind that the link does not work", () => {
      const requestedAt = NEW_LINK.from - 3_600_000;
      const ask = askOf({ linkEnd: NEW_LINK.to, requestedAt });
      const links = { linkTimes: [OLD_LINK, NEW_LINK] };
      expect(isRefusedReturn(ask, { ...links, removals: { i: removal } })).toBe(false);
      expect(linkTurnsAway(ask, links)).toBe("expired");
    });

    it("does not list one that names an old or unknown link, whatever time it claims, or no link before the Remove", () => {
      const times = [0, REMOVED_AT - 1, REMOVED_AT + 1, NEW_LINK.from, NEW_LINK.to];
      for (const requestedAt of times) {
        const unknownEnd = NEW_LINK.to + 1000;
        expect(listed({ linkEnd: OLD_LINK.to, requestedAt })).toEqual([]);
        expect(listed({ linkEnd: unknownEnd, requestedAt })).toEqual([]);
        const noLinks = { linkTimes: undefined };
        expect(listed({ linkEnd: NEW_LINK.to, requestedAt }, noLinks)).toEqual([]);
      }
      expect(listed({ requestedAt: REMOVED_AT })).toEqual([]);
    });
  });

  it("lists a newer ask, hides the answered one, an unknown time and an accepted one", () => {
    expect(list(200, { i: "declined" }, { i: 100 })).toBe(1);
    expect(list(100, { i: "declined" }, { i: 100 })).toBe(0);
    expect(list(200, { i: "declined" })).toBe(0);
    expect(list(200, { i: "accepted" }, { i: 100 })).toBe(0);
  });
});

describe("declinesShown", () => {
  const benId = "b".repeat(64);
  const cyrusId = "c".repeat(64);
  const dinaId = "d".repeat(64);
  const now = 10 * DECLINE_SHOWN_MS;

  interface DeclineAtOptions {
    at: number;
    linkEnd?: number;
  }

  function declineAt(options: DeclineAtOptions) {
    return { requesterKey: "1".repeat(64), name: "N", ...options };
  }

  it("lists this album's recent Nos newest first, none for a listed person or an old No", () => {
    const declines = {
      [benId]: declineAt({ at: now - 5, linkEnd: 77 }),
      [cyrusId]: declineAt({ at: now - 1 }),
      [dinaId]: declineAt({ at: now - DECLINE_SHOWN_MS }),
    };
    const key = "1".repeat(64);
    expect(declinesShown(declines, { folderId: "f", now, listed: new Set() })).toStrictEqual([
      { folderId: "f", requesterKey: key, requesterName: "N", declinedAt: now - 1 },
      { folderId: "f", requesterKey: key, requesterName: "N", declinedAt: now - 5, linkEnd: 77 },
    ]);
    const hidden = declinesShown(declines, { folderId: "f", now, listed: new Set([cyrusId]) });
    expect(hidden.map((one) => one.declinedAt)).toEqual([now - 5]);
    expect(declinesShown(undefined, { folderId: "f", now, listed: new Set() })).toEqual([]);
  });
});

describe("acceptJoinRequest", () => {
  const registry = {
    version: 1,
    members: { ["d".repeat(64)]: { key: "d".repeat(64), name: "Ann", addedAt: 1 } },
  };
  const asked = (key: string, name: string) => ({
    folderId: "f1",
    folderName: "Trip",
    requesterKey: key,
    requesterName: name,
    requestedAt: 5,
    shareKey: FOLDER.shareKey,
  });

  it("adds the requester with the name from its request", async () => {
    const [admin] = devices(1);
    const folder = await admin.ports.drives.openOwn("folder/a");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_700_000_000_000);
    try {
      const result = await acceptJoinRequest(folder, {
        registry,
        requesterKey: KEY_A,
        requests: [asked(KEY_B, "Other"), asked(KEY_A, "Bo")],
        color: 2,
      });
      const member = { key: KEY_A, name: "Bo", addedAt: 1_700_000_000_000, color: 2 };
      const next = { version: 1, members: { ...registry.members, [KEY_A]: member } };
      expect({
        result,
        stored: await readRegistry(folder, { log: admin.ports.log }),
        input: registry,
      }).toEqual({
        result: [null, { registry: next, member }],
        stored: next,
        input: {
          version: 1,
          members: { ["d".repeat(64)]: { key: "d".repeat(64), name: "Ann", addedAt: 1 } },
        },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("lets the person in with Sharing off when the Admin says so, and on otherwise", async () => {
    const [admin] = devices(1);
    const folder = await admin.ports.drives.openOwn("folder/sharing");
    const [, off] = await acceptJoinRequest(folder, {
      registry,
      requesterKey: KEY_A,
      requests: [asked(KEY_A, "Bo")],
      color: 2,
      isSharingOff: true,
    });
    expect(off?.member.isSharingOff).toBe(true);
    expect(
      (await readRegistry(folder, { log: admin.ports.log })).members[KEY_A]?.isSharingOff,
    ).toBe(true);
    const [, on] = await acceptJoinRequest(folder, {
      registry,
      requesterKey: KEY_B,
      requests: [asked(KEY_B, "Cy")],
      color: 3,
    });
    expect(on?.member).not.toHaveProperty("isSharingOff");
  });

  it("keeps the addedAt it is given", async () => {
    const [admin] = devices(1);
    const folder = await admin.ports.drives.openOwn("folder/a");
    const [err, accepted] = await acceptJoinRequest(folder, {
      registry,
      requesterKey: KEY_A,
      requests: [asked(KEY_A, "Bo")],
      color: 2,
      addedAt: 77,
    });
    expect({ err, addedAt: accepted?.member.addedAt }).toEqual({ err: null, addedAt: 77 });
  });

  it("names a requester without a request New member", async () => {
    const [admin] = devices(1);
    const folder = await admin.ports.drives.openOwn("folder/a");
    const [err, accepted] = await acceptJoinRequest(folder, {
      registry,
      requesterKey: KEY_A,
      requests: [asked(KEY_B, "Other")],
      color: 1,
    });
    expect({ err, name: accepted?.member.name }).toEqual({ err: null, name: "New member" });
  });

  it("gives already-enrolled for a member", async () => {
    const [admin] = devices(1);
    const folder = await admin.ports.drives.openOwn("folder/a");
    const result = await acceptJoinRequest(folder, {
      registry,
      requesterKey: "d".repeat(64),
      requests: [],
      color: 1,
    });
    expect({ result, stored: await readRegistry(folder, { log: admin.ports.log }) }).toEqual({
      result: [{ kind: "already-enrolled", message: "Member already enrolled" }, null],
      stored: { version: 1, members: {} },
    });
  });

  it("gives write-failed when the registry cannot be written", async () => {
    const [admin, other] = devices(2);
    const folder = await admin.ports.drives.openOwn("folder/a");
    const [openErr, readOnly] = await other.ports.drives.open(folder.key, { timeoutMs: 50 });
    if (openErr) throw openErr;
    const result = await acceptJoinRequest(readOnly, {
      registry,
      requesterKey: KEY_A,
      requests: [],
      color: 1,
    });
    expect(result).toEqual([{ kind: "write-failed", message: "Drive is not writable" }, null]);
  });
});

describe("join, request, accept", () => {
  it("the joiner ends up in the registry it reads", async () => {
    const [admin, joiner] = devices(2);
    const album = await admin.ports.drives.openOwn("folder/a");
    await album.put("/folder.json", json({ version: 1, name: "Trip" }));
    await album.put("/members.json", json({ version: 1, members: {} }));

    const [openErr, opened] = await openAlbum(joiner.ports, { shareKey: album.key });
    if (openErr) throw openErr;
    const identity = await joiner.ports.drives.openOwn("identity");
    const self = await joiner.ports.drives.openOwn("member/" + album.key);
    const [writeErr] = await writeJoinRequest(joiner.ports, {
      identityDrive: identity,
      folderDrive: opened.folderDrive,
      shareKey: album.key,
      requesterKey: self.key,
      requesterName: "Bo",
      folderName: opened.folderName,
    });
    expect(writeErr).toEqual(null);

    const found = await readJoinRequests(
      (identityKey) =>
        readOutbox((key) => openWithTopic(admin.ports, { key, server: false }), {
          identity: identityKey,
          log: admin.ports.log,
        }),
      {
        identities: [identity.key],
        folder: { id: "f1", name: "Trip", shareKey: album.key },
        openSealed: (s) => admin.ports.drives.openSealed(s),
        log: admin.ports.log,
      },
    );
    const registry = await readRegistry(album, { log: admin.ports.log });
    const pending = pendingJoinRequests(found.requests, {
      registry,
      denied: new Set(),
      answers: undefined,
    });
    expect(pending.map((r) => r.requesterKey)).toEqual([self.key]);

    const [acceptErr] = await acceptJoinRequest(album, {
      registry,
      requesterKey: self.key,
      requests: pending,
      color: 1,
    });
    expect(acceptErr).toEqual(null);

    const seen = await readRegistry(opened.folderDrive, { log: joiner.ports.log });
    expect(isEnrolled(seen, self.key)).toEqual(true);
  });
});

describe("pendingJoinRequests and link times", () => {
  const key = "1".repeat(64);
  const links = [{ from: 1_000_000, to: 2_000_000 }];
  const list = (requestedAt: number, viaInvite: boolean, invited?: string[]) =>
    pendingJoinRequests(
      [
        {
          request: {
            folderId: "f1",
            folderName: "Trip",
            requesterKey: key,
            requesterName: "Bo",
            requestedAt,
          },
          identity: "i",
          viaInvite,
        },
      ],
      {
        registry: { version: 1, members: {} },
        denied: new Set(),
        answers: undefined,
        linkTimes: links,
        invited: new Set(invited),
      },
    ).length;

  it("drops a late invite ask and lists an on-time one", () => {
    expect(list(1_500_000, true)).toBe(1);
    expect(list(9_000_000_000, true)).toBe(0);
  });

  it("never drops a non-invite ask for time, and an invited friend is left to the invited rule", () => {
    expect(list(9_000_000_000, false)).toBe(1);
    expect(list(9_000_000_000, true, ["i"])).toBe(0);
    expect(list(1_500_000, true, ["i"])).toBe(0);
  });
});

describe("pendingJoinRequests names the link", () => {
  const A = { from: 1_000_000, to: 1_000_000 + 7 * 86_400_000 };
  const B = { from: 1_000_000 + 86_400_000, to: 1_000_000 + 2 * 86_400_000 };
  const during = B.from + 3_600_000;
  const list = (
    f: { linkEnd?: number; requestedAt?: number; held?: true; viaInvite?: boolean },
    linkTimes = [A, B],
  ) =>
    pendingJoinRequests(
      [
        {
          request: {
            folderId: "f1",
            folderName: "Trip",
            requesterKey: "1".repeat(64),
            requesterName: "Bo",
            requestedAt: f.requestedAt ?? during,
          },
          identity: "i",
          viaInvite: f.viaInvite ?? true,
          ...(f.held && { held: f.held }),
          ...(f.linkEnd !== undefined && { linkEnd: f.linkEnd }),
        },
      ],
      {
        registry: { version: 1, members: {} },
        denied: new Set(),
        answers: undefined,
        linkTimes,
      },
    );

  it("names the window whose end the asker's link carried", () => {
    expect(list({ linkEnd: B.to })[0]?.link).toEqual({ madeAt: B.from, endsAt: B.to });
    expect(list({ linkEnd: A.to })[0]?.link).toEqual({ madeAt: A.from, endsAt: A.to });
  });

  it("names the link for an ask a few minutes either side of its window (clock slack)", () => {
    expect(list({ linkEnd: B.to, requestedAt: B.from - 5 * 60_000 })[0]?.link?.endsAt).toBe(B.to);
    expect(list({ linkEnd: B.to, requestedAt: B.to + 5 * 60_000 })[0]?.link?.endsAt).toBe(B.to);
  });

  it("names a link that ended while the request waited", () => {
    expect(list({ linkEnd: B.to })[0]?.link?.endsAt).toBe(B.to);
    expect(B.to).toBeLessThan(Date.now());
  });

  it("names nothing, and still lists, when it cannot tell", () => {
    for (const rows of [
      list({}),
      list({}, [A]),
      list({ linkEnd: B.to, held: true }),
      list({ linkEnd: B.to, viaInvite: false }),
    ]) {
      expect(rows).toHaveLength(1);
      expect(rows[0]).not.toHaveProperty("link");
    }
  });

  it("does not list an ask whose link end matches no window, or that falls outside its window", () => {
    expect(list({ linkEnd: B.to + 1000 })).toHaveLength(0);
    expect(list({ linkEnd: B.to, requestedAt: A.from + 1000 })).toHaveLength(0);
    expect(list({ linkEnd: B.to, requestedAt: B.to + 20 * 60_000 })).toHaveLength(0);
  });

  it("does not list an ask made with an ended link, even one made before the end", () => {
    const ended = [A, { ...B, ended: B.to - 1 }];
    expect(list({ linkEnd: B.to }, ended)).toHaveLength(0);
    expect(list({ linkEnd: A.to }, ended)).toHaveLength(1);
  });
});

describe("asks remembered across reads", () => {
  const read = (listed: Record<string, string[]>) =>
    new Map(Object.entries(listed).map(([id, keys]) => [id, new Set(keys)]));

  it("remembers the identity a key was first listed under", () => {
    const memory = new Map<string, Set<string>>();
    noteListedAsks(memory, read({ i1: [KEY_A] }));
    expect(rememberedIdentities(memory)).toEqual(new Map([[KEY_A, "i1"]]));
  });

  it("forgets an identity whose read outbox no longer lists the key", () => {
    const memory = new Map<string, Set<string>>();
    noteListedAsks(memory, read({ i1: [KEY_A] }));
    noteListedAsks(memory, read({ i1: [] }));
    expect(memory.size).toBe(0);
  });

  it("keeps an identity whose outbox was not read this time", () => {
    const memory = new Map<string, Set<string>>();
    noteListedAsks(memory, read({ i1: [KEY_A] }));
    noteListedAsks(memory, read({}));
    expect(rememberedIdentities(memory)).toEqual(new Map([[KEY_A, "i1"]]));
  });

  it("drops both asks for a key listed under two identities in different reads, until one is left", () => {
    const memory = new Map<string, Set<string>>();
    const first = applyAskMemory(
      { requests: [], ambiguous: [], listedKeys: read({ i1: [KEY_A] }) } as never,
      memory,
    );
    expect(first.ambiguous).toEqual([]);
    const later = applyAskMemory(
      { requests: [], ambiguous: [], listedKeys: read({ i2: [KEY_A] }) } as never,
      memory,
    );
    expect(later.ambiguous).toEqual([KEY_A]);
    const left = applyAskMemory(
      { requests: [], ambiguous: [], listedKeys: read({ i1: [] }) } as never,
      memory,
    );
    expect(left.ambiguous).toEqual([]);
    expect(rememberedIdentities(memory)).toEqual(new Map([[KEY_A, "i2"]]));
  });

  it("an ask a removed member's drive names under another identity never shows", async () => {
    const [admin, joiner] = devices(2);
    const drive = await outbox(joiner, "id", { [FOLDER.shareKey]: request(KEY_A) });
    const found = await readJoinRequests(opener({ i2: drive }), {
      identities: ["i2"],
      folder: FOLDER,
      known: new Map([[KEY_A, "i1"]]),
      openSealed: (s) => admin.ports.drives.openSealed(s),
      log: admin.ports.log,
    });
    expect(found.requests).toEqual([]);
  });

  it("the same identity coming back is shown", async () => {
    const [admin, joiner] = devices(2);
    const drive = await outbox(joiner, "id", { [FOLDER.shareKey]: request(KEY_A) });
    const found = await readJoinRequests(opener({ i1: drive }), {
      identities: ["i1"],
      folder: FOLDER,
      known: new Map([[KEY_A, "i1"]]),
      openSealed: (s) => admin.ports.drives.openSealed(s),
      log: admin.ports.log,
    });
    expect(found.requests.map((f) => f.identity)).toEqual(["i1"]);
  });

  it("a row shown from an earlier read does not turn into another identity's ask", async () => {
    const [admin, joiner] = devices(2);
    const mine = await outbox(joiner, "a", { [FOLDER.shareKey]: request(KEY_A) });
    const memory = new Map<string, Set<string>>();
    const first = applyAskMemory(
      await readJoinRequests(opener({ i1: mine }), {
        identities: ["i1"],
        folder: FOLDER,
        known: rememberedIdentities(memory),
        openSealed: (s) => admin.ports.drives.openSealed(s),
        log: admin.ports.log,
      }),
      memory,
    );
    expect(first.requests.map((f) => f.identity)).toEqual(["i1"]);
    const theirs = await outbox(joiner, "b", { [FOLDER.shareKey]: request(KEY_A) });
    const later = applyAskMemory(
      await readJoinRequests(opener({ i1: mine, i2: theirs }), {
        identities: ["i1", "i2"],
        folder: FOLDER,
        known: rememberedIdentities(memory),
        openSealed: (s) => admin.ports.drives.openSealed(s),
        log: admin.ports.log,
      }),
      memory,
    );
    expect(later.requests).toEqual([]);
    expect(later.ambiguous).toEqual([KEY_A]);
  });
});
