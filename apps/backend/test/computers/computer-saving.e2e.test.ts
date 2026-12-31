/** Real phones: what both screens can say while a computer is added, from the code that shows until all is saved. */
import { afterEach, expect, it } from "vite-plus/test";
import type { ComputerCodes } from "../../src/devices/computer-code.ts";
import type { Peer } from "../p2p-scenarios.ts";
import { type Net, realNet } from "../real-peers.ts";

type ComputersSummary = ReturnType<ComputerCodes["read"]>;

const WAIT = { timeout: 60_000, interval: 50 };
const PHOTOS = 6;

const nets: Net[] = [];
afterEach(async () => {
  await Promise.all(nets.splice(0).map((net) => net.destroy()));
});

/** What the page of a computer goes by. */
function onComputer(summary: ComputersSummary): string {
  const { code, owner, saving } = summary;
  if (owner === undefined) {
    if (code === undefined) return "nothing";
    return code.isFound ? "found" : "code";
  }
  if (saving === undefined || saving.photos === 0) return "added";
  return saving.photosLeft + saving.albumsLeft > 0 ? "saving" : "done";
}

/** What the sheet and the row of a phone go by. */
function onPhone(summary: ComputersSummary): string {
  const { adding, computers } = summary;
  if (adding?.state === "reaching") return adding.isFound ? "found" : "looking";
  const [computer] = computers;
  if (computer?.saves === undefined) return "nothing";
  const { photosLeft, albumsLeft } = computer.saves;
  if (albumsLeft > 0) return "added";
  return photosLeft > 0 ? "saving" : "done";
}

/** Each thing the device could show, in order, noted whenever it tells its page that something changed. */
async function stagesOf(device: Peer, stageOf: (summary: ComputersSummary) => string) {
  const computers = await device.store.computers();
  const stages: string[] = [];
  function note(): void {
    const stage = stageOf(computers.read());
    if (stages.at(-1) !== stage) stages.push(stage);
  }
  const { changes } = device;
  changes.push = (...change) => {
    note();
    return Array.prototype.push.apply(changes, change);
  };
  return { computers, stages, note };
}

it("says code, found, added, saving and done in that order, on both", async () => {
  const net = await realNet();
  nets.push(net);
  const ada = await net.peer("Ada", undefined, { kbitPerSecond: 8_000 });
  const [failed] = await ada.store.createFolder("Garden");
  expect(failed).toBeNull();
  for (let index = 0; index < PHOTOS; index += 1) {
    const [error] = await ada.store.addBytes(
      `${index}.jpg`,
      new Uint8Array(400_000).fill(index + 1),
    );
    expect(error).toBeNull();
  }
  const mac = await net.peer("Mac", undefined, { isUnmetered: true });
  const phone = await stagesOf(ada, onPhone);
  const computer = await stagesOf(mac, onComputer);

  expect(computer.computers.showCode()).toBeUndefined();
  const { code } = computer.computers.read();
  if (!code) throw new Error("the computer shows no code");
  const { secret, computer: identity, name } = code;
  expect(phone.computers.add({ secret, computer: identity, name })).toBeUndefined();

  // The page asks each second while it shows; here more often.
  const saved = new Set<number>();
  let sent = 0;
  await expect
    .poll(() => {
      computer.note();
      const { saving } = computer.computers.read();
      if (saving) saved.add(saving.photos - saving.photosLeft);
      sent = Math.max(sent, phone.computers.read().computers[0]?.sentBytes ?? 0);
      return [computer.stages.at(-1), phone.stages.at(-1)];
    }, WAIT)
    .toEqual(["done", "done"]);

  expect(computer.stages).toEqual(["code", "found", "added", "saving", "done"]);
  expect(phone.stages).toEqual(["looking", "found", "added", "saving", "done"]);
  expect(computer.computers.read().saving).toEqual({
    albums: 1,
    albumsLeft: 0,
    photos: PHOTOS,
    photosLeft: 0,
    isPhoneConnected: true,
  });
  expect(saved.size, "the bar moved between nothing and all").toBeGreaterThan(2);
  expect(sent).toBeGreaterThan(PHOTOS * 400_000);

  // New photos bring the bar back.
  expect((await ada.store.addBytes("new.jpg", new Uint8Array(400_000).fill(99)))[0]).toBeNull();
  await expect
    .poll(() => {
      computer.note();
      return computer.computers.read().saving?.photos;
    }, WAIT)
    .toBe(PHOTOS + 1);
  await expect
    .poll(() => {
      computer.note();
      return computer.stages.slice(-2);
    }, WAIT)
    .toEqual(["saving", "done"]);
}, 180_000);
