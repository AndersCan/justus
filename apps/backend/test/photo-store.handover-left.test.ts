/**
 * Ben leaves the album while his phone still takes it over to become its Admin: his phone does
 * not answer "ready", so Ada's phone never hands the album to a phone that no longer has it.
 */
import { describe, expect, it } from "vite-plus/test";
import { join } from "node:path";
import { createPhotoStore } from "../src/photo-store.ts";
import type { P2pEvent } from "../src/p2p-log.ts";
import type { Drive } from "../src/ports/drive-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { FakeLoopbackServer, fakeStoreDeps, joinAsMember } from "./fakes/fake-store-deps.ts";

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function until(check: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 12_000;
  while (!(await check()) && Date.now() < deadline) await sleep(25);
  expect(await check()).toBe(true);
}

type HeldStep = "photo fetch" | "list write";

/** Holds the first `step` of a phone's drives, once armed, until `open` is called. */
function stepGate(step: HeldStep) {
  let armed = false;
  let reached = false;
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  const wrapped = new WeakSet<Drive>();
  async function hold(): Promise<void> {
    if (!armed || reached) return;
    reached = true;
    await opened;
  }
  return {
    arm: () => (armed = true),
    reached: () => reached,
    open: () => open(),
    wrap(drive: Drive): void {
      if (wrapped.has(drive)) return;
      wrapped.add(drive);
      const download = drive.download.bind(drive);
      const put = drive.put.bind(drive);
      drive.download = async (...args) => {
        if (step === "photo fetch" && args[0].startsWith("/photos/")) await hold();
        return download(...args);
      };
      drive.put = async (...args) => {
        if (step === "list write" && args[0] === "/members.json") await hold();
        return put(...args);
      };
    },
  };
}

describe("a phone that leaves while it takes over the album it was handed", () => {
  // The photos are fetched before the album's change lock is taken, the lists are written while it is held.
  it.each<HeldStep>(["photo fetch", "list write"])(
    "does not become the Admin (during the %s)",
    async (step) => {
      const hub = createFakeHub();
      const adaEvents: P2pEvent[] = [];
      const benEvents: P2pEvent[] = [];
      function phone(deviceName: string, events: P2pEvent[]) {
        const log = (event: P2pEvent) => void events.push(event);
        const node = addFakeNode(hub);
        setFakeNodeConnected({ hub, node, connected: true });
        return fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer(), log });
      }
      const adaDeps = phone("Ada", adaEvents);
      const benDeps = phone("Ben", benEvents);
      const gate = stepGate(step);
      const openDrive = benDeps.drives.open.bind(benDeps.drives);
      benDeps.drives.open = async (...args: Parameters<typeof openDrive>) => {
        const opened = await openDrive(...args);
        if (opened[1]) gate.wrap(opened[1]);
        return opened;
      };
      const openOwnDrive = benDeps.drives.openOwn.bind(benDeps.drives);
      benDeps.drives.openOwn = async (...args: Parameters<typeof openOwnDrive>) => {
        const own = await openOwnDrive(...args);
        gate.wrap(own);
        return own;
      };
      const ada = createPhotoStore(adaDeps);
      const ben = createPhotoStore(benDeps);
      await ada.ready();
      await ben.ready();
      const created = await ada.createFolder("Trip");
      const { id: folderId, shareKey } = created[1]!.folder;
      const benKey = await joinAsMember(ada, folderId, ben, shareKey);
      await until(async () => {
        const { members } = await ada.status();
        return (
          members.length === 2 &&
          members.every((member: { identity?: string }) => member.identity !== undefined)
        );
      });
      const display = join(adaDeps.cacheDir, "one-display.jpg");
      const thumb = join(adaDeps.cacheDir, "one-thumb.jpg");
      adaDeps.fs.writeFileSync(display, new Uint8Array([1, 2, 3]));
      adaDeps.fs.writeFileSync(thumb, new Uint8Array([4, 5]));
      expect((await ada.add(display, "one.jpg", folderId, { thumb }))[0]).toBeNull();

      gate.arm();
      expect((await ada.handOver(folderId, benKey))[0]).toBeNull();
      await until(() => gate.reached());
      const benFolders = (await ben.folders()).folders;
      const leaving = ben.leaveAlbum(benFolders[0]!.id);
      await until(async () => {
        const { folders } = await ben.folders();
        return folders.every((folder) => folder.lifecycle === "leaving");
      });
      gate.open();
      expect((await leaving)[0]).toBeNull();
      const answers = ["handover.refused", "handover.ready"];
      await until(() => benEvents.some((event) => answers.includes(event.event)));
      await sleep(1_500);

      expect(benEvents.some((event) => event.event === "handover.ready")).toBe(false);
      expect(adaEvents.some((event) => event.event === "handover.written")).toBe(false);
      // The album is still Ada's to keep.
      expect((await ada.stayAdmin(folderId))[0]).toBeNull();
      await ada.close();
      await ben.close();
    },
    30_000,
  );
});
