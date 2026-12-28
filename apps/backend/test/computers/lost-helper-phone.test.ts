/** Ben helps the Admin and loses his phone; a new one takes its place, on fake devices. */
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import { fakeStoreDeps } from "../fakes/fake-store-deps.ts";
import { createFakeHub, setFakeNodeConnected } from "../fakes/fake-world.ts";
import {
  addComputer,
  addPhoto,
  albumOf,
  bring,
  closeDevices,
  type Device,
  expectPhotos,
  identityOf,
  letIn,
  phonesHeardOf,
  photosOn,
  savedAlbum,
  settle,
  start,
  startAgain,
  startNextDay,
  stop,
  WAIT,
} from "../fakes/lost-phone.ts";

afterEach(closeDevices);

interface TextOptions {
  name: "helper.json" | "helping.json" | "justus.json";
}

function textOf(device: Device, options: TextOptions): string {
  const { deps } = device;
  const { name } = options;
  const path = join(deps.storageDir, name);
  return deps.fs.existsSync(path) ? String(deps.fs.readFileSync(path, "utf8")) : "";
}

function codeOf(admin: Device): string {
  const { folders }: { folders: { invite?: { code?: string } }[] } = JSON.parse(
    textOf(admin, { name: "justus.json" }),
  );
  const code = folders[0]?.invite?.code;
  if (code === undefined) throw new Error("the album has no invite link");
  return code;
}

it("ends the help of a phone that was replaced, on both sides", async () => {
  const hub = createFakeHub();
  let ada = await start(fakeStoreDeps({ hub, deviceName: "Ada" }));
  const mac = await start(fakeStoreDeps({ hub, deviceName: "Mac", isComputer: true }));
  const [failed] = await ada.store.createFolder("Shared");
  if (failed) throw failed;
  const ben = await letIn(ada, { hub, name: "Ben" });
  await addPhoto(ada, "ada.jpg");
  await addComputer(ben, { computer: mac });
  await expectPhotos([ben], ["ada.jpg"]);
  function photosOnMac(): Promise<string[]> {
    // The fakes do not look again at who gets what when a connection opens anew.
    setFakeNodeConnected({ hub, node: mac.deps.node, connected: true });
    return photosOn(mac);
  }
  await expect.poll(photosOnMac, WAIT).toEqual(["ada.jpg"]);
  const lost = identityOf(ben);
  await ada.store.setHelper({ identity: lost });
  await expect.poll(() => textOf(ben, { name: "helping.json" }), WAIT).toContain(codeOf(ada));
  await stop(ben);

  const early = await start(fakeStoreDeps({ hub, deviceName: "Fresh" }));
  await bring(early, { computer: mac });
  await expect.poll(() => savedAlbum(early)?.shareKey, WAIT).toBe(albumOf(ada).shareKey);
  await expect.poll(() => phonesHeardOf(ada).length, WAIT).toBe(1);
  const fresh = await startNextDay(early);
  await startNextDay(mac);
  ada = await startNextDay(ada);
  function helperOf(): unknown {
    return JSON.parse(textOf(ada, { name: "helper.json" }) || "{}").helper;
  }
  await expect.poll(helperOf, WAIT).not.toBe(lost);

  const before = codeOf(ada);
  await ada.store.turnOffInvite(albumOf(ada).id);
  expect(codeOf(ada)).not.toBe(before);
  const found = await startAgain(ben);
  await settle();
  await settle();
  expect(textOf(found, { name: "helping.json" })).not.toContain(codeOf(ada));
  // It knows itself that it helps nobody any more.
  await expect.poll(() => textOf(found, { name: "helping.json" }), WAIT).not.toContain(before);
  // The Admin can pick the new phone.
  await ada.store.setHelper({ identity: identityOf(fresh) });
  await expect.poll(() => textOf(fresh, { name: "helping.json" }), WAIT).toContain(codeOf(ada));
}, 120_000);
