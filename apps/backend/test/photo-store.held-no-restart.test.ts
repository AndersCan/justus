/**
 * The Admin says No and closes the app while Undo still shows. The No is sent at the next start,
 * often before the asker's phone connects, and counts all the same until they ask again.
 */
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { createHash } from "node:crypto";
import { expect, it } from "vite-plus/test";
import { FakeLoopbackServer, fakeStoreDeps, restarted } from "./fakes/fake-store-deps.ts";
import { createPhotoStore } from "../src/photo-store.ts";

const PATIENT = { timeout: 5000 };
const HOUR = 3_600_000;

type Hub = ReturnType<typeof createFakeHub>;
type Store = ReturnType<typeof createPhotoStore>;

interface PhoneOptions {
  deviceName: string;
}

function phone(hub: Hub, options: PhoneOptions) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const server = new FakeLoopbackServer();
  const deps = fakeStoreDeps({ hub, node, deviceName: options.deviceName, server });
  function connect(isOn: boolean): void {
    setFakeNodeConnected({ hub, node, connected: isOn });
  }
  return { deps, connect, store: createPhotoStore(deps) };
}

type Phone = ReturnType<typeof phone>;

interface FileAskOptions {
  shareKey: string;
}

/** Files an ask without a link in the outbox and meets the Admin, as an older app does. */
async function fileAsk(who: Phone, options: FileAskOptions): Promise<void> {
  const { shareKey } = options;
  const [error, outbox] = await who.deps.drives.open(String(who.store.debugState().identityDrive), {
    timeoutMs: 1_000,
  });
  if (error) throw error;
  const ask = {
    requesterKey: createHash("sha256").update(outbox.key).digest("hex"),
    requesterName: who.deps.deviceName,
    shareKey,
    folderName: "Trip",
    requestedAt: Date.now(),
  };
  const file = { version: 1, requests: { [shareKey]: ask } };
  await outbox.put("/requests.json", Buffer.from(JSON.stringify(file)));
  who.deps.network.join(who.deps.drives.discoveryKeyOf(shareKey), { server: true });
}

async function askersOf(admin: Store): Promise<string[]> {
  return (await admin.requests()).requests.map((request) => request.requesterName);
}

interface AskingOptions {
  way: "plain" | "link";
}

/** Ben has asked Ada, and Cleo will: her ask shows that Ada's phone reads the asks again. */
async function benAsks(options: AskingOptions) {
  const { way } = options;
  const hub = createFakeHub();
  const ada = phone(hub, { deviceName: "Ada" });
  const ben = phone(hub, { deviceName: "Ben" });
  const cleo = phone(hub, { deviceName: "Cleo" });
  await Promise.all([ada, ben, cleo].map((each) => each.store.ready()));
  const [, created] = await ada.store.createFolder("Trip");
  const { id = "", shareKey = "", invite } = created?.folder ?? {};
  const linkEnd = Date.now() + HOUR;
  await ada.store.saveInviteLink(id, linkEnd);
  async function ask(who: Phone): Promise<void> {
    if (way === "plain") return fileAsk(who, { shareKey });
    const link = { code: invite?.code ?? "", owner: invite?.owner ?? "", linkEnd };
    expect((await who.store.ask(link))[0]).toBeNull();
  }
  await ask(ben);
  await expect.poll(() => askersOf(ada.store), PATIENT).toEqual(["Ben"]);
  return { ada, ben, cleo, id, ask };
}

it.each([{ way: "plain" as const }, { way: "link" as const }])(
  "a No sent at the start, before the asker connects, counts until they ask again: $way",
  async ({ way }) => {
    const { ada, ben, cleo, id, ask } = await benAsks({ way });
    const [held] = (await ada.store.requests()).requests;
    if (!held) throw new Error("no request");
    ben.connect(false);
    await ada.store.close();
    const again = createPhotoStore(restarted(ada.deps));
    await again.ready();
    const shown = { askedBy: held.requesterIdentity, asked: held };
    await again.respond(id, held.requesterKey, false, undefined, shown);

    ben.connect(true);
    await ask(cleo);
    await expect.poll(() => askersOf(again), PATIENT).toContain("Cleo");
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await askersOf(again)).toEqual(["Cleo"]);

    await ask(ben);
    await expect.poll(() => askersOf(again), PATIENT).toContain("Ben");
    const { requests } = await again.requests();
    const anew = requests.find((request) => request.requesterName === "Ben");
    const key = anew?.requesterKey ?? "";
    const [error] = await again.respond(id, key, true, "member", {
      askedBy: anew?.requesterIdentity,
    });
    expect(error).toBeNull();
    expect(await askersOf(again)).toEqual(["Cleo"]);
    await Promise.all([again, ben.store, cleo.store].map((store) => store.close()));
  },
  30_000,
);
