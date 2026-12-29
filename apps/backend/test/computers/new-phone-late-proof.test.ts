/** Ben's new phone gets its place in Ada's album, however long her phone needs to know that it is that phone. On fake devices. */
import { afterEach, expect, it } from "vite-plus/test";
import type { DriveStore } from "../../src/ports/drive-store.ts";
import { type FakeStoreDeps, fakeStoreDeps } from "../fakes/fake-store-deps.ts";
import { createFakeHub, setFakeNodeConnected } from "../fakes/fake-world.ts";
import {
  addComputer,
  addPhoto,
  albumOf,
  bring,
  closeDevices,
  type Device,
  identityOf,
  letIn,
  phonesHeardOf,
  photosOn,
  savedAlbum,
  savedText,
  start,
  startNextDay,
  stop,
  WAIT,
} from "../fakes/lost-phone.ts";
import { sleep } from "../fakes/unproven-phone.ts";

afterEach(closeDevices);

/** Longer than one round of looks at the proof. */
const ROUND_MS = 10_000;

function personSaved(device: Device): string | undefined {
  const { folders }: { folders: { asPerson?: string }[] } = JSON.parse(savedText(device));
  return folders[0]?.asPerson;
}

it("gives a new phone its place when the proof of whose phone it is comes late", async () => {
  const hub = createFakeHub({ keepsOlderVersions: true });
  const ada = await start(fakeStoreDeps({ hub, deviceName: "Ada" }));
  const mac = await start(fakeStoreDeps({ hub, deviceName: "Mac", isComputer: true }));
  const [failed] = await ada.store.createFolder("Shared");
  if (failed) throw failed;
  const ben = await letIn(ada, { hub, name: "Ben" });
  const person = identityOf(ben);
  await addPhoto(ben, "ben.jpg");
  await addComputer(ben, { computer: mac });
  function photosOnMac(): Promise<string[]> {
    // The fakes do not look again at who gets what when a connection opens anew.
    setFakeNodeConnected({ hub, node: mac.deps.node, connected: true });
    return photosOn(mac);
  }
  await expect.poll(photosOnMac, WAIT).toEqual(["ben.jpg"]);
  await stop(ben);
  const fresh = await start(fakeStoreDeps({ hub, deviceName: "Fresh" }));
  await bring(fresh, { computer: mac });
  await expect.poll(() => savedAlbum(fresh)?.shareKey, WAIT).toBe(albumOf(ada).shareKey);
  await expect.poll(() => phonesHeardOf(ada).length, WAIT).toBe(1);

  const phone = identityOf(fresh);
  let isProofHere = false;
  function holdProof({ drives }: FakeStoreDeps): void {
    const open = drives.open.bind(drives);
    drives.open = async (...args: Parameters<DriveStore["open"]>) => {
      const opened = await open(...args);
      const [, drive] = opened;
      if (!drive || drive.key !== phone) return opened;
      const readSmall = drive.readSmall.bind(drive);
      drive.readSmall = async (...asked: Parameters<typeof readSmall>) =>
        isProofHere ? readSmall(...asked) : undefined;
      return opened;
    };
  }
  await startNextDay(mac);
  const freshNow = await startNextDay(fresh);
  await startNextDay(ada, { limit: holdProof });
  await sleep(ROUND_MS);
  expect(personSaved(freshNow)).toBeUndefined();
  isProofHere = true;
  await expect.poll(() => personSaved(freshNow), { timeout: 45_000, interval: 100 }).toBe(person);
}, 120_000);
