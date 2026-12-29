# Data written by v1.4.0

The data directories (`justus.json` and `corestore/`) of Ada, Ben and Cy, who share the album "Trip" with one tiny
photo each, as Justus 1.4.0 left them. Names and keys were made for this and belong to nobody.
`../../p2p-v1-data.e2e.test.ts` and `../../p2p-half-synced.e2e.test.ts` start them with the present code.

- `normal-*`: Ada made the album with 1.4.0 and let Ben in.
- `moved-*`: the album was made with 0.5.0 (`plain-*` in `../v0.5.0`). Ada and Ben opened 1.4.0, which gave the album
  a key on new drives. Cy was off then, and opened 1.4.0 later, alone: her phone still has the old drives, and Ada's
  record names her in `moving`.
- `stranger-ada`: Ada's phone of `normal-*` in `../v0.6.0`, without anything of Ben's and Cy's drives, opened 1.4.0 and
  removed Ben. 1.4.0 could not tell who that was, so it ended the yes to both.

Made as `../v0.6.0/README.md` says, in a checkout of the tag `v1.4.0`: `normal` with its script and two people,
`moved` by starting the unpacked `plain-*` of Ada and Ben, waiting until both records have the same new `shareKey`
and an album key, then starting that of Cy with both others stopped.

`stranger-ada` is made by this script, saved there as `test/make-data.e2e.test.ts` and run with
`OLD_DATA_OUT=<folder> npx vp test run test/make-data.e2e.test.ts`:

```ts
/** Run in a checkout of the tag v1.4.0: writes `stranger-ada.tar.gz` of this folder. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Corestore from "corestore";
import Hyperdrive from "hyperdrive";
import { it } from "vite-plus/test";
import { ok } from "./p2p-old-drives.helpers.ts";
import { realNet } from "./real-peers.ts";

it("Ada removes Ben, and her phone has nothing of his drive nor of Cy's", async () => {
  const storageDir = mkdtempSync(join(tmpdir(), "justus-old-Ada-"));
  const before = new URL("fixtures/v0.6.0/normal-ada.tar.gz", import.meta.url).pathname;
  execFileSync("tar", ["-xzf", before, "-C", storageDir]);
  const [album] = JSON.parse(readFileSync(join(storageDir, "justus.json"), "utf8")).folders;
  const store = new Corestore(join(storageDir, "corestore"));
  const encryptionKey = Buffer.from(album.albumKeys[0].key, "hex");
  const open = async (key: string): Promise<any> => {
    const drive = new Hyperdrive(store.session(), Buffer.from(key, "hex"), { encryptionKey });
    await drive.ready();
    return drive;
  };
  const own = await open(album.shareKey);
  const { members } = JSON.parse(String(await own.get("/members.json")));
  const people = Object.values<{ key: string; name: string }>(members);
  for (const { key } of people) {
    const { core } = await open(key);
    await core.clear(0, core.length);
  }
  await store.close();

  const net = await realNet();
  const ada = await net.peer("Ada", storageDir);
  const benKey = people.find(({ name }) => name === "Ben")!.key;
  await ok(ada.store.removeMember(album.id, benKey));
  await new Promise((resolve) => setTimeout(resolve, 3_000));
  await ada.stop();
  const out = join(process.env.OLD_DATA_OUT!, "stranger-ada.tar.gz");
  const asIs = ["--sort=name", "--mtime=@0", "--owner=0", "--group=0", "--numeric-owner"];
  const leftOut = ["--exclude=CORESTORE", "--exclude=LOG"];
  const files = ["-C", storageDir, "justus.json", "corestore"];
  execFileSync("tar", [...asIs, ...leftOut, "-czf", out, ...files]);
  await net.destroy();
}, 60_000);
```
