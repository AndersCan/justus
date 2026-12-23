/** A Remove whose last step fails: the album stays whole for everyone, and a second Remove works. One that cannot delete its note is done: the state was saved before. */
import { describe, expect, it } from "vite-plus/test";
import { join } from "node:path";
import { createPhotoStore } from "../src/photo-store.ts";
import type { Drive } from "../src/ports/drive-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  joinAsMember,
  restarted,
} from "./fakes/fake-store-deps.ts";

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

describe("a Remove that fails at the switch", () => {
  it.each([
    { step: "keyring", what: "the old key cannot be replaced", isRemoved: false },
    {
      step: "unfinished-file",
      what: "the note of the unfinished move cannot be deleted",
      isRemoved: true,
    },
  ] as const)(
    "keeps every photo and still sends new ones when $what",
    async ({ step, isRemoved }) => {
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
      const openOwn = adaDeps.drives.openOwn.bind(adaDeps.drives);
      adaDeps.drives.openOwn = async (...args: Parameters<typeof openOwn>) =>
        wrap(await openOwn(...args));
      const unlink = adaDeps.fs.unlinkSync.bind(adaDeps.fs);
      adaDeps.fs.unlinkSync = (file: string) => {
        if (armed && step === "unfinished-file" && String(file).includes("unfinished")) {
          armed = false;
          failures++;
          throw new Error("io error");
        }
        return unlink(file);
      };
      const cyDeps = phone("Cy");
      const ada = createPhotoStore(adaDeps);
      const ben = createPhotoStore(phone("Ben"));
      let cy = createPhotoStore(cyDeps);
      for (const p of [ada, ben, cy]) await p.ready();
      const created = await ada.createFolder("Trip");
      const { id: folderId, shareKey } = created[1]!.folder;
      const benKey = await joinAsMember(ada, folderId, ben, shareKey);
      await joinAsMember(ada, folderId, cy, shareKey);
      await until("identities", async () =>
        (await ada.status()).members.every((m: { identity?: string }) => m.identity !== undefined),
      );
      let n = 0;
      const add = async (name: string) => {
        const file = join(adaDeps.cacheDir, name);
        adaDeps.fs.writeFileSync(file, new Uint8Array([1, 2, 3, n++]));
        expect((await ada.add(file, name, folderId))[0]).toBeNull();
      };
      const names = async (p: typeof ada) =>
        (await p.list({ all: true })).map((photo) => photo.name).sort((a, b) => a.localeCompare(b));
      await add("a.jpg");
      await until("Cy lists a", async () => (await names(cy)).join() === "a.jpg");

      armed = true;
      const [failed] = await ada.removeMember(folderId, benKey);
      armed = false;
      expect(failures).toBeGreaterThan(0);
      expect(failed === null).toBe(isRemoved);
      await add("b.jpg");
      expect(await names(ada)).toEqual(["a.jpg", "b.jpg"]);
      await until(
        "Cy lists b after the failed Remove",
        async () => (await names(cy)).join() === "a.jpg,b.jpg",
      );
      await cy.close();
      cy = createPhotoStore(restarted(cyDeps));
      await cy.ready();
      await until(
        "Cy lists b after a restart",
        async () => (await names(cy)).join() === "a.jpg,b.jpg",
      );

      // The add of b finished the owed Remove by itself.
      const { members } = await ada.status();
      expect(members.map((member: { name: string }) => member.name)).not.toContain("Ben");
      await add("c.jpg");
      expect(await names(ada)).toEqual(["a.jpg", "b.jpg", "c.jpg"]);
      await until("Cy follows", async () => (await names(cy)).join() === "a.jpg,b.jpg,c.jpg");
      for (const p of [ada, ben, cy]) await p.close();
    },
    60_000,
  );
});
