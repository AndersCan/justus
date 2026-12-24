/** Someone removed while their phone was off hears it from another member: the Admin's phone need not be on again. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import type { MembershipNote } from "../src/albums/membership-note.ts";
import type { DriveStore } from "../src/ports/drive-store.ts";
import { ok } from "./p2p-old-drives.helpers.ts";
import type { Peer } from "./p2p-scenarios.ts";
import { eventually } from "./real-peers.ts";
import { albumOfThree, closeAlbums, joinAlbum, keyOf } from "./video-album.ts";

afterEach(closeAlbums);

interface SavedState {
  folders: { notes?: Record<string, MembershipNote> }[];
}

/** Every read of the Admin's list of removed people finds nothing on this phone. */
function cannotReadRemovedList(peer: Peer): void {
  if (peer.name !== "Dora") return;
  const open = peer.drives.open.bind(peer.drives);
  peer.drives.open = async (...args: Parameters<DriveStore["open"]>) => {
    const opened = await open(...args);
    const drive = opened[1];
    if (drive) {
      const readSmall = drive.readSmall.bind(drive);
      drive.readSmall = async (path, ...rest) =>
        path === "/removed-people.json" ? undefined : readSmall(path, ...rest);
    }
    return opened;
  };
}

function noteOn(peer: Peer, identity: string): MembershipNote | undefined {
  const saved: SavedState = JSON.parse(readFileSync(join(peer.storageDir, "justus.json"), "utf8"));
  return saved.folders[0]?.notes?.[identity];
}

it("a member's phone tells the removed person, with the Admin's phone off", async () => {
  const { net, admin, joiner: ben, folderId } = await albumOfThree(cannotReadRemovedList);
  const { peer } = await joinAlbum({ net, admin, name: "Dora" });
  const doraId = peer.store.identity() ?? "";
  const doraKey = await keyOf(admin, "Dora");
  await eventually(
    () => Promise.resolve(noteOn(ben, doraId)),
    (note) => note?.state === "in",
    "Dora's phone shows Ben her note",
  );
  await peer.stop();

  await ok(admin.store.removeMember(folderId, doraKey));
  await eventually(
    () => Promise.resolve(noteOn(ben, doraId)),
    (note) => note?.state === "out",
    "Ben's phone holds the note of the Remove",
  );
  await admin.stop();

  const dora = await net.peer("Dora", peer.storageDir);
  await eventually(
    () => dora.store.folders(),
    ({ folders }) => folders[0]?.notice?.kind === "removed",
    "Dora hears it from Ben",
  );
  expect(noteOn(dora, doraId)).toEqual(noteOn(ben, doraId));
}, 240_000);
