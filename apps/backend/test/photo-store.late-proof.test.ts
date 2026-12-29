/** The proof whose phone is on a connection can take long, while the connection stays open. */
import { afterEach, expect, it, vi } from "vite-plus/test";
import { benAsksAda, DECLINED, sleep, until } from "./fakes/unproven-phone.ts";

/** Longer than one round of looks at the proof. */
const ROUND_MS = 10_000;

afterEach(() => {
  vi.useRealTimers();
});

it("hears what was said before a proof that comes late, on the same connection", async () => {
  const scene = await benAsksAda();
  const phone = await scene.connects(scene.ada.identity);
  expect(phone.say(DECLINED)).toBe(true);
  await sleep(ROUND_MS);
  expect(scene.told("declined")).toBe(0);

  await scene.ada.names(phone.peerKey);
  await until(() => scene.told("declined") === 1, { what: "the answer to count" });
  expect(phone.isClosed()).toBe(false);
  await phone.close();
  await scene.ben.close();
}, 40_000);

it("closes the connection of a stranger who never proves whose phone it is, and keeps nothing it said", async () => {
  const scene = await benAsksAda();
  const phone = await scene.connects("d".repeat(64));
  vi.useFakeTimers();
  expect(phone.say(DECLINED)).toBe(true);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(phone.isClosed()).toBe(false);
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(phone.isClosed()).toBe(true);
  vi.useRealTimers();
  expect(scene.logged("answer.unproven")).toBe(1);
  expect(scene.told("declined")).toBe(0);
  await scene.ben.close();
}, 40_000);
