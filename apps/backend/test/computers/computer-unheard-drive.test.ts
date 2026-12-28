/** What a person's computer says it saved while somebody in the album is off, on fake devices. */
import { expect, it } from "vite-plus/test";
import type { Drive } from "../../src/ports/drive-store.ts";
import { albumKeyIn } from "../p2p-scenarios.ts";
import { albumOnMac, type Device, start, startAgain, stop, WAIT } from "../fakes/fake-devices.ts";
import { fakeStoreDeps, restarted } from "../fakes/fake-store-deps.ts";
import { setFakeNodeConnected } from "../fakes/fake-world.ts";

async function leftOn(mac: Device): Promise<number | "unread" | undefined> {
  const { albums } = await mac.store.savedAlbums();
  return albums[0]?.left;
}

interface SwitchOptions {
  isOn: boolean;
}

function switchNode({ deps }: Device, options: SwitchOptions): void {
  setFakeNodeConnected({ hub: deps.hub, node: deps.node, connected: options.isOn });
}

interface ListOptions {
  shareKey: string;
  drive: string;
}

/** As when the Admin said yes to somebody whose drive never came to her phone. */
async function putOnList(admin: Device, options: ListOptions): Promise<Uint8Array> {
  const { shareKey, drive: key } = options;
  const { deps } = admin;
  const saved = String(
    deps.fs.readFileSync(deps.path.join(deps.storageDir, "justus.json"), "utf8"),
  );
  const albumKey = albumKeyIn(saved, { driveKey: shareKey });
  if (!albumKey) throw new Error("the album has no key");
  const [error, lists] = await deps.drives.open(shareKey, { timeoutMs: 1_000, albumKey });
  if (error) throw error;
  const file = JSON.parse((await lists.readSmall("/members.json", 100_000)) ?? "{}");
  file.members[key] = { key, name: "Kim", addedAt: Date.now() };
  await lists.put("/members.json", Buffer.from(JSON.stringify(file)));
  return albumKey;
}

it("does not say that it has everything while it heard nothing of a drive on the list", async () => {
  const { hub, ada, ben, mac, shareKey } = await albumOnMac();
  await expect.poll(() => leftOn(mac), WAIT).toBe(0);
  const kim = await start(fakeStoreDeps({ hub, deviceName: "Kim" }));
  switchNode(kim, { isOn: false });
  const key = await kim.deps.drives.keyOf("kims");
  const albumKey = await putOnList(ada, { shareKey, drive: key });
  const kims: Drive = await kim.deps.drives.openOwn("kims", { albumKey });
  await kims.put("/device.json", Buffer.from(JSON.stringify({ name: "Kim" })));
  await expect.poll(async () => (await mac.store.status()).members.length, WAIT).toBe(4);

  // Ben's Mac starts again, with nobody else there.
  for (const each of [ada, ben]) {
    await stop(each);
    switchNode(each, { isOn: false });
  }
  const alone = await startAgain(mac);
  expect(await leftOn(alone)).toBe("unread");
  await new Promise((done) => setTimeout(done, 2_000));
  expect(await leftOn(alone)).toBe("unread");

  // Nobody ever heard of Kim, so the album does not wait for her for good.
  switchNode(ada, { isOn: true });
  await start(restarted(ada.deps));
  expect(await leftOn(alone)).toBe("unread");
  await expect.poll(() => leftOn(alone), { timeout: 25_000, interval: 200 }).toBe(0);
}, 60_000);
