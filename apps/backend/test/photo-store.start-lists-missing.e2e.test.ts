/**
 * A phone starts while its Admin is off and the lists of its albums are only partly here, as when the link went in the
 * first second. The page waits for the start, and a phone app gives up on it after 15 seconds (#2135).
 */
import { join } from "node:path";
import Corestore from "corestore";
import { afterEach, beforeEach, expect, it } from "vite-plus/test";
import { albumIn, askToJoin, eventually, type Net, type Peer } from "./p2p-scenarios.ts";
import { realNet } from "./real-peers.ts";
import { smallPhoto } from "./small-photo.ts";

const ALBUMS = 6;
/** Half a second of waiting for all albums together, and room for a busy computer. Waiting for each took 21 seconds and more. */
const START_MS = 8_000;

let net: Net;
beforeEach(async () => {
  net = await realNet();
});
afterEach(() => net.destroy());

interface ShareOptions {
  ben: Peer;
  number: number;
}

/** Ada makes an album with a photo in it, and Ben is a Collaborator. Resolves to its share key. */
async function shareAlbum(ada: Peer, options: ShareOptions): Promise<string> {
  const { ben, number } = options;
  const [failed, created] = await ada.store.createFolder(`Album ${number}`);
  if (failed) throw failed;
  const { id, shareKey } = created.folder;
  expect((await ada.store.addBytes(`${number}.jpg`, smallPhoto(number), id))[0]).toBeNull();
  await askToJoin(ada, id, ben);
  const { requests } = await eventually(
    () => ada.store.requests(),
    (asked) => asked.requests.length === 1,
    "the ask",
  );
  const { requesterKey = "" } = requests[0] ?? {};
  expect((await ada.store.respond(id, requesterKey, true, "member"))[0]).toBeNull();
  await eventually(
    () => albumIn(ben.store, shareKey),
    (album) => album?.role === "member" && !album.pending,
    "Ben is in the album",
  );
  return shareKey;
}

type Gap = "the newest part" | "all";

interface LoseIndexOptions {
  keys: readonly string[];
  gap: Gap;
}

/** Takes parts of the file index of these drives off a phone that is off, which still knows how long each one is. */
async function loseIndex(storageDir: string, options: LoseIndexOptions): Promise<void> {
  const store = new Corestore(join(storageDir, "corestore"));
  for (const key of options.keys) {
    const core = store.get({ key: Buffer.from(key, "hex") });
    await core.ready();
    await core.clear(options.gap === "all" ? 0 : core.length - 1, core.length);
    await core.close();
  }
  await store.close();
}

async function rolesOn(phone: Peer): Promise<string[]> {
  return (await phone.store.folders()).folders.map(({ role }) => role);
}

async function photosOn(phone: Peer): Promise<string[]> {
  return (await phone.store.list({ all: true })).map(({ name }) => name).toSorted();
}

it.each<{ gap: Gap }>([{ gap: "the newest part" }, { gap: "all" }])(
  "a start does not wait for each album that lacks $gap of its lists, and all is there once the Admin is back",
  async ({ gap }) => {
    const ada = await net.peer("Ada");
    const ben = await net.peer("Ben");
    const keys: string[] = [];
    for (let number = 1; number <= ALBUMS; number++) {
      keys.push(await shareAlbum(ada, { ben, number }));
    }
    const all = keys.map((_, at) => `${at + 1}.jpg`);
    await eventually(
      () => photosOn(ben),
      (photos) => photos.length === ALBUMS,
      "Ben has the photos",
    );
    await Promise.all([ada.stop(), ben.stop()]);
    await loseIndex(ben.storageDir, { keys, gap });

    const began = Date.now();
    const again = await net.peer("Ben", ben.storageDir);
    const tookMs = Date.now() - began;
    expect(await rolesOn(again)).toEqual(keys.map(() => "member"));
    expect(tookMs).toBeLessThan(START_MS);

    await net.peer("Ada", ada.storageDir);
    await eventually(
      () => photosOn(again),
      (photos) => photos.join() === all.join(),
      "every photo is back",
      60_000,
    );
    expect(await rolesOn(again)).toEqual(keys.map(() => "member"));
  },
  240_000,
);
