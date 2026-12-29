/** A Collaborator stays one after a start while the Admin's lists cannot be read. */
import { expect, it } from "vite-plus/test";
import { doraInAdasAlbum, type Phone, turnOff, turnOn } from "./fakes/limited-phone.ts";

const MEMBERS = "/members.json";

async function roleOn(phone: Phone): Promise<string | undefined> {
  return (await phone.store.folders()).folders[0]?.role;
}

it.each([
  { what: "the list did not arrive", reach: { unread: new Set([MEMBERS]) } },
  {
    what: "only the list from before the accept is here",
    reach: { old: new Map([[MEMBERS, JSON.stringify({ version: 1, members: {} })]]) },
  },
])(
  "a Collaborator can still add photos after a start when $what",
  async ({ reach }) => {
    const { ada, dora } = await doraInAdasAlbum();
    await expect.poll(() => roleOn(dora)).toBe("member");
    await Promise.all([turnOff(ada), turnOff(dora)]);
    const back = await turnOn(dora, { devices: true, ...reach });
    expect(await roleOn(back)).toBe("member");
    await back.store.close();
  },
  30_000,
);

it("a Collaborator who was made a Viewer while they were off is one after a start", async () => {
  const { ada, dora, id, doraKey } = await doraInAdasAlbum();
  await expect.poll(() => roleOn(dora)).toBe("member");
  await turnOff(dora);
  expect((await ada.store.makeViewer(id, doraKey))[0]).toBeNull();
  const back = await turnOn(dora, { devices: true });
  await expect.poll(() => roleOn(back), { timeout: 10_000 }).toBe("reader");
  await Promise.all([ada, back].map(({ store }) => store.close()));
}, 30_000);
