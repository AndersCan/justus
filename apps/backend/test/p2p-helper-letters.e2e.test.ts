/** Real phones: the Admin lets somebody in, and a helper gives them the album while the Admin's phone is off. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import { type Helping, isHandedOn } from "../src/membership/helping.ts";
import type { LetterText } from "../src/membership/letters.ts";
import { FakeLoopbackServer } from "./fakes/fake-store-deps.ts";
import { giveLetter, identityOf, nameHelper, yesTo } from "./help-messages.ts";
import { albumIn, askToJoin, type Peer, sharedAlbum } from "./p2p-scenarios.ts";
import { eventually, type Net, realNet } from "./real-peers.ts";

/** Longer than one storage block, like a real display copy. */
const DISPLAY = Buffer.alloc(200_000, "display");
const NAME = "pic.jpg";
/** With both notes it takes one or two seconds. */
const LONG_ENOUGH_MS = 12_000;

const nets: Net[] = [];

afterEach(async () => {
  await Promise.all(nets.splice(0).map((net) => net.destroy()));
});

/** A net whose phones open their photos through a server this test can ask. */
async function netWithPhotos() {
  const real = await realNet();
  nets.push(real);
  const servers = new Map<string, FakeLoopbackServer>();
  const net: Net = {
    ...real,
    peer(name, storageDir) {
      const server = new FakeLoopbackServer();
      servers.set(name, server);
      return real.peer(name, storageDir, { server } as never);
    },
  };
  async function hasPhoto(peer: Peer): Promise<boolean> {
    const photo = (await peer.store.list({ all: true })).find(({ name }) => name === NAME);
    if (photo === undefined || photo.url === "") return false;
    const answer = await servers.get(peer.name)?.getForTest(new URL(photo.url).pathname);
    return answer?.status === 200 && answer.body.equals(DISPLAY);
  }
  return { net, hasPhoto };
}

async function addPhoto(admin: Peer, folderId: string): Promise<void> {
  const display = join(admin.storageDir, "cache", NAME);
  const thumb = join(admin.storageDir, "cache", "thumb.jpg");
  writeFileSync(display, DISPLAY);
  writeFileSync(thumb, Buffer.alloc(9_000, "thumb"));
  const [error] = await admin.store.add(display, NAME, folderId, { thumb });
  if (error) throw error;
}

function isLogged(peer: Peer, event: string): boolean {
  return peer.events.some((each) => each.event === event);
}

/** Everything of the album `helper` gave to `identity`, and not the drives that everybody gets. */
function albumDrivesServed(helper: Peer, identity: string): (string | undefined)[] {
  const common = new Set<string | undefined>([identityOf(helper), identity]);
  return helper.answers.flatMap(({ identity: asked, drive, isServed }) => {
    return isServed && asked === identity && !common.has(drive) ? [drive] : [];
  });
}

/** Ada let Zoe in, whose phone is off, gave Mac the letter `change` makes, and went off. */
async function letInThroughHelper(change: (yes: LetterText) => LetterText) {
  const { net, hasPhoto } = await netWithPhotos();
  const { admin, joiner: helper, folderId, shareKey } = await sharedAlbum(net, "Ada", "Mac");
  await addPhoto(admin, folderId);
  await eventually(() => hasPhoto(helper), Boolean, "the photo on the helper");
  const macId = identityOf(helper);
  await nameHelper(admin, { helper: macId });
  await eventually(async () => isLogged(admin, "helper.askers"), Boolean, "the helper to answer");

  const zoe = await net.peer("Zoe");
  const zoeId = identityOf(zoe);
  await askToJoin(admin, folderId, zoe);
  await eventually(async () => isLogged(helper, "helper.ask"), Boolean, "the ask on the helper");
  const { requests } = await eventually(
    () => admin.store.requests(),
    (waiting) => waiting.requests.length === 1,
    "the ask on the Admin",
  );
  await zoe.stop();
  const [asked] = requests;
  const { requesterKey: key = "", requestedAt: askedAt = 0 } = asked ?? {};
  expect(albumDrivesServed(helper, zoeId)).toEqual([]);
  expect(await admin.store.respond(folderId, key, true, "member")).toEqual([null, { ok: true }]);
  const savedPath = join(admin.storageDir, "justus.json");
  const yes = await eventually(
    async () => {
      const saved = readFileSync(savedPath, "utf8");
      const to = { asker: zoeId, helper: macId, key, askedAt };
      return yesTo(admin, { saved, folderId, ...to }).catch(() => undefined);
    },
    (text) => text !== undefined,
    "the Admin's notes",
  );
  if (yes === undefined) throw new Error("no letter");
  const letter = await giveLetter(admin, { helper: macId, text: change(yes) });
  return { net, hasPhoto, admin, helper, zoe, shareKey, letter };
}

type Scene = Awaited<ReturnType<typeof letInThroughHelper>>;

function hasTold({ helper, letter }: Scene): boolean {
  const saved = readFileSync(join(helper.storageDir, "helping.json"), "utf8");
  const { asks } = JSON.parse(saved) as Helping;
  return asks.some(({ letter: kept }) => {
    return kept !== undefined && kept.signed.signature === letter.signature && isHandedOn(kept);
  });
}

/** Whether Zoe, back with only the helper on, gets in within `ms`. */
async function getsIn(scene: Scene, ms: number) {
  const { net, zoe, shareKey, hasPhoto } = scene;
  const again = await net.peer("Zoe", zoe.storageDir);
  const isIn = async () => (await albumIn(again.store, shareKey))?.role === "member";
  const joined = await eventually(isIn, Boolean, "the album", ms).catch(() => false);
  if (!joined) return { joined, isPhotoWhole: false };
  const isPhotoWhole = await eventually(() => hasPhoto(again), Boolean, "the photo", ms);
  return { joined, isPhotoWhole };
}

it("lets somebody in from the helper, with the whole photo, while the Admin is off", async () => {
  const scene = await letInThroughHelper((yes) => yes);
  await eventually(async () => hasTold(scene), Boolean, "the helper to have it all");
  await scene.admin.stop();
  expect(await getsIn(scene, 30_000)).toEqual({ joined: true, isPhotoWhole: true });
}, 150_000);

it("without the asker's note the helper gives them neither the letter nor the album", async () => {
  const scene = await letInThroughHelper(({ answer, ...yes }) => {
    return { ...yes, answer: { ...answer, note: undefined } as LetterText["answer"] };
  });
  await eventually(async () => isLogged(scene.helper, "helper.letter"), Boolean, "the letter");
  await scene.admin.stop();
  expect(await getsIn(scene, LONG_ENOUGH_MS)).toEqual({ joined: false, isPhotoWhole: false });
  expect(hasTold(scene)).toBe(false);
  expect(albumDrivesServed(scene.helper, identityOf(scene.zoe))).toEqual([]);
}, 150_000);

it("without the helper's note the helper keeps the letter to itself", async () => {
  const scene = await letInThroughHelper(({ helperNote: _note, ...yes }) => yes);
  await eventually(async () => isLogged(scene.helper, "helper.letter"), Boolean, "the letter");
  await scene.admin.stop();
  expect(await getsIn(scene, LONG_ENOUGH_MS)).toEqual({ joined: false, isPhotoWhole: false });
  expect(hasTold(scene)).toBe(false);
}, 150_000);
