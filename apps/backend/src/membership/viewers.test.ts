import { beforeEach, expect, it } from "vite-plus/test";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../../test/fakes/fake-world";
import type { Drive } from "../ports/drive-store";
import { DRIVE_PATH_MEMBERS, DRIVE_PATH_VIEWERS } from "./join";
import { parseRegistry, parseViewers } from "./records";
import { makeMemberViewer, makeViewerMember, seatViewer } from "./viewers";

const BEN = "be".repeat(32);

let drive: Drive;
/** The list that cannot be written now. */
let broken: string | undefined;

beforeEach(async () => {
  const hub = createFakeHub();
  const own = await createFakeDriveStore({ hub, node: addFakeNode(hub) }).openOwn("album");
  broken = undefined;
  drive = {
    ...own,
    put(path, bytes, options) {
      if (path === broken) return Promise.reject(new Error("no space left on device"));
      return own.put(path, bytes, options);
    },
  };
});

async function lists() {
  const [members, viewers] = await Promise.all(
    [DRIVE_PATH_MEMBERS, DRIVE_PATH_VIEWERS].map((path) => drive.readSmall(path, 100_000)),
  );
  return { registry: parseRegistry(members ?? null), viewers: parseViewers(viewers ?? null) };
}

interface ListedOptions {
  keptVersion?: number;
}

function listed(options: ListedOptions = {}) {
  return { [BEN]: { key: BEN, name: "Ben", addedAt: 1, ...options } };
}

interface WriteOptions {
  file: object;
}

async function write(path: string, options: WriteOptions): Promise<void> {
  await drive.put(path, Buffer.from(JSON.stringify({ version: 1, ...options.file })));
}

it("keeps the photos added since a change to Viewer that stopped halfway", async () => {
  await write(DRIVE_PATH_MEMBERS, { file: { members: listed() } });
  broken = DRIVE_PATH_MEMBERS;
  const [failed] = await makeMemberViewer(drive, {
    ...(await lists()),
    memberKey: BEN,
    keptVersion: 5,
  });
  expect(failed?.kind).toBe("write-failed");
  broken = undefined;
  await makeMemberViewer(drive, { ...(await lists()), memberKey: BEN, keptVersion: 9 });
  const { registry, viewers } = await lists();
  expect(registry.members).toEqual({});
  expect(viewers.viewers[BEN]?.keptVersion).toBe(9);
});

it("keeps the photos added since a change to Collaborator that stopped halfway", async () => {
  await write(DRIVE_PATH_VIEWERS, { file: { viewers: listed({ keptVersion: 5 }) } });
  broken = DRIVE_PATH_VIEWERS;
  await makeViewerMember(drive, { ...(await lists()), memberKey: BEN });
  broken = undefined;
  await makeMemberViewer(drive, { ...(await lists()), memberKey: BEN, keptVersion: 90 });
  expect((await lists()).viewers.viewers[BEN]?.keptVersion).toBe(90);
});

it("seats a Viewer with Sharing off only when asked to", async () => {
  const [, off] = await seatViewer(drive, {
    ...(await lists()),
    requesterKey: BEN,
    requests: [],
    color: 1,
    isSharingOff: true,
  });
  expect(off?.viewer.isSharingOff).toBe(true);
  expect((await lists()).viewers.viewers[BEN]?.isSharingOff).toBe(true);
  const ADA = "ad".repeat(32);
  const [, on] = await seatViewer(drive, {
    ...(await lists()),
    requesterKey: ADA,
    requests: [],
    color: 2,
  });
  expect(on?.viewer).not.toHaveProperty("isSharingOff");
});

it("keeps Sharing off when a Collaborator becomes a Viewer and back", async () => {
  await write(DRIVE_PATH_MEMBERS, {
    file: { members: { [BEN]: { key: BEN, name: "Ben", addedAt: 1, isSharingOff: true } } },
  });
  await makeMemberViewer(drive, { ...(await lists()), memberKey: BEN, keptVersion: 3 });
  expect((await lists()).viewers.viewers[BEN]?.isSharingOff).toBe(true);
  await makeViewerMember(drive, { ...(await lists()), memberKey: BEN });
  expect((await lists()).registry.members[BEN]?.isSharingOff).toBe(true);
});
