/** A note that is slow to arrive counts as unread, never as "nobody left": it is looked at again until it is read. */
import { expect, it } from "vite-plus/test";
import {
  doraInAdasAlbum,
  eveAccepted,
  expectInAlbum,
  type Phone,
  type Reach,
  savedAlbum,
  turnOff,
  turnOn,
} from "./fakes/limited-phone.ts";

const PATIENT = { timeout: 20_000 };
/** The first look again comes after 30 s. */
const LOOKS_AGAIN = { timeout: 45_000 };

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Every other phone hears a new connection. */
async function startAgain(phone: Phone): Promise<Phone> {
  await turnOff(phone);
  return turnOn(phone, { devices: true });
}

function serves(server: Phone, options: { person: string; albumOf: Phone }) {
  const { deps, node } = server;
  const shareKey = savedAlbum(options.albumOf.deps).shareKey ?? "";
  const discoveryKey = deps.drives.discoveryKeyOf(shareKey);
  return node.mayServe?.({ identity: options.person, discoveryKey });
}

it.each<{ role: "Collaborator" | "Viewer"; again: "after a pause" | "when a phone connects" }>([
  { role: "Collaborator", again: "after a pause" },
  { role: "Collaborator", again: "when a phone connects" },
  { role: "Viewer", again: "after a pause" },
  { role: "Viewer", again: "when a phone connects" },
])(
  "somebody who left while their note was slow to come is out once it is read, without a restart: $role, $again",
  async ({ role, again }) => {
    const album = await eveAccepted();
    const reach: Reach = { devices: true, unread: new Set() };
    const ada = await turnOn(album.ada, reach);
    const [dora, eve] = [
      await turnOn(album.dora, { devices: true }),
      await turnOn(album.eve, { devices: true }),
    ];
    await Promise.all([expectInAlbum(dora), expectInAlbum(eve)]);
    let [leaver, stays] = role === "Viewer" ? [eve, dora] : [dora, eve];
    const [gone, inIt] =
      role === "Viewer" ? [album.eveId, album.doraId] : [album.doraId, album.eveId];
    await expect.poll(() => savedAlbum(ada.deps).notes?.[gone]?.state, PATIENT).toBe("in");
    await expect.poll(() => serves(stays, { person: gone, albumOf: ada }), PATIENT).toBe(true);
    reach.unread?.add("/left.json");
    const [shown] = (await leaver.store.folders()).folders;
    expect((await leaver.store.leaveAlbum(shown?.id ?? ""))[0]).toBeNull();
    await wait(3_000);
    // Not read yet: nobody is out, neither who left nor who stays.
    expect(savedAlbum(ada.deps).notes?.[gone]?.state).toBe("in");
    reach.unread?.clear();
    if (again === "when a phone connects") stays = await startAgain(stays);
    const patience = again === "after a pause" ? LOOKS_AGAIN : { timeout: 10_000 };
    await expect.poll(() => savedAlbum(ada.deps).notes?.[gone]?.state, patience).toBe("out");
    await expect.poll(() => serves(ada, { person: gone, albumOf: ada }), PATIENT).toBe(false);
    await expect.poll(() => serves(stays, { person: gone, albumOf: ada }), PATIENT).toBe(false);
    expect(savedAlbum(ada.deps).notes?.[inIt]?.state).toBe("in");
    await expectInAlbum(stays);
    await Promise.all([ada, leaver, stays].map(({ store }) => store.close()));
  },
  90_000,
);

it("an album whose note of the delete is slow to come goes once it is read", async () => {
  const { ada, dora: before, id } = await doraInAdasAlbum();
  await turnOff(before);
  const reach: Reach = { devices: true, unread: new Set(["/deleted.json"]) };
  const dora = await turnOn(before, reach);
  await expectInAlbum(dora);
  expect((await ada.store.deleteAlbum(id))[0]).toBeNull();
  await wait(3_000);
  const albums = async () => (await dora.store.folders()).folders.length;
  expect(await albums()).toBe(1);
  reach.unread?.clear();
  const admin = await startAgain(ada);
  await expect.poll(albums, { timeout: 10_000 }).toBe(0);
  await Promise.all([admin.store.close(), dora.store.close()]);
}, 60_000);
