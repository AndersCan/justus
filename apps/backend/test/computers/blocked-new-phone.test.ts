/** Ben blocked Ada, and then she got a new phone, which Ben's phone knows is hers. */
import { afterEach, expect, it } from "vite-plus/test";
import {
  closeDevices,
  type Device,
  identityOf,
  letIn,
  lostPhone,
  settle,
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

async function albumsOffered({ store }: Device): Promise<string[]> {
  const { offers } = await store.folders();
  return offers.map(({ albumName }) => albumName);
}

it("the new phone becomes no friend, and its invites and asks do not show", async () => {
  const { hub, ada, fresh, ben } = await lostPhone();
  const cy = await letIn(fresh, { hub, name: "Cy" });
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
