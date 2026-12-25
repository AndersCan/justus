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

interface ReopensOptions {
  identity: string;
}

/** How many times this phone has stopped giving the drives to `options.identity` (a Remove does it). */
function reopensFor(peer: Peer, options: ReopensOptions): number {
  let count = 0;
  for (const event of peer.events) {
    if (event.event === "serving.changed" && event.fields.identity === options.identity) count += 1;
  }
  return count;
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

it("after a Remove, the old keys open no photo the removed phone never opened", async () => {
  const album = await tripAndSide();
  const { ada, cy, ben, folderId, benKey, adasOnBen, adasOnCy, cysOnBen, one, two, cys } = album;
  const benId = (ben.store.identity() ?? "").slice(0, 8);
  const adaBefore = reopensFor(ada, { identity: benId });
  const cyBefore = reopensFor(cy, { identity: benId });
  await ok(ada.store.removeMember(folderId, benKey));
  // Ben's own photo leaves with him.
  for (const peer of [ada, cy]) await untilLists(peer, ["cy.jpg", "one.jpg", "two.jpg"]);
  await album.reachesBen(cy);
  // Both phones must have stopped giving Ben the drives before he is asked; the lists alone do not say so.
  function stoppedGiving(): string {
    return [
      reopensFor(ada, { identity: benId }) > adaBefore,
      reopensFor(cy, { identity: benId }) > cyBefore,
    ].join();
  }
  await eventually(
    () => Promise.resolve(stoppedGiving()),
    (r) => r === "true,true",
    "Ada and Cy to stop giving Ben the album",
    60_000,
  );

  for (const path of [two.photo, two.thumb]) expect(await ask(adasOnBen, path)).toBe("timedOut");
  for (const path of [cys.photo, cys.thumb]) expect(await ask(cysOnBen, path)).toBe("timedOut");
  // What he opened before stays on his phone.
  for (const path of [one.photo, one.thumb]) expect(await ask(adasOnBen, path)).toBe("here");
  // Who stays still gets everything.
  expect(await ask(adasOnCy, one.photo)).toBe("here");
}, 120_000);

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

it("a removed phone still lists its own photo when the lists it was getting stopped partway", async () => {
  const { ben } = await removedWhileCyIsOff();
  const { timeoutMs } = REFUSED;
  const late = new Promise<string[]>((resolve) =>
    setTimeout(() => resolve(["no answer"]), timeoutMs),
  );
  expect(await Promise.race([namesOn(ben), late])).toContain("ben.jpg");
}, 120_000);
