/** The removed person's phone goes on answering its own page. Real Corestore and Hyperswarm. */
import { afterEach, beforeEach, expect, it } from "vite-plus/test";
import { type Net, sharedAlbum } from "./p2p-scenarios.ts";
import { realNet } from "./real-peers.ts";
import { joinAlbum, keyOf } from "./video-album.ts";

let net: Net & { destroy(): Promise<unknown> };
beforeEach(async () => {
  net = await realNet();
});
afterEach(() => net.destroy());

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

it("answers every question asked while the Remove cuts its connections", async () => {
  const { admin, joiner, folderId } = await sharedAlbum(net);
  await joinAlbum({ net, admin, name: "Cy" });
  for (const id of [1, 2, 3]) {
    const [failed] = await admin.store.addBytes(`${id}.jpg`, new Uint8Array([id]));
    expect(failed).toBeNull();
  }
  expect((await joiner.store.addBytes("own.jpg", new Uint8Array([9])))[0]).toBeNull();
  // The album had one photo already.
  await expect.poll(async () => (await joiner.store.list()).length, { timeout: 10_000 }).toBe(5);
  const key = await keyOf(admin, joiner.name);
  // Until everybody has everything: the Remove is then the only change that comes.
  await pause(1_500);
  const waiting = new Set<string>();
  let count = 0;
  function ask(name: "list" | "status"): void {
    const question = `${name} ${count++}`;
    waiting.add(question);
    const answer = name === "list" ? joiner.store.list({ all: true }) : joiner.store.status();
    void answer.finally(() => waiting.delete(question)).catch(() => {});
  }
  const asking = setInterval(() => {
    ask("list");
    ask("status");
  }, 8);

  await pause(100);
  expect((await admin.store.removeMember(folderId, key))[0]).toBeFalsy();
  await pause(1_500);
  clearInterval(asking);
  await expect.poll(() => [...waiting], { timeout: 15_000 }).toEqual([]);
}, 60_000);
