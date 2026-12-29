/** A block holds for the new phone of the person who was blocked: it cannot ask to join under its own identity. */
import { afterEach, expect, it } from "vite-plus/test";
import {
  closeDevices,
  type Device,
  identityOf,
  lostPhone,
  savedText,
  settle,
  WAIT,
} from "../fakes/lost-phone.ts";

afterEach(closeDevices);

/** Who asks to join, as the Admin sees it. */
async function requestsAt({ store }: Device): Promise<string[]> {
  return (await store.requests()).requests.map(({ requesterName }) => requesterName);
}

it.each([{ isBlocked: true }, { isBlocked: false }])(
  "the new phone of somebody asks to join, blocked: $isBlocked",
  async ({ isBlocked }) => {
    const { ada, fresh, ben } = await lostPhone();
    const blocked = isBlocked ? identityOf(ada) : undefined;
    ben.deps.isBlocked = (identity) => identity === blocked;
    ben.store.blocksChanged();
    const [failed, created] = await ben.store.createFolder("Bens own");
    if (failed) throw failed;
    const code = created.folder.invite?.code ?? "";
    await fresh.store.ask({ code, owner: identityOf(ben) });
    function answered(): boolean {
      return savedText(ben).includes('"declined"');
    }
    if (isBlocked) {
      await expect.poll(async () => [await requestsAt(ben), answered()], WAIT).toEqual([[], true]);
      await settle();
    } else await expect.poll(async () => (await requestsAt(ben)).length, WAIT).toBe(1);
    expect((await requestsAt(ben)).length).toBe(isBlocked ? 0 : 1);
  },
  60_000,
);
