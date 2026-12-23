/** Asks that reach the Admin after a Remove. */
import { expect, it } from "vite-plus/test";
import { createPhotoStore, type PhotoStore } from "../src/photo-store.ts";
import { FakeLoopbackServer, fakeStoreDeps, joinAsMember } from "./fakes/fake-store-deps.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";

const DAY_MS = 86_400_000;

function phone(hub: ReturnType<typeof createFakeHub>, deviceName: string): PhotoStore {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  return createPhotoStore(
    fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() }),
  );
}

async function until(done: () => Promise<boolean>): Promise<void> {
  await expect.poll(done, { timeout: 5_000, interval: 20 }).toBe(true);
}

it("somebody removed, let back in and gone by themselves can ask again", async () => {
  const hub = createFakeHub();
  const ada = phone(hub, "Ada");
  const dora = phone(hub, "Dora");
  await Promise.all([ada.ready(), dora.ready()]);
  const [failed, created] = await ada.createFolder("Trip");
  if (failed) throw new Error(failed.message);
  const { id, shareKey, invite } = created.folder;
  const doraKey = await joinAsMember(ada, id, dora, shareKey);
  const noticeOfDora = async () => (await dora.folders()).folders[0]?.notice?.kind;
  const asksAtAda = async () => (await ada.requests()).requests.length;

  expect((await ada.removeMember(id, doraKey))[0]).toBeNull();
  await until(async () => (await noticeOfDora()) === "removed");
  const linkEnd = Date.now() + DAY_MS;
  expect((await ada.saveInviteLink(id, linkEnd))[0]).toBeNull();
  const ask = { code: invite?.code ?? "", owner: ada.identity() ?? "", linkEnd };
  await dora.ask(ask);
  await until(async () => (await asksAtAda()) === 1);
  expect((await ada.respond(id, doraKey, true, "member"))[0]).toBeNull();
  await until(async () => (await noticeOfDora()) === undefined);

  const albumOfDora = (await dora.folders()).folders[0]?.id ?? "";
  expect((await dora.leaveAlbum(albumOfDora))[0]).toBeNull();
  await until(async () => (await ada.status()).members.length === 1);
  await dora.ask(ask);

  await until(async () => (await asksAtAda()) === 1);
  await Promise.all([ada.close(), dora.close()]);
}, 30_000);
