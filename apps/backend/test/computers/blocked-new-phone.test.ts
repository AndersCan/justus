/** Ben blocked Ada, and then she got a new phone, which Ben's phone knows is hers. */
import { afterEach, expect, it } from "vite-plus/test";
import type { PeerNetwork } from "../../src/ports/peer-network.ts";
import { fakeStoreDeps, restarted } from "../fakes/fake-store-deps.ts";
import {
  bring,
  closeDevices,
  type Device,
  identityOf,
  lostPhone,
  phonesHeardOf,
  photosOn,
  settle,
  start,
  startNextDay,
  stop,
  WAIT,
} from "../fakes/lost-phone.ts";

afterEach(closeDevices);

/** The friends the device has, by identity. */
function friendsOf({ deps }: Device): Map<string, string> {
  const friends = new Map<string, string>();
  deps.isFriend = (identity) => friends.has(identity);
  deps.addFriend = (friend) => {
    friends.set(friend.identity, friend.name);
    return Promise.resolve(true);
  };
  return friends;
}

interface AskedOptions {
  asking: Device[];
}

/** Whose asks show, for whichever album, once all of them asked for a new one. The last one's does. */
async function askedBy(admin: Device, options: AskedOptions): Promise<(string | undefined)[]> {
  const { asking } = options;
  const { store } = admin;
  const [, made] = await store.createFolder("Asked for");
  const { code = "", owner } = made?.folder.invite ?? {};
  await Promise.all(asking.map((each) => each.store.ask({ code, owner })));
  async function asks(): Promise<(string | undefined)[]> {
    const { requests } = await store.requests();
    return [...new Set(requests.map(({ requesterIdentity }) => requesterIdentity))].toSorted();
  }
  await expect.poll(asks, WAIT).toContain(asking.map(identityOf).at(-1));
  await settle();
  return asks();
}

async function albumsOffered({ store }: Device): Promise<string[]> {
  const { offers } = await store.folders();
  return offers.map(({ albumName }) => albumName);
}

it("the new phone becomes no friend, and its invites and asks do not show", async () => {
  const { hub, ada, fresh, ben } = await lostPhone();
  const cy = await start(fakeStoreDeps({ hub, deviceName: "Cy" }));
  const bens = friendsOf(ben);
  friendsOf(fresh);
  friendsOf(cy);
  ben.deps.isBlocked = (identity) => identity === identityOf(ada);

  const link = (await ben.store.friendLinks()).link();
  if (!link) throw new Error("Ben's phone has no friend link");
  const { secret, owner, name } = link;
  for (const phone of [fresh, cy]) {
    (await phone.store.friendLinks()).accept({ secret, owner, name });
  }
  const links = await fresh.store.friendLinks();
  await expect.poll(() => links.accepted()[0]?.state, WAIT).toBe("linkOff");
  await expect.poll(() => [...bens.keys()], WAIT).toEqual([identityOf(cy)]);

  const [, made] = await fresh.store.createFolder("From Ada");
  await fresh.store.offerAlbum(made?.folder.id ?? "", identityOf(ben), "reader");
  expect(await albumsOffered(ben)).toEqual([]);

  const [, own] = await ben.store.createFolder("Ben's own");
  if (!own) throw new Error("no album was made");
  const code = own.folder.invite?.code ?? "";
  for (const phone of [fresh, cy]) await phone.store.ask({ code, owner: identityOf(ben) });
  async function askedBy(): Promise<(string | undefined)[]> {
    const { requests } = await ben.store.requests();
    return requests.map(({ requesterIdentity }) => requesterIdentity);
  }
  await expect.poll(askedBy, WAIT).toContain(identityOf(cy));
  await settle();
  expect(await askedBy()).toEqual([identityOf(cy)]);
}, 120_000);

it("whoever has the friend link has it by each phone whose block ends it", async () => {
  const { ada, fresh, ben } = await lostPhone();
  const bens = friendsOf(ben);
  friendsOf(fresh);
  const blocked = new Set<string>();
  ben.deps.isBlocked = (identity) => blocked.has(identity);
  const links = await ben.store.friendLinks();
  const link = links.link();
  if (!link) throw new Error("Ben's phone has no friend link");
  const { secret, owner, name } = link;
  (await fresh.store.friendLinks()).accept({ secret, owner, name });
  await expect.poll(() => [...bens.keys()], WAIT).toEqual([identityOf(fresh)]);

  expect(new Set(links.heldBy())).toEqual(new Set([identityOf(ada), identityOf(fresh)]));
  blocked.add(identityOf(ada));
  ben.store.blocksChanged();
  expect(links.link()?.secret).not.toBe(secret);
  expect(links.heldBy()).toEqual([]);
}, 120_000);

it("a block of one of her phones covers the others and her computer, until it is taken back", async () => {
  const scene = await lostPhone();
  const { hub, ada, fresh } = scene;
  const cy = await start(fakeStoreDeps({ hub, deviceName: "Cy" }));
  await stop(fresh);
  let next = await start(fakeStoreDeps({ hub, deviceName: "Next" }));
  await bring(next, { computer: scene.mac });
  await expect.poll(() => phonesHeardOf(scene.ben).length, WAIT).toBe(2);
  next = await startNextDay(next);
  const mac = await startNextDay(scene.mac);
  const ben = await startNextDay(scene.ben);
  const all = ["ada.jpg", "ben.jpg"];
  await expect.poll(() => photosOn(ben), WAIT).toEqual(all);

  const blocked = new Set<string>();
  ben.deps.isBlocked = (identity) => blocked.has(identity);
  for (const phone of [ada, fresh, next]) {
    blocked.add(identityOf(phone));
    ben.store.blocksChanged();
    expect(await photosOn(ben)).toEqual(["ben.jpg"]);
    blocked.clear();
    ben.store.blocksChanged();
    expect(await photosOn(ben)).toEqual(all);
  }
  const herPhones = [ada, fresh, next].map(identityOf).toSorted();
  for (const phone of herPhones) {
    const others = herPhones.filter((each) => each !== phone);
    expect(ben.store.otherPhonesOf(phone).toSorted()).toEqual(others);
  }
  for (const other of [mac, cy]) expect(ben.store.otherPhonesOf(identityOf(other))).toEqual([]);
  blocked.add(identityOf(cy));
  expect(await photosOn(ben)).toEqual(all);
  blocked.clear();

  blocked.add(identityOf(fresh));
  const asking = [mac, next, cy];
  expect(await askedBy(ben, { asking })).toEqual([identityOf(cy)]);
  blocked.clear();
  expect(await askedBy(ben, { asking })).toEqual(asking.map(identityOf).toSorted());
}, 180_000);

it.each([
  { told: "her computer hears of her phones", isBlocked: false },
  { told: "her blocked new phone and her computer hear nothing of her phones", isBlocked: true },
])(
  "$told",
  async ({ isBlocked }) => {
    const { fresh, ben } = await lostPhone();
    await stop(ben);
    const deps = restarted(ben.deps);
    deps.isBlocked = (identity) => isBlocked && identity === identityOf(fresh);
    const { network } = deps;
    const kinds = new Set<string>();
    const sendAnswer = network.sendAnswer.bind(network);
    const noted: PeerNetwork["sendAnswer"] = (conn, message) => {
      kinds.add(message.kind);
      return sendAnswer(conn, message);
    };
    network.sendAnswer = noted;
    await start(deps);
    await settle();
    expect(kinds.has("newPhone")).toBe(!isBlocked);
    expect(kinds.has("devices")).toBe(!isBlocked);
  },
  120_000,
);
