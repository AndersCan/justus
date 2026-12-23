/** A move to a new key whose last step fails: the album stays whole for everyone, and the next start moves it. One that cannot delete its note is done: the state was saved before. */
import { describe, expect, it } from "vite-plus/test";
import { join } from "node:path";
import type { P2pEvent } from "../src/p2p-log.ts";
import { createPhotoStore } from "../src/photo-store.ts";
import type { Drive } from "../src/ports/drive-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  joinAsMember,
  restarted,
} from "./fakes/fake-store-deps.ts";
import { startMove } from "./fakes/move-album.ts";

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function until(what: string, check: () => Promise<boolean>) {
  const deadline = Date.now() + 8_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`never: ${what}`);
    await sleep(25);
  }
}

describe("a move that fails at the switch", () => {
  it.each([
    { step: "keyring", what: "the old key cannot be replaced", isMoved: false },
    {
      step: "unfinished-file",
      what: "the note of the unfinished move cannot be deleted",
      isMoved: true,
    },
  ] as const)(
    "keeps every photo and still sends new ones when $what",
    async ({ step, isMoved }) => {
      const hub = createFakeHub();
      let armed = false;
      let failures = 0;
      function phone(deviceName: string) {
        const node = addFakeNode(hub);
        setFakeNodeConnected({ hub, node, connected: true });
        return fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
      }
      const adaDeps = phone("Ada");
      const wrap = (drive: Drive) => {
        const put = drive.put.bind(drive);
        const del = drive.del.bind(drive);
        const failing = (path: string) => armed && step === "keyring" && path.startsWith("/keys/");
        drive.put = async (...args) => {
          if (failing(args[0])) throw (failures++, new Error("disk full"));
          return put(...args);
        };
        drive.del = async (...args) => {
          if (failing(args[0])) throw (failures++, new Error("disk full"));
          return del(...args);
        };
        return drive;
      };
      const events: P2pEvent[] = [];
      function failsAtTheSwitch(deps: typeof adaDeps): void {
        deps.log = (event: P2pEvent) => events.push(event);
        const openOwn = deps.drives.openOwn.bind(deps.drives);
        deps.drives.openOwn = async (...args: Parameters<typeof openOwn>) =>
          wrap(await openOwn(...args));
        const unlink = deps.fs.unlinkSync.bind(deps.fs);
        deps.fs.unlinkSync = (file: string) => {
          if (armed && step === "unfinished-file" && String(file).includes("unfinished")) {
            armed = false;
            failures++;
            throw new Error("io error");
          }
          return unlink(file);
        };
      }
      const cyDeps = phone("Cy");
      const ada = { deps: adaDeps, store: createPhotoStore(adaDeps) };
      const ben = createPhotoStore(phone("Ben"));
      let cy = createPhotoStore(cyDeps);
      for (const p of [ada.store, ben, cy]) await p.ready();
      const created = await ada.store.createFolder("Trip");
      const { id: folderId, shareKey } = created[1]!.folder;
      await joinAsMember(ada.store, folderId, ben, shareKey);
      await joinAsMember(ada.store, folderId, cy, shareKey);
      await until("identities", async () =>
        (await ada.store.status()).members.every((m: { identity?: string }) => m.identity !== undefined),
      );
      let n = 0;
      const add = async (name: string) => {
        const file = join(adaDeps.cacheDir, name);
        adaDeps.fs.writeFileSync(file, new Uint8Array([1, 2, 3, n++]));
        expect((await ada.store.add(file, name, folderId))[0]).toBeNull();
      };
      const names = async (p: typeof ada.store) =>
        (await p.list({ all: true })).map((photo) => photo.name).sort((a, b) => a.localeCompare(b));
      await add("a.jpg");
      await until("Cy lists a", async () => (await names(cy)).join() === "a.jpg");

      armed = true;
      const ended = (name: string) => events.some(({ event }) => event === name);
      const before = await startMove(ada, { folderId, prepare: failsAtTheSwitch });
      await until("the end of the move", async () =>
        ended(isMoved ? "albumKey.moved" : "albumKey.moveFailed"),
      );
      armed = false;
      expect(failures).toBeGreaterThan(0);
      const keyOf = async (p: typeof ada.store) => (await p.folders()).folders[0]?.shareKey;
      expect((await keyOf(ada.store)) !== before).toBe(isMoved);
      await add("b.jpg");
      expect(await names(ada.store)).toEqual(["a.jpg", "b.jpg"]);
      await until(
        "Cy lists b after the failure",
        async () => (await names(cy)).join() === "a.jpg,b.jpg",
      );
      await cy.close();
      cy = createPhotoStore(restarted(cyDeps));
      await cy.ready();
      await until(
        "Cy lists b after a restart",
        async () => (await names(cy)).join() === "a.jpg,b.jpg",
      );

      // The next start makes the move that failed, and makes a finished one no second time.
      await ada.store.close();
      ada.deps = restarted(ada.deps);
      ada.store = createPhotoStore(ada.deps);
      await ada.store.ready();
      await until("the move", async () => (await keyOf(ada.store)) !== before);
      const next = await keyOf(ada.store);
      await add("c.jpg");
      expect(await names(ada.store)).toEqual(["a.jpg", "b.jpg", "c.jpg"]);
      await until("Cy follows", async () => (await names(cy)).join() === "a.jpg,b.jpg,c.jpg");
      await until("Cy is on the new key", async () => (await keyOf(cy)) === next);
      const { members } = await ada.store.status();
      expect(members.map((member: { name: string }) => member.name).sort()).toEqual([
        "Ada",
        "Ben",
        "Cy",
      ]);
      for (const p of [ada.store, ben, cy]) await p.close();
    },
    60_000,
  );
});
