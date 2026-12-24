/**
 * After a Remove the invite links from before it are marked, so the app sends a new
 * one: the removed person's ask through an old link is never shown to the Admin.
 */
import { expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  joinAsMember,
  restarted,
} from "./fakes/fake-store-deps.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";

const HOUR = 3_600_000;

type Hub = ReturnType<typeof createFakeHub>;
type Store = ReturnType<typeof createPhotoStore>;

interface ListedLink {
  endsAt: number;
  beforeRemove?: boolean;
}

interface PhoneOptions {
  deviceName: string;
}

function phone(hub: Hub, options: PhoneOptions) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const deps = fakeStoreDeps({
    hub,
    node,
    deviceName: options.deviceName,
    server: new FakeLoopbackServer(),
  });
  return { deps, store: createPhotoStore(deps) };
}

/** The end of the link the app picks to send, if it has one to reuse. */
async function sendableEnd(admin: Store): Promise<number | undefined> {
  const { folders } = await admin.folders();
  const links: ListedLink[] = folders[0]?.invite?.links ?? [];
  return links.find((link) => link.beforeRemove !== true)?.endsAt;
}

function later(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

it("no old link is reused after a Remove, a role change and a restart, and a new one brings them back", async () => {
  const hub = createFakeHub();
  const ada = phone(hub, { deviceName: "Ada" });
  const ben = phone(hub, { deviceName: "Ben" });
  const dora = phone(hub, { deviceName: "Dora" });
  await Promise.all([ada, ben, dora].map((each) => each.store.ready()));
  const [, created] = await ada.store.createFolder("Trip");
  const { id = "", shareKey = "", invite } = created?.folder ?? {};
  const benKey = await joinAsMember(ada.store, id, ben.store, shareKey);
  const doraKey = await joinAsMember(ada.store, id, dora.store, shareKey);
  const oldEnd = Date.now() + 2 * HOUR;
  await ada.store.saveInviteLink(id, oldEnd);
  expect(await sendableEnd(ada.store)).toBe(oldEnd);
  await later();

  expect((await ada.store.removeMember(id, doraKey))[0]).toBeNull();
  expect(await sendableEnd(ada.store)).toBeUndefined();
  const notice = async () => (await dora.store.folders()).folders[0]?.notice?.kind;
  await expect.poll(notice, { timeout: 5000 }).toBe("removed");
  expect((await ada.store.makeViewer(id, benKey))[0]).toBeNull();
  await ada.store.close();
  const again = createPhotoStore(restarted(ada.deps));
  await again.ready();
  expect(await sendableEnd(again)).toBeUndefined();

  await later();
  const newEnd = Date.now() + HOUR;
  await again.saveInviteLink(id, newEnd);
  expect(await sendableEnd(again)).toBe(newEnd);
  await dora.store.ask({ code: invite?.code ?? "", owner: invite?.owner ?? "", linkEnd: newEnd });
  const askers = async () =>
    (await again.requests()).requests.map((request) => request.requesterName);
  await expect.poll(askers, { timeout: 5000 }).toEqual(["Dora"]);
  await Promise.all([again, ben.store, dora.store].map((store) => store.close()));
}, 30_000);
