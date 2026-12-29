/** An album a person's computer gave to their new phone, and one it keeps for them, on fake devices. */
import { join } from "node:path";
import { expect, it, vi } from "vite-plus/test";
import { writeDeviceList } from "../../src/devices/device-texts.ts";
import {
  albumOnMac,
  albumsOn,
  bringBack,
  start,
  startAgain,
  stop,
  WAIT,
} from "../fakes/fake-devices.ts";
import { fakeStoreDeps, restarted } from "../fakes/fake-store-deps.ts";

const DAY = 24 * 60 * 60_000;

it("is only to look at on a new phone until the old one says yes, and then it can leave it for good", async () => {
  const { hub, ben, mac } = await albumOnMac();
  expect((await albumsOn(mac))[0]?.keptForPerson).toEqual({});
  const fresh = await start(fakeStoreDeps({ hub, deviceName: "Ben" }));
  await bringBack(fresh, { computer: mac });
  await expect.poll(async () => (await albumsOn(fresh)).length, WAIT).toBe(1);
  const [album] = await albumsOn(fresh);
  expect(album?.keptForPerson).toEqual({});
  const [tooSoon] = await fresh.store.leaveAlbum(album?.id ?? "", { isUnchecked: true });
  expect(tooSoon?.code).toBe("justus.photos/new-phone-cannot-delete-yet");
  // It makes a friend link of its own already.
  expect((await fresh.store.friendLinks()).link()).toBeDefined();
  expect((await ben.store.friendLinks()).link()).toBeDefined();

  const old = await ben.store.newPhoneCodes();
  await expect.poll(() => old.read().questions.length, WAIT).toBe(1);
  const phone = old.read().questions[0]?.phone ?? "";
  expect(await old.answer({ phone, isMine: true })).toBeUndefined();
  await expect.poll(async () => (await albumsOn(fresh))[0]?.keptForPerson, WAIT).toBeUndefined();
  expect((await ben.store.friendLinks()).link()).toBeUndefined();
  expect((await fresh.store.friendLinks()).link()).toBeDefined();

  const left = await fresh.store.leaveAlbum(album?.id ?? "", { isUnchecked: true });
  expect(left).toEqual([null, { ok: true }]);
  await expect.poll(async () => (await albumsOn(fresh)).length, WAIT).toBe(0);
  const again = await startAgain(fresh);
  await new Promise((done) => setTimeout(done, 1_500));
  expect(await albumsOn(again)).toEqual([]);
}, 60_000);

it("names a new phone that waits by its person, also when Justus runs on a computer there", async () => {
  const { hub, mac } = await albumOnMac();
  const deps = fakeStoreDeps({ hub, deviceName: "Ben", computerName: "Linux computer" });
  const fresh = await start(deps);
  await bringBack(fresh, { computer: mac });
  await expect.poll(async () => (await albumsOn(fresh))[0]?.keptForPerson, WAIT).toEqual({});
  const { members }: { members: { name: string }[] } = await fresh.store.status();
  expect(members.map(({ name }) => name)).not.toContain("Linux computer");
}, 60_000);

it("stays on the computer when the Admin deletes it while the phone's list lacks the computer", async () => {
  const { ada, ben, mac, id } = await albumOnMac();
  const person = ben.store.identity();
  if (person === undefined) throw new Error("the phone has no identity yet");
  await stop(mac);
  // The phone was put back from a copy older than the computer.
  const [error, list] = await writeDeviceList(
    (m: Uint8Array) => ben.deps.drives.signAsIdentity(m),
    {
      v: 1,
      person,
      from: person,
      counter: 100,
      computers: [],
      shutOut: [],
    },
  );
  if (error) throw error;
  await stop(ben);
  const file = join(mac.deps.storageDir, "devices.json");
  const saved: { people: { person: string; lists: unknown[] }[] } = JSON.parse(
    String(mac.deps.fs.readFileSync(file, "utf8")),
  );
  for (const each of saved.people) if (each.person === person) each.lists = [list];
  mac.deps.fs.writeFileSync(file, JSON.stringify(saved));

  expect((await ada.store.deleteAlbum(id))[0]).toBeNull();
  const again = await start(restarted(mac.deps));
  await expect
    .poll(async () => (await albumsOn(again)).map(({ notice }) => notice?.kind), WAIT)
    .toEqual(["removed"]);
}, 60_000);

it("keeps an album its person left when the computer's clock jumps ahead", async () => {
  const { ben, mac } = await albumOnMac();
  const [album] = await albumsOn(ben);
  expect((await ben.store.leaveAlbum(album?.id ?? "", { isUnchecked: true }))[0]).toBeNull();
  async function endOf(computer: typeof mac): Promise<number> {
    const [saved] = await albumsOn(computer);
    return saved?.keptForPerson?.endsAt ?? 0;
  }
  await expect.poll(() => endOf(mac), WAIT).toBeGreaterThan(Date.now());
  await stop(mac);
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(Date.now() + 60 * DAY);
    const again = await start(restarted(mac.deps));
    await expect.poll(() => endOf(again), WAIT).toBeGreaterThan(Date.now() + 28 * DAY);
  } finally {
    vi.useRealTimers();
  }
}, 60_000);
