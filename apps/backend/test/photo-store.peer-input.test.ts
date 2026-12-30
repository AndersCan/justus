/**
 * Join-request outboxes are written by the requester, so every field is a
 * claim from a peer the Admin does not trust yet. These tests pin the intake
 * rules: malformed entries are dropped and an oversized
 * outbox is ignored.
 */
import { describe, it, expect } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import { join } from "node:path";
import type { Drive } from "../src/ports/drive-store.ts";
import { createFakeHub } from "./fakes/fake-world.ts";
import { fakeStoreDeps, peerPhone } from "./fakes/fake-store-deps.ts";

function buildStore(name: string, hub: ReturnType<typeof createFakeHub>) {
  const deps = fakeStoreDeps({ hub, deviceName: name });
  const store = createPhotoStore(deps);
  const identity = () => (store.debugState() as { identityDrive: string }).identityDrive;
  return { store, deps, identity };
}

/** A creator with one album and one requester that has filed a join request
 * and been announced on the album's topic. */
async function scenario() {
  const hub = createFakeHub();
  const first = buildStore("Creator", hub);
  const requesterBuilt = buildStore("Requester", hub);
  await first.store.ready();
  await requesterBuilt.store.ready();
  const created = await first.store.createFolder("Trip");
  const folderId = created[1]!.folder.id;
  const creatorIdentity = first.identity();
  const creator = first.store;
  const requester = requesterBuilt.store;
  const { shareKey, invite } = created[1]!.folder;
  expect((await requester.ask({ code: invite!.code, owner: creatorIdentity }))[0]).toBeNull();
  const outbox = await requesterBuilt.deps.drives.openOwn();
  // Ask returns before the write.
  await expect
    .poll(async () => (await outbox.readSmall("/requests.json", 1 << 20)) ?? "")
    .toContain("sealedKey");
  const phone = peerPhone(hub, { identityKey: requesterBuilt.identity() });
  phone.meet(first.deps.drives.discoveryKeyOf(creatorIdentity));
  for (let i = 0; i < 200 && !phone.events.some((e) => e.type === "identified"); i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
  const close = async () => {
    await creator.close();
    await requester.close();
  };
  const savedHolders = () => {
    const file = join(first.deps.storageDir, "justus.json");
    const { folders } = JSON.parse(first.deps.fs.readFileSync(file, "utf8")) as {
      folders: { id: string; holders?: Record<string, string> }[];
    };
    return folders.find(({ id }) => id === folderId)?.holders;
  };
  const requesterIdentity = requesterBuilt.identity();
  return { creator, outbox, folderId, shareKey, requesterIdentity, savedHolders, close };
}

async function readOutbox(drive: Drive): Promise<Record<string, unknown>> {
  const text = await drive.readSmall("/requests.json", 1 << 20);
  return text ? (JSON.parse(text) as { requests: Record<string, unknown> }).requests : {};
}

describe("join-request intake", () => {
  it("drops malformed entries", async () => {
    const s = await scenario();
    const genuine = await readOutbox(s.outbox);
    await s.outbox.put(
      "/requests.json",
      Buffer.from(
        JSON.stringify({
          version: 1,
          requests: {
            ...genuine,
            notAKey: { shareKey: s.shareKey, requesterKey: "../../etc", requesterName: "Bad" },
            nullEntry: null,
            numberKey: { shareKey: s.shareKey, requesterKey: 42 },
          },
        }),
      ),
    );

    const { requests } = await s.creator.requests();
    expect(requests).toHaveLength(1);
    expect(requests[0].requesterName).toBe("Requester");
    await s.close();
  });

  it("ignores an outbox larger than the peer JSON cap", async () => {
    const s = await scenario();
    const genuine = await readOutbox(s.outbox);
    await s.outbox.put(
      "/requests.json",
      Buffer.from(
        JSON.stringify({
          version: 1,
          requests: genuine,
          padding: "x".repeat(1024 * 1024),
        }),
      ),
    );

    expect((await s.creator.requests()).requests).toHaveLength(0);
    await s.close();
  });

  it("saves whose drive it is when the Admin accepts, before that drive says so", async () => {
    const s = await scenario();
    const [pending] = (await s.creator.requests()).requests;
    expect((await s.creator.respond(s.folderId, pending.requesterKey, true))[0]).toBeNull();
    expect(s.savedHolders()).toEqual({ [pending.requesterKey]: s.requesterIdentity });
    await s.close();
  });
});
