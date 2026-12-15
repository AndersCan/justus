/**
 * A member's phone restarts while the Admin drive's `/members.json` read never
 * settles (the bytes may sit only on the Admin's offline phone). Start-up must
 * not wait on it: `ready()` resolves and the album keeps the saved role.
 */
import { describe, expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { fakeStoreDeps, joinThroughAsk, restarted } from "./fakes/fake-store-deps.ts";

interface PhoneOptions {
  deviceName: string;
}

function phone(hub: ReturnType<typeof createFakeHub>, options: PhoneOptions) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const deps = fakeStoreDeps({ hub, node, deviceName: options.deviceName });
  return { deps, store: createPhotoStore(deps) };
}

describe("start-up with an Admin drive whose member list never reads", () => {
  it("keeps the member role and finishes starting", async () => {
    const hub = createFakeHub();
    const ada = phone(hub, { deviceName: "Ada" });
    const ben = phone(hub, { deviceName: "Ben" });
    await ada.store.ready();
    await ben.store.ready();
    const [, made] = await ada.store.createFolder("Trip");
    if (!made) throw new Error("createFolder failed");
    const folderId = made.folder.id;
    const shareKey = made.folder.shareKey;
    await joinThroughAsk(ada.store, folderId, ben.store, shareKey);
    const benFolderId = (await ben.store.folders()).folders[0]!.id;
    await ben.store.close();

    const deps = restarted(ben.deps);
    const open = deps.drives.open.bind(deps.drives);
    deps.drives.open = async (...args: Parameters<typeof open>) => {
      const [err, drive] = await open(...args);
      if (args[0] === shareKey && drive) {
        const readSmall = drive.readSmall.bind(drive);
        drive.readSmall = (...read: Parameters<typeof readSmall>): ReturnType<typeof readSmall> =>
          read[0] === "/members.json"
            ? (new Promise(() => {}) as ReturnType<typeof readSmall>)
            : readSmall(...read);
      }
      return [err, drive];
    };
    const reopened = createPhotoStore(deps);

    const started = Date.now();
    await reopened.ready();
    expect(Date.now() - started).toBeLessThan(20_000);
    const folders = (await reopened.folders()).folders;
    expect(folders.find((f) => f.id === benFolderId)?.role).toBe("member");
    await reopened.close();
    await ada.store.close();
  }, 30_000);
});
