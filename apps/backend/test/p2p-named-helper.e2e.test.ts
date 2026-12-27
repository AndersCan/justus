/** Real phones: somebody gets into an album whose Admin they are never on together with, through the helper the Admin named. */
import { afterEach, expect, it } from "vite-plus/test";
import { keyringNamespace } from "../src/albums/keyring.ts";
import { identityOf } from "./help-messages.ts";
import { albumIn, askToJoin, type Peer, sharedAlbum } from "./p2p-scenarios.ts";
import { addPhoto, netWithPhotos } from "./photos-on-peers.ts";
import { eventually, type Net, realNet } from "./real-peers.ts";

const nets: Net[] = [];

afterEach(async () => {
  await Promise.all(nets.splice(0).map((net) => net.destroy()));
});

function isLogged(peer: Peer, event: string): boolean {
  return peer.events.some((each) => each.event === event);
}

async function helperIn(admin: Peer, folderId: string) {
  return (await admin.store.folders()).folders.find(({ id }) => id === folderId)?.helper;
}

it("lets somebody in, with the whole photo, who is never on together with the Admin", async () => {
  const { net, hasPhoto } = await netWithPhotos();
  nets.push(net);
  const { admin, joiner: helper, folderId, shareKey } = await sharedAlbum(net, "Ada", "Mac");
  await addPhoto(admin, folderId);
  // The album and its photo are older than the helper.
  const macId = identityOf(helper);
  expect(await admin.store.setHelper({ identity: macId })).toEqual([null, { ok: true }]);
  const named = { identity: macId, state: "ready", answersOnTheWay: 0 };
  await eventually(
    () => helperIn(admin, folderId),
    (each) => each?.state === "ready",
    "the helper",
  );
  await eventually(() => hasPhoto(helper), Boolean, "the photo on the helper");
  const { code = "" } = (await albumIn(admin.store, shareKey))?.invite ?? {};
  const link = { code, owner: identityOf(admin) };
  await admin.stop();

  const zoe = await net.peer("Zoe");
  expect((await zoe.store.ask(link))[0]).toBeNull();
  await eventually(async () => isLogged(helper, "helper.ask"), Boolean, "the ask on the helper");
  await zoe.stop();
  await helper.stop();
  const helperAgain = await net.peer("Mac", helper.storageDir);

  const adminAgain = await net.peer("Ada", admin.storageDir);
  const { requests } = await eventually(
    () => adminAgain.store.requests(),
    (waiting) => waiting.requests.length === 1,
    "the ask on the Admin",
  );
  const [asked] = requests;
  const shown = { askedBy: asked?.requesterIdentity };
  expect(shown).toEqual({ askedBy: identityOf(zoe) });
  const { requesterKey = "" } = asked ?? {};
  expect(await adminAgain.store.respond(folderId, requesterKey, true, "member", shown)).toEqual([
    null,
    { ok: true },
  ]);
  expect(await helperIn(adminAgain, folderId)).toMatchObject({ answersOnTheWay: 1 });
  await eventually(
    () => helperIn(adminAgain, folderId),
    (each) => each?.answersOnTheWay === 0,
    "the helper to have the answer",
  );
  await adminAgain.stop();

  const zoeAgain = await net.peer("Zoe", zoe.storageDir);
  await eventually(
    async () => (await albumIn(zoeAgain.store, shareKey))?.role === "member",
    Boolean,
    "the album",
  );
  await eventually(() => hasPhoto(zoeAgain), Boolean, "the photo, byte for byte");
  expect((await albumIn(helperAgain.store, shareKey))?.role).toBe("member");

  // Now the two meet: she is one person in the album, and asks for nothing.
  const adminLast = await net.peer("Ada", admin.storageDir);
  await eventually(
    async () => (await albumIn(adminLast.store, shareKey))?.identities ?? [],
    (known) => known.some((each: { identity: string }) => each.identity === identityOf(zoe)),
    "Ada to know Zoe",
  );
  expect(await albumIn(adminLast.store, shareKey)).toMatchObject({ members: 3, helper: named });
  expect((await adminLast.store.requests()).requests).toEqual([]);
}, 240_000);

/** Zoe asked through Mac while Ada was off, and is off herself now that Ada is back. */
async function askedWhileOff() {
  const net = await realNet();
  nets.push(net);
  const { admin, joiner: helper, folderId, shareKey } = await sharedAlbum(net, "Ada", "Mac");
  expect((await admin.store.setHelper({ identity: identityOf(helper) }))[0]).toBeNull();
  await eventually(
    () => helperIn(admin, folderId),
    (each) => each?.state === "ready",
    "the helper",
  );
  const { code = "" } = (await albumIn(admin.store, shareKey))?.invite ?? {};
  const link = { code, owner: identityOf(admin) };
  await admin.stop();
  const zoe = await net.peer("Zoe");
  expect((await zoe.store.ask(link))[0]).toBeNull();
  await eventually(async () => isLogged(helper, "helper.ask"), Boolean, "the ask on the helper");
  await zoe.stop();
  const adminAgain = await net.peer("Ada", admin.storageDir);
  const { requests } = await eventually(
    () => adminAgain.store.requests(),
    (waiting) => waiting.requests.length === 1,
    "the ask on the Admin",
  );
  return { admin: adminAgain, helper, folderId, asked: requests[0] };
}

it.each(["take longer than the wait for them", "fail at first"])(
  "counts a yes as on its way while the keys for its asker %s",
  async (what) => {
    const { admin, helper, folderId, asked } = await askedWhileOff();
    const keyring = await admin.drives.openOwn(keyringNamespace(folderId));
    const put = keyring.put.bind(keyring);
    const isSlow = what.startsWith("take");
    let calls = 0;
    let isDone = false;
    let finish = () => {};
    const isFinished = new Promise<void>((resolve) => {
      finish = () => {
        isDone = true;
        resolve();
      };
    });
    keyring.put = async (...args: Parameters<typeof put>) => {
      calls += 1;
      if (isSlow) await isFinished;
      else if (!isDone) throw new Error("no room");
      return put(...args);
    };
    const { requesterKey = "", requesterIdentity } = asked ?? {};
    const shown = { askedBy: requesterIdentity };
    const yes = await admin.store.respond(folderId, requesterKey, true, "member", shown);
    expect(yes).toEqual([null, { ok: true }]);
    const counts = new Set<number | undefined>();
    const end = Date.now() + 17_000;
    while (Date.now() < end) {
      counts.add((await helperIn(admin, folderId))?.answersOnTheWay);
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    expect([...counts]).toEqual([1]);
    expect(calls).toBeGreaterThan(0);
    expect(isLogged(helper, "helper.letter")).toBe(false);
    finish();
    await eventually(
      () => helperIn(admin, folderId),
      (each) => each?.answersOnTheWay === 0,
      "the helper to have the answer",
      40_000,
    );
    expect(isLogged(helper, "helper.letter")).toBe(true);
  },
  120_000,
);

it("makes a new computer the helper that was off when it was let in and named", async () => {
  const net = await realNet();
  nets.push(net);
  const [admin, helper] = [await net.peer("Ada"), await net.peer("Mac")];
  const [error, created] = await admin.store.createFolder("Trip");
  if (error) throw error;
  const { id: folderId, invite } = created.folder;
  await askToJoin(admin, folderId, helper);
  const { requests } = await eventually(
    () => admin.store.requests(),
    (waiting) => waiting.requests.length === 1,
    "the ask on the Admin",
  );
  await helper.stop();
  const { requesterKey = "" } = requests[0] ?? {};
  expect((await admin.store.respond(folderId, requesterKey, true, "member"))[0]).toBeNull();
  expect((await admin.store.setHelper({ identity: identityOf(helper) }))[0]).toBeNull();
  const helperAgain = await net.peer("Mac", helper.storageDir);
  await eventually(
    () => helperIn(admin, folderId),
    (each) => each?.state === "ready",
    "the helper",
  );
  await admin.stop();
  // Its card is what somebody needs to ask through it.
  const zoe = await net.peer("Zoe");
  expect(
    (await zoe.store.ask({ code: invite?.code ?? "", owner: identityOf(admin) }))[0],
  ).toBeNull();
  await eventually(async () => isLogged(helperAgain, "helper.ask"), Boolean, "the ask on it");
}, 120_000);
