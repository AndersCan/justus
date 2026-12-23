/**
 * Real hypercores, no app code. Two phones learn an owner's new length at about the
 * same time and one of them downloads the blocks. Once the owner is gone, the other
 * must still get them from there. A lost length announcement in hypercore 11.40.3 left
 * the late phone waiting, on up to one meeting in five depending on the machine, so many run here.
 */
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import Hypercore from "hypercore";
import { expect, it } from "vite-plus/test";
import { makeTmpDir } from "./tmp-dirs.ts";

const TRIOS = 10;
const MEETINGS_EACH = 30;
/** The bytes are one local connection away, so a read this slow is a stuck one. */
const STUCK_MS = 1_000;

interface Replicating {
  replicate(isInitiator: boolean): Duplex;
}

interface Ends {
  one: Replicating;
  other: Replicating;
}

/** Connects two cores; the returned function cuts the connection. */
function link(ends: Ends): () => void {
  const near = ends.one.replicate(true);
  const far = ends.other.replicate(false);
  // Cutting a connection ends both streams with an error; the reads are what is checked.
  near.on("error", () => {});
  far.on("error", () => {});
  near.pipe(far).pipe(near);
  return () => {
    near.destroy();
    far.destroy();
  };
}

/** An open core reserves about 75 MB of disk by default, 2 GB for all of them here. This makes it about 5 MB. */
function smallStorage(dir: string) {
  return Hypercore.defaultStorage(dir, { writeBufferSize: 1024 * 1024 });
}

type Core = InstanceType<typeof Hypercore>;

interface Phones {
  owner: Core;
  holder: Core;
  late: Core;
}

/** One meeting; true when the late phone got a block that only the holder still had. */
async function lateGetsBlock({ owner, holder, late }: Phones): Promise<boolean> {
  await owner.append(["0", "1", "2"]);
  const first = owner.length - 1;
  const cutOwner = [link({ one: owner, other: holder }), link({ one: owner, other: late })];
  const cutHolder = link({ one: holder, other: late });
  await Promise.all([holder.get(first), late.get(first)]);
  await sleep(20);

  const start = owner.length;
  await owner.append(["3", "4", "5", "6"]);
  await sleep(30);
  await holder.download({ start, end: start + 4 }).done();
  await sleep(30);
  for (const cut of cutOwner) cut();
  await sleep(10);

  const isRead = await late.get(start, { timeout: STUCK_MS }).then(
    () => true,
    () => false,
  );
  cutHolder();
  await sleep(10);
  return isRead;
}

/** Three phones that meet again and again; each meeting has new connections and new blocks. */
async function meetAgain(dir: string): Promise<boolean[]> {
  const owner = new Hypercore(smallStorage(join(dir, "owner")));
  await owner.ready();
  const holder = new Hypercore(smallStorage(join(dir, "holder")), owner.key);
  const late = new Hypercore(smallStorage(join(dir, "late")), owner.key);
  const results: boolean[] = [];
  for (let i = 0; i < MEETINGS_EACH; i++) {
    results.push(await lateGetsBlock({ owner, holder, late }));
  }
  await Promise.all([owner.close(), holder.close(), late.close()]);
  return results;
}

it("a block one phone holds reaches a late phone after its owner has gone", async () => {
  const root = makeTmpDir("late-peer-");
  const results = await Promise.all(
    Array.from({ length: TRIOS }, (_, i) => meetAgain(join(root, String(i)))),
  );
  expect(results.flat().filter((isRead) => !isRead)).toHaveLength(0);
}, 60_000);
