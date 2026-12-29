/** The phone code of a new phone does not bring back the person who was removed; an invite the Admin sends does. */
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import { PhotoError } from "../../src/photo-error.ts";
import {
  albumOfNewPhone,
  closeDevices,
  type Device,
  identityOf,
  lostPhone,
  type SavedAlbum,
  savedText,
  startAgain,
  stop,
  WAIT,
} from "../fakes/lost-phone.ts";
import type { SyncStatus } from "../p2p-scenarios.ts";

type Member = SyncStatus["members"][number];

afterEach(closeDevices);

interface RemovedOptions {
  albumId: string;
  identity: string;
}

/** Starts the device again as if that identity had been removed from the album before. */
async function startWithRemoved(device: Device, options: RemovedOptions): Promise<Device> {
  const { albumId, identity } = options;
  await stop(device);
  const saved: { folders: SavedAlbum[] } = JSON.parse(savedText(device));
  const removals = { [identity]: { name: "Ada", at: Date.now() } };
  const folders = saved.folders.map((album) => {
    return album.id === albumId ? { ...album, removals } : album;
  });
  const { fs, storageDir } = device.deps;
  fs.writeFileSync(join(storageDir, "justus.json"), JSON.stringify({ ...saved, folders }));
  return startAgain(device);
}

it.each([
  { told: "the person was removed by their first phone", isRemoved: true },
  { told: "nobody was removed", isRemoved: false },
])(
  "the code of the new phone when $told",
  async ({ isRemoved }) => {
    const scene = await lostPhone();
    const { ada, fresh } = scene;
    // Ben knows the new phone's code by an album they are in together.
    const { shareKey: code } = await albumOfNewPhone(scene);
    const [failed, made] = await scene.ben.store.createFolder("Bens own");
    if (failed) throw failed;
    const albumId = made.folder.id;
    const ben = isRemoved
      ? await startWithRemoved(scene.ben, { albumId, identity: identityOf(ada) })
      : await startAgain(scene.ben);
    async function refusedWith(): Promise<string | undefined> {
      return (await ben.store.enroll(code))[0]?.code;
    }
    async function offersAtFresh(): Promise<number> {
      return (await fresh.store.folders()).offers.length;
    }
    // Ben's phone first has to hear again whose drive the code is.
    async function namesTheCode(): Promise<boolean> {
      const { members } = await ben.store.status();
      return members.some(({ key, identity }: Member) => key === code && identity !== undefined);
    }
    const { folders } = await ben.store.folders();
    const shared = folders.find(({ shareKey }) => shareKey === code);
    await ben.store.setActive(shared?.id ?? "");
    await expect.poll(namesTheCode, WAIT).toBe(true);
    await ben.store.setActive(albumId);
    expect(await refusedWith()).toBe(isRemoved ? PhotoError.PHONE_CODE_UNKNOWN : undefined);
    expect(await offersAtFresh()).toBe(isRemoved ? 0 : 1);
    if (!isRemoved) return;
    const [refused] = await ben.store.offerAlbum(albumId, identityOf(fresh), "member");
    expect(refused).toBeNull();
    await expect.poll(offersAtFresh, WAIT).toBe(1);
  },
  60_000,
);
