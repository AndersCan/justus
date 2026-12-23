/** Two members who were never on together meet once the Admin's phone is off for good. */
import { afterEach, describe, it } from "vite-plus/test";
import type { DriveStore } from "../src/ports/drive-store.ts";
import { addPhoto } from "./p2p-old-drives.helpers.ts";
import { sharedAlbum, type Peer } from "./p2p-scenarios.ts";
import { eventually } from "./real-peers.ts";
import { albumNet, closeAlbums, joinAlbum, servers } from "./video-album.ts";

afterEach(closeAlbums);

/** What a phone shows when each photo it lists is opened: photo name to its bytes, "21,22,23". */
async function openedOn(phone: Peer): Promise<Record<string, string>> {
  const photos = await phone.store.list({ all: true });
  const opened = await Promise.all(
    photos.map(async ({ name, url }) => {
      const answer = await servers.get(phone.name)?.get(new URL(url).pathname);
      const isOpen = answer !== undefined && answer.status < 300;
      return [name, isOpen ? new Uint8Array(answer.body).join() : "nothing"] as const;
    }),
  );
  return Object.fromEntries(opened);
}

/** Every phone in `phones` opens every photo in `photos`, name to bytes, and lists no other. */
async function untilOpen(phones: Peer[], photos: Record<string, string>): Promise<void> {
  const wanted = Object.entries(photos);
  for (const phone of phones) {
    await eventually(
      () => openedOn(phone),
      (opened) =>
        Object.keys(opened).length === wanted.length &&
        wanted.every(([name, bytes]) => opened[name] === bytes),
      `${phone.name} opens ${Object.keys(photos).join()}`,
      40_000,
    );
  }
}

/** Until `isAdaOff` says yes, this phone cannot read Cy's device file. */
function hideCysDevice(ben: Peer, isAdaOff: () => boolean): void {
  const open = ben.drives.open.bind(ben.drives);
  ben.drives.open = async (...args: Parameters<DriveStore["open"]>) => {
    const opened = await open(...args);
    const drive = opened[1];
    if (drive) {
      const readSmall = drive.readSmall.bind(drive);
      drive.readSmall = async (path, ...rest) => {
        const text = await readSmall(path, ...rest);
        const isHidden = path === "/device.json" && !isAdaOff() && text?.includes('"Cy"');
        return isHidden ? undefined : text;
      };
    }
    return opened;
  };
}

interface MeetOptions {
  /** Whether Ben reads Cy's device file while the Admin's phone is on. */
  readsDeviceFile: boolean;
}

async function meetWithoutAda({ readsDeviceFile }: MeetOptions) {
  let isAdaOff = false;
  const net = await albumNet((peer) => {
    if (peer.name === "Ben" && !readsDeviceFile) hideCysDevice(peer, () => isAdaOff);
  });
  const { admin: ada, joiner: cy, joinerFolderId } = await sharedAlbum(net, "Ada", "Cy");
  // `sharedAlbum` gives Ada this one.
  const before = { "a.jpg": "211,2,3", "cy.jpg": "21,22,23" };
  await addPhoto(cy, joinerFolderId, "cy.jpg", 21);
  await untilOpen([ada, cy], before);
  await cy.stop();

  const { peer: ben, folderId } = await joinAlbum({ net, admin: ada, name: "Ben" });
  await untilOpen([ben], before);
  await ada.stop();
  isAdaOff = true;

  const cyAgain = await net.peer("Cy", cy.storageDir);
  await addPhoto(cyAgain, joinerFolderId, "cy2.jpg", 41);
  await addPhoto(ben, folderId, "ben.jpg", 61);
  const photos = { ...before, "cy2.jpg": "41,42,43", "ben.jpg": "61,62,63" };
  return { net, photos, ben, cy: cyAgain, benFolder: folderId, cyFolder: joinerFolderId };
}

describe("two members who meet for the first time with the Admin's phone off for good", () => {
  it("get each other's photos, also after both restart", async () => {
    const met = await meetWithoutAda({ readsDeviceFile: true });
    await untilOpen([met.ben, met.cy], met.photos);
    await met.ben.stop();
    await met.cy.stop();

    const ben = await met.net.peer("Ben", met.ben.storageDir);
    const cy = await met.net.peer("Cy", met.cy.storageDir);
    await addPhoto(ben, met.benFolder, "late-ben.jpg", 81);
    await addPhoto(cy, met.cyFolder, "late-cy.jpg", 101);
    await untilOpen([ben, cy], { ...met.photos, "late-ben.jpg": "81,82,83", "late-cy.jpg": "101,102,103" });
  }, 240_000);

  it("get each other's photos when the new one never read the other's device file", async () => {
    const met = await meetWithoutAda({ readsDeviceFile: false });
    await untilOpen([met.ben, met.cy], met.photos);
  }, 240_000);
});
