/** Over a real swarm: somebody whose phone took up a yes unheard is never put out by the old copy of their ask. */
import { cpSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vite-plus/test";
import type { Line } from "./p2p-scenarios.ts";
import { cutLine, eventually, type Net, realNet } from "./real-peers.ts";

type Peer = Awaited<ReturnType<Net["peer"]>>;

let net: Net;
beforeAll(async () => {
  net = await realNet();
}, 60_000);
afterAll(() => net.destroy(), 60_000);

const PATIENT = { timeout: 30_000 };

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function albumSavedIn(dir: string) {
  return JSON.parse(readFileSync(join(dir, "justus.json"), "utf8")).folders[0];
}

/** The phone's data as it is now, to start it from again later. */
async function copyOf(peer: Peer): Promise<string> {
  await peer.stop();
  const dir = `${peer.storageDir}-old`;
  cpSync(peer.storageDir, dir, { recursive: true });
  rmSync(join(dir, "corestore", "CORESTORE"), { force: true });
  return dir;
}

it("keeps a yes that was taken up while this phone could not hear of it", async () => {
  let [ada, eve] = [await net.peer("Ada"), await net.peer("Eve")];
  const eveId = eve.store.identity() ?? "";
  const [failed, created] = await ada.store.createFolder("Trip");
  if (failed) throw new Error(failed.message);
  const { id, invite } = created.folder;
  await eve.store.ask({ code: invite?.code ?? "", owner: ada.store.identity() ?? "" });
  const { requests } = await eventually(
    () => ada.store.requests(),
    (listed) => listed.requests.length === 1,
    "Eve's ask",
    30_000,
  );
  await eve.stop();
  const { requesterKey = "", requesterIdentity } = requests[0] ?? {};
  const options = { askedBy: requesterIdentity };
  expect((await ada.store.respond(id, requesterKey, true, "member", options))[0]).toBeNull();
  await wait(1_000);
  const before = await copyOf(ada);

  ada = await net.peer("Ada", ada.storageDir);
  eve = await net.peer("Eve", eve.storageDir);
  await expect.poll(async () => (await eve.store.folders()).folders.length, PATIENT).toBe(1);
  await expect.poll(async () => (await eve.store.folders()).asks.length, PATIENT).toBe(0);
  await wait(1_000);
  await Promise.all([eve.stop(), ada.stop()]);

  // This Ada still has the open ask, and does not know that Eve came in.
  ada = await net.peer("Ada", before, { isBlocked: (identity) => identity === eveId });
  await wait(1_000);
  expect(albumSavedIn(before).answers?.[eveId]).toBe("accepted");
  eve = await net.peer("Eve", eve.storageDir);
  const until = Date.now() + 10_000;
  while (Date.now() < until) {
    expect(albumSavedIn(before).answers?.[eveId]).toBe("accepted");
    await wait(50);
  }
  await Promise.all([eve.stop(), ada.stop()]);
  rmSync(before, { recursive: true, force: true });
}, 120_000);

it("does not take the copy it has for new when the other phone was cut off", async () => {
  const lines: Line[] = [];
  const ada = await net.peer("Ada");
  const eve = await net.peer("Eve", undefined, { onLine: (line) => lines.push(line) });
  await eve.store.ask({ code: "c".repeat(64), owner: ada.store.identity() ?? "" });
  const [failed, eves] = await ada.drives.open(eve.store.identity() ?? "", { timeoutMs: 30_000 });
  if (failed) throw failed;
  const peerKey = eve.network.peerKey();
  expect(await eves.updateFrom(peerKey, { timeoutMs: 15_000 })).toBe(true);
  for (const line of lines) cutLine(line);
  // What was on its way arrives first.
  await wait(500);
  expect(eves.stats().peers).toBe(1);
  expect(await eves.updateFrom(peerKey, { timeoutMs: 7_000 })).toBe(false);
  await Promise.all([eve.stop(), ada.stop()]);
}, 90_000);
