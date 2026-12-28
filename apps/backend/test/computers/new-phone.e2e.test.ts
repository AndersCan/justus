/** Real phones: a new phone gets a lost one's albums back from the person's computer. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import { SILENCE_MS } from "../../src/new-phone/new-phones.ts";
import { type Peer, sharedAlbum } from "../p2p-scenarios.ts";
import { type Net, realNet } from "../real-peers.ts";

const WAIT = { timeout: 30_000, interval: 100 };

const nets: Net[] = [];
afterEach(async () => {
  await Promise.all(nets.splice(0).map((net) => net.destroy()));
});

interface AddComputerOptions {
  computer: Peer;
}

async function addComputer(phone: Peer, options: AddComputerOptions): Promise<void> {
  const [shown, adding] = await Promise.all([
    options.computer.store.computers(),
    phone.store.computers(),
  ]);
  expect(shown.showCode()).toBeUndefined();
  const { code } = shown.read();
  if (!code) throw new Error("the computer shows no code");
  const { secret, computer, name } = code;
  expect(adding.add({ secret, computer, name })).toBeUndefined();
  await expect.poll(() => shown.read().owner?.isShutOut, WAIT).toBe(false);
}

async function photosOn(device: Peer): Promise<string[]> {
  const photos = await device.store.list({ all: true });
  return photos.map(({ name }) => name).toSorted();
}

async function albumsOn(device: Peer): Promise<string[]> {
  const { folders } = await device.store.folders();
  return folders.map(({ name }) => name).toSorted();
}

/** Ada's album with Ben in it, an album of Ben's own, both on Ben's Mac. Ben's phone is lost. */
async function lostPhone() {
  const net = await realNet();
  nets.push(net);
  const { admin: ada, joiner: ben } = await sharedAlbum(net, "Ada", "Ben");
  const mac = await net.peer("Mac", undefined, { isUnmetered: true });
  await addComputer(ben, { computer: mac });
  const [failed, created] = await ben.store.createFolder("Garden");
  if (failed) throw failed;
  expect((await ben.store.setActive(created.folder.id))[0]).toBeNull();
  expect((await ben.store.addBytes("own.jpg", new Uint8Array(200_000).fill(7)))[0]).toBeNull();
  await expect
    .poll(
      async () =>
        (await mac.store.savedAlbums()).albums.map((album: { left: number }) => album.left),
      WAIT,
    )
    .toEqual([0, 0]);
  await ben.stop();
  return { net, ada, ben, mac };
}

async function bringBack(phone: Peer, options: AddComputerOptions): Promise<void> {
  const [shown, bringing] = await Promise.all([
    options.computer.store.newPhoneCodes(),
    phone.store.newPhoneCodes(),
  ]);
  expect(shown.showCode()).toBeUndefined();
  const { code } = shown.read();
  if (!code) throw new Error("the computer shows no code");
  const { secret, computer, name } = code;
  expect(bringing.bring({ secret, computer, name })).toBeUndefined();
  await expect.poll(() => bringing.read().bringing?.state, WAIT).toBe("came");
}

/** As if the phone was named a day ago. */
function aDayPassed(device: Peer): void {
  const file = join(device.storageDir, "new-phones.json");
  const saved: { phones: { heardAt: number }[] } = JSON.parse(readFileSync(file, "utf8"));
  for (const phone of saved.phones) phone.heardAt -= SILENCE_MS;
  writeFileSync(file, JSON.stringify(saved));
}

it("shows a new phone the lost one's albums, also with everybody else off", async () => {
  const { net, ada, mac } = await lostPhone();
  await ada.stop();
  const fresh = await net.peer("Ben's new phone");
  await bringBack(fresh, { computer: mac });
  await expect.poll(() => albumsOn(fresh), WAIT).toEqual(["Garden", "Shared"]);
  await expect.poll(() => photosOn(fresh), WAIT).toEqual(["a.jpg", "own.jpg"]);
  const codes = await fresh.store.newPhoneCodes();
  expect(codes.read().cameBack).toMatchObject({ computer: "Computer", state: "waiting" });
}, 120_000);

it("takes the lost phone's place after a day, with the computer, and loses both to a late no", async () => {
  const { net, ada, ben, mac } = await lostPhone();
  const fresh = await net.peer("Ben's new phone");
  await bringBack(fresh, { computer: mac });
  await expect.poll(() => albumsOn(fresh), WAIT).toEqual(["Garden", "Shared"]);
  const isHeard = () => readFileSync(join(ada.storageDir, "new-phones.json"), "utf8").length > 100;
  await expect.poll(isHeard, WAIT).toBe(true);

  await Promise.all([ada, fresh, mac].map((device) => device.stop()));
  for (const device of [ada, fresh, mac]) aDayPassed(device);
  const [adaNow, freshNow, macNow] = await Promise.all([
    net.peer("Ada", ada.storageDir),
    net.peer("Ben's new phone", fresh.storageDir),
    net.peer("Mac", mac.storageDir, { isUnmetered: true }),
  ]);
  const [codes, computers, owned] = await Promise.all([
    freshNow.store.newPhoneCodes(),
    freshNow.store.computers(),
    macNow.store.computers(),
  ]);
  await expect.poll(() => codes.read().cameBack?.state, SLOW).toBe("followed");
  await expect.poll(() => computers.read().computers.length, SLOW).toBe(1);
  const { identity } = ownerOf(owned.read());
  expect(identity).not.toBe("");
  await expect.poll(() => albumsOn(macNow), WAIT).toEqual(["Garden", "Shared"]);

  const benNow = await net.peer("Ben", ben.storageDir);
  const old = await benNow.store.newPhoneCodes();
  await expect.poll(() => old.read().questions.length, WAIT).toBe(1);
  const [question] = old.read().questions;
  expect(await old.answer({ phone: question?.phone ?? "", isMine: false })).toBeUndefined();
  await expect.poll(() => codes.read().cameBack?.state, WAIT).toBe("refused");
  await expect.poll(() => owned.read().owner?.isShutOut, WAIT).toBe(true);
  expect(await albumsOn(adaNow)).toEqual(["Shared"]);
}, 240_000);

/** A device that waits for a silence looks once a minute. */
const SLOW = { timeout: 90_000, interval: 200 };

function ownerOf(summary: { owner?: { identity: string } }): { identity: string } {
  if (summary.owner === undefined) throw new Error("the computer is nobody's");
  return summary.owner;
}
