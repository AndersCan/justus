/**
 * A removed phone keeps the album's keys. The phones of who stays refuse it the album's drives,
 * though they still talk to it in another album.
 */
import { afterEach, expect, it } from "vite-plus/test";
import { addPhoto, ask, letIn, ok, open, pathsOn } from "./p2p-old-drives.helpers.ts";
import { albumIn, type Peer } from "./p2p-scenarios.ts";
import { albumKeyOn, eventually, realNet, type Net } from "./real-peers.ts";
import { namesOn, untilLists } from "./video-album.ts";

const nets: Net[] = [];
afterEach(async () => {
  for (const net of nets.splice(0)) await net.destroy();
});

interface RemovedOptions {
  /** The removed person's identity. */
  identity: string;
  /** The keys of the album's drives. */
  drives: readonly string[];
}

/** Where in this phone's log the oldest connection to them that is still open begins. */
function openSince(peer: Peer, options: RemovedOptions): number | undefined {
  const opened = new Map<unknown, number>();
  const theirs = new Set<unknown>();
  for (const [index, { event, fields }] of peer.events.entries()) {
    if (event === "conn.open") opened.set(fields.conn, index);
    if (event === "conn.close") theirs.delete(fields.conn);
    if (event === "identity.proven" && fields.identity === options.identity.slice(0, 8)) {
      theirs.add(fields.conn);
    }
  }
  const starts = [...theirs].map((conn) => opened.get(conn) ?? 0);
  return starts.length > 0 ? Math.min(...starts) : undefined;
}

/**
 * What this phone does with the album's drives for someone it is connected to. "gives" lasts as long as a
 * connection that ever got one is open. How often "serving.changed" was logged does not say this: a connection
 * lost by itself around the Remove is refused when it comes back, and nothing is logged (#1694).
 */
function servingOf(peer: Peer, options: RemovedOptions): "gives" | "refuses" | "not asked" {
  const since = openSince(peer, options);
  if (since === undefined) return "not asked";
  const answers = peer.answers.filter(({ identity, drive, at }) => {
    return identity === options.identity && options.drives.includes(drive ?? "") && at > since;
  });
  if (answers.length === 0) return "not asked";
  return answers.some(({ isServed }) => isServed) ? "gives" : "refuses";
}

/** Long enough for a photo to come from a phone next to it. */
const REFUSED = { timeoutMs: 8_000 };

interface AlbumOnPhone {
  /** Whose drive; the album's share key for the Admin's. */
  drive: string;
  shareKey: string;
}

function openOn(peer: Peer, { drive, shareKey }: AlbumOnPhone) {
  return open(peer, { key: drive, albumKey: albumKeyOn(peer, shareKey) });
}

/** Ada's Trip with Ben and Cy, a photo of each, and Cy's Side with Ben. Ben opened only one.jpg. */
async function tripAndSide() {
  const net = await realNet();
  nets.push(net);
  const ada = await net.peer("Ada");
  const ben = await net.peer("Ben");
  const cy = await net.peer("Cy");
  const { folder } = await ok(ada.store.createFolder("Trip"));
  const { id: folderId, shareKey, invite } = folder;
  const benKey = await letIn(ada, ben, folderId, invite!.code);
  await letIn(ada, cy, folderId, invite!.code);
  const side = (await ok(cy.store.createFolder("Side"))).folder;
  await letIn(cy, ben, side.id, side.invite!.code);
  // Until the accept reaches Ben, his phone has no key to open Side with.
  await eventually(
    () => albumIn(ben.store, side.shareKey),
    (album) => album?.role === "member",
    "Ben a member of Side",
    30_000,
  );

  await addPhoto(ada, folderId, "one.jpg", 10);
  await addPhoto(ada, folderId, "two.jpg", 40);
  const [benTrip, cyTrip] = await Promise.all(
    [ben, cy].map((peer) =>
      eventually(
        () => albumIn(peer.store, shareKey),
        (album) => album?.role === "member",
        `${peer.name} a member of the album`,
        30_000,
      ),
    ),
  );
  await addPhoto(ben, benTrip!.id, "ben.jpg", 130);
  await addPhoto(cy, cyTrip!.id, "cy.jpg", 100);

  const adasOnBen = await openOn(ben, { drive: shareKey, shareKey });
  const adasOnCy = await openOn(cy, { drive: shareKey, shareKey });
  const cysOnBen = await openOn(ben, { drive: cyTrip!.driveKey, shareKey });
  const [one, two] = await pathsOn(adasOnBen, 2);
  const [cys] = await pathsOn(cysOnBen, 1);
  expect(await ask(adasOnBen, one!.photo)).toBe("here");
  expect(await ask(adasOnBen, one!.thumb)).toBe("here");
  // Cy could pass Ada's photo on.
  expect(await ask(adasOnCy, two!.photo)).toBe("here");
  expect(await ask(adasOnCy, two!.thumb)).toBe("here");
  await eventually(
    () => ada.store.list({ all: true }),
    (photos) => photos.some((photo) => photo.name === "ben.jpg"),
    "Ada lists Ben's photo",
    30_000,
  );

  /** Fails unless a photo Cy adds to Side now reaches Ben. */
  async function reachesBen(cyNow: Peer) {
    await addPhoto(cyNow, side.id, "control.jpg", 70);
    const sideOnBen = await openOn(ben, { drive: side.shareKey, shareKey: side.shareKey });
    const [control] = await pathsOn(sideOnBen, 1);
    await eventually(
      () => ask(sideOnBen, control!.photo),
      (answer) => answer === "here",
      "Ben reaching Cy after the Remove",
      15_000,
    );
  }
  return {
    net,
    ada,
    ben,
    cy,
    folderId,
    benKey,
    reachesBen,
    adasOnBen,
    adasOnCy,
    cysOnBen,
    one: one!,
    two: two!,
    cys: cys!,
  };
}

/** Removes Ben and asks for each photo with the keys he kept, also when a phone goes on giving him the album. */
async function removeAndAsk(album: Awaited<ReturnType<typeof tripAndSide>>) {
  const { ada, cy, ben, folderId, benKey, adasOnBen, cysOnBen, one, two, cys } = album;
  const removed = { identity: ben.store.identity() ?? "", drives: [adasOnBen.key, cysOnBen.key] };
  await ok(ada.store.removeMember(folderId, benKey));
  // Ben's own photo leaves with him.
  for (const peer of [ada, cy]) await untilLists(peer, ["cy.jpg", "one.jpg", "two.jpg"]);
  await album.reachesBen(cy);
  // The lists alone do not say that both phones stopped giving Ben the drives.
  function serving() {
    return { ada: servingOf(ada, removed), cy: servingOf(cy, removed) };
  }
  const end = Date.now() + 60_000;
  while (Object.values(serving()).some((each) => each !== "refuses") && Date.now() < end) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const phones = serving();
  return {
    phones,
    neverOpened: [
      await ask(adasOnBen, two.photo),
      await ask(adasOnBen, two.thumb),
      await ask(cysOnBen, cys.photo),
      await ask(cysOnBen, cys.thumb),
    ],
    opened: [await ask(adasOnBen, one.photo), await ask(adasOnBen, one.thumb)],
  };
}

/** Both phones refuse Ben, he gets nothing new, and what he opened before stays on his phone. */
const REFUSED_BY_BOTH = {
  phones: { ada: "refuses", cy: "refuses" },
  neverOpened: ["timedOut", "timedOut", "timedOut", "timedOut"],
  opened: ["here", "here"],
};

it("after a Remove, the old keys open no photo the removed phone never opened", async () => {
  const album = await tripAndSide();
  expect(await removeAndAsk(album)).toEqual(REFUSED_BY_BOTH);
  // Who stays still gets everything.
  expect(await ask(album.adasOnCy, album.one.photo)).toBe("here");
}, 150_000);

it("a removed phone that lost its connections just before the Remove is refused when it is back", async () => {
  const album = await tripAndSide();
  const { ada, cy, ben } = album;
  for (const peer of [ada, cy]) peer.loseConnections(ben.store.identity() ?? "");
  expect(await removeAndAsk(album)).toEqual(REFUSED_BY_BOTH);
}, 150_000);

/** Ben is removed while Cy's phone is off. Cy's, back first, still gives him drives until it hears. */
async function removedWhileCyIsOff() {
  const album = await tripAndSide();
  const { net, ada, cy, folderId, benKey } = album;
  await cy.stop();
  await ok(ada.store.removeMember(folderId, benKey));
  await ada.stop();

  // Until Ada is back too, Cy's phone cannot know.
  const cyBack = await net.peer("Cy", cy.storageDir);
  await untilLists(cyBack, ["ben.jpg", "cy.jpg", "one.jpg", "two.jpg"]);
  const adaBack = await net.peer("Ada", ada.storageDir);
  for (const peer of [adaBack, cyBack]) {
    await untilLists(peer, ["cy.jpg", "one.jpg", "two.jpg"]);
  }
  await album.reachesBen(cyBack);
  return album;
}

it("a phone that was off at the Remove refuses the removed one too once it has heard", async () => {
  const { adasOnBen, cysOnBen, two, cys } = await removedWhileCyIsOff();
  // Not `ask`: his copy of the lists may be cut off partway too, and then listing the drive has no end.
  expect(await adasOnBen.download(two.photo, REFUSED)).toBe("timedOut");
  expect(await cysOnBen.download(cys.photo, REFUSED)).toBe("timedOut");
}, 120_000);

interface NamesWithinOptions {
  /** How long one list may take before it counts as not back yet. */
  ms: number;
}

/** Ben's list, or `[]` when it has not come back in time: a list cut off partway can stay open for a while. */
function namesWithin(peer: Peer, options: NamesWithinOptions): Promise<string[]> {
  const late = new Promise<string[]>((resolve) => setTimeout(() => resolve([]), options.ms));
  return Promise.race([namesOn(peer), late]);
}

it("a removed phone still lists its own photo when the lists it was getting stopped partway", async () => {
  const { ben } = await removedWhileCyIsOff();
  // Each try is bounded; a try that hangs on the cut-off lists is followed by another.
  // What Ben's phone keeps listing: his own photo, Side's, and Cy's, not the Trip photos Ada and Cy now refuse.
  const names = await eventually(
    () => namesWithin(ben, { ms: REFUSED.timeoutMs }),
    (found) => found.join() === "ben.jpg,control.jpg,cy.jpg",
    "Ben lists his own photo and what he kept",
    60_000,
  );
  expect(names).toEqual(["ben.jpg", "control.jpg", "cy.jpg"]);
}, 120_000);
