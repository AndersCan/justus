/** A block ends what somebody asked for and what they were given but did not take up. After an unblock they ask again, and the Admin is asked. */
import { expect, it } from "vite-plus/test";
import { moveAlbum } from "./fakes/move-album.ts";
import {
  acceptAsk,
  askThroughNewLink,
  block,
  changeSaved,
  doraInAdasAlbum,
  eveAccepted,
  expectInAlbum,
  phone,
  type Phone,
  savedAlbum,
  turnOff,
  turnOn,
  unblock,
} from "./fakes/limited-phone.ts";
import { createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";

const PATIENT = { timeout: 20_000 };

interface LinkOptions {
  code: string;
  owner: string;
}

interface ConnectedOptions {
  connected: boolean;
}

function setConnected({ hub, node }: Phone, options: ConnectedOptions): void {
  setFakeNodeConnected({ hub, node, ...options });
}

async function askersOf(admin: Phone): Promise<(string | undefined)[]> {
  return (await admin.store.requests()).requests.map(({ requesterName }) => requesterName);
}

async function askStates(asker: Phone): Promise<string[]> {
  return (await asker.store.folders()).asks.map(({ status }) => status);
}

async function albumsOn(who: Phone): Promise<number> {
  return (await who.store.folders()).folders.length;
}

/** Eve asked for each of Ada's albums through its link, and Ada sees that. */
async function eveAsks(albumNames: readonly string[]) {
  const hub = createFakeHub();
  const [ada, eve] = [phone(hub, "Ada"), phone(hub, "Eve")];
  await Promise.all([ada.store.ready(), eve.store.ready()]);
  const owner = ada.store.identity() ?? "";
  const eveId = eve.store.identity() ?? "";
  const links: LinkOptions[] = [];
  const ids: string[] = [];
  for (const name of albumNames) {
    const [failed, created] = await ada.store.createFolder(name);
    if (failed) throw new Error(failed.message);
    const { id, invite } = created.folder;
    ids.push(id);
    links.push({ code: invite?.code ?? "", owner });
  }
  await Promise.all(links.map((link) => eve.store.ask(link)));
  await expect.poll(() => askersOf(ada), PATIENT).toEqual(albumNames.map(() => "Eve"));
  return { hub, ada, eve, eveId, links, ids };
}

it.each([{ isRestarted: false }, { isRestarted: true }])(
  "an open ask ends in every album with a block, and only a new one is listed, restarted: $isRestarted",
  async ({ isRestarted }) => {
    const { ada, eve, eveId, links } = await eveAsks(["Trip", "Party"]);
    setConnected(eve, { connected: false });
    let admin = ada;
    if (isRestarted) {
      // Eve is not met again before the unblock.
      await turnOff(ada);
      admin = await turnOn(ada, { devices: true });
    }
    // Nothing looks at the requests while she is blocked.
    block(admin, { identity: eveId });
    await unblock(admin, { identity: eveId });
    setConnected(eve, { connected: true });
    await expect.poll(() => askStates(eve), PATIENT).toEqual(["declined", "declined"]);
    expect(await askersOf(admin)).toEqual([]);

    const [link = { code: "", owner: "" }] = links;
    expect((await eve.store.ask(link))[0]).toBeNull();
    await expect.poll(() => askersOf(admin), PATIENT).toEqual(["Eve"]);
    await Promise.all([admin.store.close(), eve.store.close()]);
  },
  90_000,
);

it("a yes ends with a block when the ask was taken back, and the same link asks the Admin again", async () => {
  const { hub, ada, eve, eveId, links, ids } = await eveAsks(["Trip"]);
  const [id = ""] = ids;
  const [link = { code: "", owner: "" }] = links;
  const kim = phone(hub, "Kim");
  await kim.store.ready();
  await kim.store.ask(link);
  await expect.poll(async () => (await askersOf(ada)).toSorted(), PATIENT).toEqual(["Eve", "Kim"]);

  setConnected(eve, { connected: false });
  const { requests } = await ada.store.requests();
  const { requesterKey = "" } = requests.find(({ requesterName }) => requesterName === "Eve") ?? {};
  const shown = { askedBy: eveId };
  expect((await ada.store.respond(id, requesterKey, true, "reader", shown))[0]).toBeNull();
  expect((await eve.store.cancelAsk(link.code))[0]).toBeNull();
  setConnected(eve, { connected: true });
  // Ada's phone has seen that the ask is gone.
  await new Promise((resolve) => setTimeout(resolve, 3_000));
  expect(await albumsOn(eve)).toBe(0);

  block(ada, { identity: eveId });
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  await unblock(ada, { identity: eveId });
  expect((await eve.store.ask(link))[0]).toBeNull();
  await expect.poll(async () => (await askersOf(ada)).toSorted(), PATIENT).toEqual(["Eve", "Kim"]);
  expect(await albumsOn(eve)).toBe(0);

  const again = (await ada.store.requests()).requests.find((each) => each.requesterName === "Eve");
  const [failed] = await ada.store.respond(id, again?.requesterKey ?? "", true, "reader", shown);
  expect(failed).toBeNull();
  await expectInAlbum(eve);
  await Promise.all([ada, eve, kim].map(({ store }) => store.close()));
}, 90_000);

it("an invite ends with a block: a Join tapped before it lets nobody in after the unblock", async () => {
  const hub = createFakeHub();
  const [ada, eve] = [phone(hub, "Ada"), phone(hub, "Eve")];
  eve.deps.isFriend = () => true;
  await Promise.all([ada.store.ready(), eve.store.ready()]);
  const eveId = eve.store.identity() ?? "";
  const [failed, created] = await ada.store.createFolder("Trip");
  if (failed) throw new Error(failed.message);
  expect((await ada.store.offerAlbum(created.folder.id, eveId))[0]).toBeNull();
  await expect.poll(async () => (await eve.store.folders()).offers.length, PATIENT).toBe(1);
  setConnected(eve, { connected: false });
  const [card] = (await eve.store.folders()).offers;
  expect((await eve.store.joinOffer(card?.code ?? "", card?.owner ?? ""))[0]).toBeNull();

  block(ada, { identity: eveId });
  await unblock(ada, { identity: eveId });
  setConnected(eve, { connected: true });
  await expect.poll(() => askersOf(ada), PATIENT).toEqual(["Eve"]);
  await new Promise((resolve) => setTimeout(resolve, 3_000));
  expect(await albumsOn(eve)).toBe(0);
  await Promise.all([ada.store.close(), eve.store.close()]);
}, 90_000);

function movingOn(admin: Phone): string[] {
  return Object.keys(savedAlbum(admin.deps).moving ?? {});
}

it.each([
  { isUnblocked: false, isNamed: false },
  { isUnblocked: false, isNamed: true },
  { isUnblocked: true, isNamed: false },
  { isUnblocked: true, isNamed: true },
])(
  "somebody blocked after the album moved does not get in by a yes from before the move, unblocked: $isUnblocked, named: $isNamed",
  async ({ isUnblocked, isNamed }) => {
    const { ada, eve, eveId, eveKey, id } = await eveAccepted();
    let admin = await turnOn(ada, { devices: true });
    await moveAlbum(admin, { folderId: id });
    if (isNamed) {
      await turnOff(admin);
      // What the phone saves once it learns whose the drive is.
      changeSaved(admin.deps, ({ movingUnknown = {}, moving, ...album }) => {
        const { [eveKey]: eves, ...others } = movingUnknown;
        return { ...album, movingUnknown: others, moving: { ...moving, [eveId]: eves } };
      });
      admin = await turnOn(admin, { devices: true });
    }
    block(admin, { identity: eveId });
    if (isUnblocked) await unblock(admin, { identity: eveId });
    const back = await turnOn(eve, { devices: true });
    await askThroughNewLink(back, { admin, albumId: id });
    if (isUnblocked) await expect.poll(() => askersOf(admin), PATIENT).toEqual(["Eve"]);
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    expect(await albumsOn(back)).toBe(0);
    expect(movingOn(admin)).not.toContain(eveId);
    if (isUnblocked) {
      await acceptAsk(admin, { albumId: id });
      await expectInAlbum(back);
    }
    await Promise.all([admin.store.close(), back.store.close()]);
  },
  90_000,
);

it("a member blocked while the album moves stays in it, and follows it after the unblock", async () => {
  const { ada, dora, id, doraId } = await doraInAdasAlbum();
  await expect.poll(() => savedAlbum(dora.deps).notes?.[doraId]?.state, PATIENT).toBe("in");
  await turnOff(dora);
  const shareKey = await moveAlbum(ada, { folderId: id });
  expect(movingOn(ada)).toEqual([doraId]);
  block(ada, { identity: doraId });
  const back = await turnOn(dora, { devices: true });
  async function keyOnDora() {
    return (await back.store.folders()).folders.map((each) => each.shareKey);
  }
  await ada.store.requests();
  await new Promise((resolve) => setTimeout(resolve, 3_000));
  expect(movingOn(ada)).toEqual([doraId]);
  await expectInAlbum(back);
  await unblock(ada, { identity: doraId });
  await expect.poll(keyOnDora, PATIENT).toEqual([shareKey]);
  expect(movingOn(ada)).toEqual([]);
  await Promise.all([ada.store.close(), back.store.close()]);
}, 90_000);
