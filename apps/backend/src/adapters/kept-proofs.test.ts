import Corestore from "corestore";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import { keepProofs } from "./kept-proofs";

const cleanups: (() => unknown)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function phone(): Promise<any> {
  const dir = mkdtempSync(join(tmpdir(), "justus-proofs-"));
  const store: any = new Corestore(dir);
  keepProofs(store);
  await store.ready();
  cleanups.push(
    () => rmSync(dir, { recursive: true }),
    () => store.close(),
  );
  return store;
}

function connect(ada: any, ben: any): () => void {
  const [ours, theirs] = [ada.replicate(true), ben.replicate(false)];
  for (const stream of [ours, theirs]) stream.on("error", () => {});
  ours.pipe(theirs).pipe(ours);
  return () => {
    ours.destroy();
    theirs.destroy();
  };
}

const LATER = 3;

it.each([2, 3, 4, 5, 6, 7, 8, 9, 10])(
  "a phone that went off with %i blocks gets what is added after the blocks around its end were cleared",
  async (had) => {
    const [ada, ben] = [await phone(), await phone()];
    const adas = ada.get({ name: "photos" });
    await adas.ready();
    for (let block = 0; block < had; block++) await adas.append(`old ${block}`);
    const bens = ben.get({ key: adas.key });
    const goOff = connect(ada, ben);
    await bens.get(had - 1);
    goOff();

    for (let block = 0; block < LATER; block++) await adas.append(`later ${block}`);
    await adas.clear(0, had + LATER);
    await adas.append("newest");
    expect(await adas.has(0)).toBe(false);

    connect(ada, ben);
    expect(String(await bens.get(had + LATER, { timeout: 3_000 }))).toBe("newest");
  },
);

it("still drops the tree nodes of a truncated core, also when a clear waits for the same lock", async () => {
  const store = await phone();
  const core = store.get({ name: "photos" });
  await core.ready();
  for (let block = 0; block < 8; block++) await core.append(`old ${block}`);
  await Promise.all([core.truncate(4), core.clear(0, 2)]);
  await core.append("new");
  expect(core.length).toBe(5);
  expect(String(await core.get(4))).toBe("new");
  expect(await core.has(1)).toBe(false);
  const reader = await phone();
  connect(store, reader);
  const copy = reader.get({ key: core.key });
  expect(String(await copy.get(4, { timeout: 3_000 }))).toBe("new");
});
