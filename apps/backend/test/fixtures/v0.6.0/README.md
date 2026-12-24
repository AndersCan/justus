# Data written by v0.6.0

The data directories (`justus.json` and `corestore/`) of Ada, Ben and Cy, who share the album "Trip" with one
tiny photo each, as Justus 0.6.0 left them. Names and keys were made for this and belong to nobody.
`../../p2p-old-data.e2e.test.ts` starts them with the present code.

- `normal-*`: everybody is in the album.
- `deleted-*`: Ada deleted the album while Cy was off. Ben has heard, Cy has not.
- `removed-*`: Ada removed Ben while Ben was off. Cy has heard, Ben has not.
- `left-*`: Cy left while Ada was off.

## How they were made

1. Check out the tag `v0.6.0` and install its dependencies.
2. Copy `test/p2p-old-drives.helpers.ts` of this folder's commit and the script below into its `apps/backend/test/`,
   the script as `make-data.e2e.test.ts`.
3. In `apps/backend`: `OLD_DATA_OUT=<folder> npx vp test run test/make-data.e2e.test.ts`.

Two files are left out: `corestore/CORESTORE`, which binds a store to the disk it was made on and is written
again when missing, and RocksDB's `LOG`, which holds paths and the name of the computer.

```ts
/** Run in a checkout of the tag v0.6.0: writes the packed data directories of this folder. */
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { it } from "vite-plus/test";
import { eventually, realNet } from "./real-peers.ts";
import type { Peer } from "./p2p-scenarios.ts";
import { addPhoto, letIn, ok } from "./p2p-old-drives.helpers.ts";

const OUT = process.env.OLD_DATA_OUT!;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function sees(peer: Peer, names: string[]) {
  await eventually(
    () => peer.store.list({ all: true }),
    (photos) => names.every((name) => photos.some((photo) => photo.name === name)),
    `${peer.name} sees ${names.join()}`,
    60_000,
  );
}

async function trip() {
  const net = await realNet();
  const ada = await net.peer("Ada");
  const { folder } = await ok<any>(ada.store.createFolder("Trip"));
  await addPhoto(ada, folder.id, "ada.jpg", 10);
  const people: Peer[] = [];
  const keys: string[] = [];
  for (const name of ["Ben", "Cy"]) {
    const peer = await net.peer(name);
    keys.push(await letIn(ada, peer, folder.id, folder.invite.code));
    await eventually(
      () => peer.store.folders(),
      ({ folders }) => folders[0]?.role === "member" && !folders[0].pending,
      `${name} is in`,
      60_000,
    );
    const [mine] = (await peer.store.folders()).folders;
    await addPhoto(peer, mine.id, `${name.toLowerCase()}.jpg`, 40 + 20 * people.length);
    people.push(peer);
  }
  const [ben, cy] = people;
  for (const peer of [ada, ben, cy]) await sees(peer, ["ada.jpg", "ben.jpg", "cy.jpg"]);
  await pause(5_000);
  return { net, ada, ben, cy, folder, benKey: keys[0] };
}

function pack(state: string, peers: Peer[]) {
  mkdirSync(OUT, { recursive: true });
  for (const { name, storageDir } of peers) {
    execFileSync("tar", [
      "--sort=name",
      "--mtime=@0",
      "--owner=0",
      "--group=0",
      "--numeric-owner",
      "--exclude=CORESTORE",
      "--exclude=LOG",
      "-czf",
      join(OUT, `${state}-${name.toLowerCase()}.tar.gz`),
      "-C",
      storageDir,
      "justus.json",
      "corestore",
    ]);
  }
}

it("normal", { timeout: 300_000 }, async () => {
  const { net, ada, ben, cy } = await trip();
  for (const peer of [ada, ben, cy]) await peer.stop();
  pack("normal", [ada, ben, cy]);
  await net.destroy();
});

it("deleted while Cy was off", { timeout: 300_000 }, async () => {
  const { net, ada, ben, cy, folder } = await trip();
  await cy.stop();
  await ok(ada.store.deleteAlbum(folder.id));
  await eventually(
    () => ben.store.folders(),
    ({ folders }) => folders.length === 0,
    "Ben heard",
    60_000,
  );
  await pause(5_000);
  await ada.stop();
  await ben.stop();
  pack("deleted", [ada, ben, cy]);
  await net.destroy();
});

it("Ben removed while he was off", { timeout: 300_000 }, async () => {
  const { net, ada, ben, cy, folder, benKey } = await trip();
  await ben.stop();
  await ok(ada.store.removeMember(folder.id, benKey));
  await eventually(
    () => cy.store.folders(),
    ({ folders }) => folders[0]?.shareKey !== folder.shareKey,
    "Cy follows",
    60_000,
  );
  await sees(cy, ["ada.jpg", "cy.jpg"]);
  await pause(8_000);
  await ada.stop();
  await cy.stop();
  pack("removed", [ada, ben, cy]);
  await net.destroy();
});

it("Cy left while Ada was off", { timeout: 300_000 }, async () => {
  const { net, ada, ben, cy } = await trip();
  await ada.stop();
  const [mine] = (await cy.store.folders()).folders;
  await ok(cy.store.leaveAlbum(mine.id));
  await pause(5_000);
  await ben.stop();
  await cy.stop();
  pack("left", [ada, ben, cy]);
  await net.destroy();
});
```
