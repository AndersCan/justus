/**
 * The saved No a joiner gets (`declines`, `declinedAsks`) and the "asked again"
 * mark (`declinedEarlier`) must follow the ask they belong to: a rolled-back
 * Accept gives the No back, and a re-ask marks only through the link it was declined
 * on.
 */
import { albumKeyFor, createFakeHub, type FakeHub } from "./fakes/fake-world.ts";
import { describe, it, expect } from "vite-plus/test";
import { type FakeStoreDeps, fakeStoreDeps, peerPhone } from "./fakes/fake-store-deps.ts";
import type { Files } from "../src/ports/files.ts";
import { createPhotoStore } from "../src/photo-store.ts";
import type { Drive } from "../src/ports/drive-store.ts";
import { join } from "node:path";
import { createFakeFiles } from "./fakes/fake-files.ts";

function buildStore(name: string, hub: FakeHub, deps: Partial<FakeStoreDeps> = {}) {
  const full = fakeStoreDeps({ hub, deviceName: name, ...deps });
  return { store: createPhotoStore(full), deps: full };
}

const identityOf = (s: { store: { debugState(): unknown } }) =>
  (s.store.debugState() as { identityDrive: string }).identityDrive;

async function until(done: () => boolean | Promise<boolean>, ms = 2_000): Promise<void> {
  for (let waited = 0; waited < ms && !(await done()); waited += 10) {
    await new Promise((r) => setTimeout(r, 10));
  }
}

async function scenario(
  adminDeps?: Partial<FakeStoreDeps>,
  joinerDeps?: Partial<FakeStoreDeps>,
  hub = createFakeHub(),
) {
  const admin = buildStore("Admin", hub, adminDeps);
  const joiner = buildStore("Joiner", hub, joinerDeps);
  await admin.store.ready();
  await joiner.store.ready();
  const created = await admin.store.createFolder("Trip");
  const { id: folderId, invite } = created[1]!.folder;
  const owner = identityOf(admin);
  const outboxKey = identityOf(joiner);
  const outbox = await openDrive(joiner, outboxKey);
  return {
    hub,
    admin,
    joiner,
    outbox,
    outboxKey,
    adminTopic: admin.deps.drives.discoveryKeyOf(owner),
    folderId,
    invite: invite!,
    owner,
    close: async () => {
      await admin.store.close();
      await joiner.store.close();
    },
  };
}
type Scenario = Awaited<ReturnType<typeof scenario>>;

async function openDrive(
  on: { deps: FakeStoreDeps },
  key: string,
  albumKey?: Uint8Array,
): Promise<Drive> {
  const [err, drive] = await on.deps.drives.open(key, { timeoutMs: 1_000, albumKey });
  if (err || !drive) throw err ?? new Error("drive did not open");
  return drive;
}

async function albumDriveOf(s: Scenario): Promise<Drive> {
  const folder = (await s.admin.store.folders()).folders.find((f) => f.id === s.folderId)!;
  return openDrive(
    s.admin,
    folder.driveKey,
    albumKeyFor(s.admin.deps, { driveKey: folder.driveKey }),
  );
}

async function connect(s: Scenario) {
  const phone = peerPhone(s.hub, { identityKey: s.outboxKey });
  phone.meet(s.adminTopic);
  await until(() => phone.events.some((e) => e.type === "identified"));
  return phone;
}

async function outboxText(drive: Drive): Promise<string> {
  return (await drive.readSmall("/requests.json", 1 << 20)) ?? "";
}

async function filedOutbox(s: { outbox: Drive }): Promise<string> {
  await until(async () => (await outboxText(s.outbox)).includes("sealedKey"));
  return outboxText(s.outbox);
}

/** Files a newer ask from the same phone, as the joiner's outbox would after a re-ask. */
async function bumpAsk(s: Scenario) {
  const file = JSON.parse(await filedOutbox(s));
  file.requests[`invite:${s.invite.code}`].requestedAt += 1;
  await s.outbox.put("/requests.json", Buffer.from(JSON.stringify(file)));
}

interface SavedFolderDeps {
  fs: Files;
  storageDir: string;
}

function savedFolder(deps: SavedFolderDeps) {
  return JSON.parse(String(deps.fs.readFileSync(join(deps.storageDir, "justus.json"), "utf8")))
    .folders[0];
}

describe("a rolled-back Accept gives back the earlier No", () => {
  it("#1103: a failed Accept after a No keeps the No in declines", async () => {
    const s = await scenario();
    await s.joiner.store.ask({ code: s.invite.code, owner: s.owner });
    await connect(s);
    const first = (await s.admin.store.requests()).requests;
    await s.admin.store.respond(s.folderId, first[0].requesterKey, false);
    const { answers, declines } = savedFolder(s.admin.deps);
    expect(answers).toBeDefined();
    expect(declines).toBeDefined();

    await bumpAsk(s);
    const again = (await s.admin.store.requests()).requests;
    expect(again).toHaveLength(1);
    const albumDrive = await albumDriveOf(s);
    const put = albumDrive.put.bind(albumDrive);
    albumDrive.put = (async (path: string, data: Buffer) => {
      if (path === "/members.json") throw new Error("disk full");
      return put(path, data);
    }) as typeof albumDrive.put;
    const failed = await s.admin.store.respond(s.folderId, again[0].requesterKey, true);
    albumDrive.put = put;
    expect(failed[0]?.message).toContain("disk full");

    const saved = savedFolder(s.admin.deps);
    expect({ answers: saved.answers, declines: saved.declines }).toEqual({ answers, declines });
    await s.close();
  });

  it("a No filed while a failed Accept is writing stays after the rollback", async () => {
    const scene = await scenario();
    await scene.joiner.store.ask({ code: scene.invite.code, owner: scene.owner });
    await connect(scene);
    const first = (await scene.admin.store.requests()).requests;
    await scene.admin.store.respond(scene.folderId, first[0].requesterKey, false);
    const earlier = savedFolder(scene.admin.deps).declines;
    const [identity] = Object.keys(earlier);

    await bumpAsk(scene);
    const again = (await scene.admin.store.requests()).requests;
    const albumDrive = await albumDriveOf(scene);
    const put = albumDrive.put.bind(albumDrive);
    // The album answers one change at a time, so this No waits until the failed Accept has rolled back.
    let newerNo: Promise<unknown> | undefined;
    albumDrive.put = (path: string, data: Buffer) => {
      if (path !== "/members.json") return put(path, data);
      newerNo = scene.admin.store.respond(scene.folderId, again[0].requesterKey, false);
      return Promise.reject(new Error("disk full"));
    };
    const failed = await scene.admin.store.respond(scene.folderId, again[0].requesterKey, true);
    albumDrive.put = put;
    expect(failed[0]?.message).toBe("Cannot enroll the member: disk full");
    await newerNo;

    const saved = savedFolder(scene.admin.deps);
    expect({ answers: saved.answers, identities: Object.keys(saved.declines) }).toEqual({
      answers: { [identity]: "declined" },
      identities: [identity],
    });
    expect(saved.declines[identity].at).toBeGreaterThan(earlier[identity].at);
    await scene.close();
  });

  it("#1103: a Viewer whose seat cannot be written gets the earlier No back", async () => {
    const scene = await scenario();
    await scene.joiner.store.ask({ code: scene.invite.code, owner: scene.owner });
    await connect(scene);
    const first = (await scene.admin.store.requests()).requests;
    await scene.admin.store.respond(scene.folderId, first[0].requesterKey, false);
    const { answers, declines, declinedAsks } = savedFolder(scene.admin.deps);
    expect(answers).toBeDefined();
    expect(declines).toBeDefined();
    expect(declinedAsks).toBeDefined();

    await bumpAsk(scene);
    const again = (await scene.admin.store.requests()).requests;
    const albumDrive = await albumDriveOf(scene);
    const put = albumDrive.put.bind(albumDrive);
    albumDrive.put = (path: string, data: Buffer) =>
      path === "/viewers.json" ? Promise.reject(new Error("disk full")) : put(path, data);
    const failed = await scene.admin.store.respond(
      scene.folderId,
      again[0].requesterKey,
      true,
      "reader",
    );
    albumDrive.put = put;
    expect(failed[0]?.message).toBe("Cannot add the Viewer: disk full");

    const saved = savedFolder(scene.admin.deps);
    expect({
      answers: saved.answers ?? {},
      declines: saved.declines,
      declinedAsks: saved.declinedAsks,
    }).toEqual({ answers, declines, declinedAsks });
    await scene.close();
  });
});

describe("the asked-again mark follows the link", () => {
  const CODE = "c".repeat(64);
  const OWNER = "d".repeat(64);
  const LINK_END = Date.now() + 86_400_000;

  /** A joiner whose saved state holds a declined ask through LINK_END. */
  async function declinedJoiner() {
    const files = createFakeFiles();
    const storageDir = files.mkdtempSync("/justus-decline-records-");
    files.writeFileSync(
      join(storageDir, "justus.json"),
      JSON.stringify({
        version: 2,
        name: "Joiner",
        folders: [],
        activeFolderId: null,
        asks: [
          {
            code: CODE,
            owner: OWNER,
            albumName: "Trip",
            ownerName: "Admin",
            askedAt: 1,
            status: "declined",
            linkEnd: LINK_END,
          },
        ],
        offers: [],
        gone: [],
      }),
    );
    const scene = await scenario(undefined, { storageDir, fs: files });
    return scene;
  }

  it("#1106: a re-ask through the link that was declined is marked", async () => {
    const s = await declinedJoiner();
    const asked = await s.joiner.store.ask({ code: CODE, owner: OWNER, linkEnd: LINK_END });
    expect(asked[1]!.ask.declinedEarlier).toBe(true);
    await s.close();
  });

  it("#1106: a re-ask through a different link after a No is not marked", async () => {
    const s = await declinedJoiner();
    const asked = await s.joiner.store.ask({ code: CODE, owner: OWNER, linkEnd: LINK_END + 1000 });
    expect(asked[1]!.ask.status).toBe("waiting");
    expect(asked[1]!.ask).not.toHaveProperty("declinedEarlier");
    await s.close();
  });
});
