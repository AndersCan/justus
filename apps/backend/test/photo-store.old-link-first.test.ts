/** Somebody removed opens the old link first, which the Admin's phone shows to nobody, and then a new one. */
import { expect, it } from "vite-plus/test";
import { askThroughNewLink, doraInAdasAlbum, expectRemoved } from "./fakes/limited-phone.ts";

const HOUR_MS = 3_600_000;

it.each([
  { name: "with the album still on their phone", isDeleted: false },
  { name: "after they deleted the album", isDeleted: true },
])(
  "the new link reaches the Admin $name",
  async ({ isDeleted }) => {
    const { ada, dora, id, doraKey } = await doraInAdasAlbum();
    const linkEnd = Date.now() + HOUR_MS;
    expect((await ada.store.saveInviteLink(id, linkEnd))[0]).toBeNull();
    const code = (await ada.store.folders()).folders[0]?.invite?.code ?? "";
    const owner = ada.store.identity() ?? "";
    expect((await ada.store.removeMember(id, doraKey))[0]).toBeNull();
    await expectRemoved(dora);
    if (isDeleted) {
      const [album] = (await dora.store.folders()).folders;
      expect((await dora.store.leaveAlbum(album?.id ?? ""))[0]).toBeNull();
    }
    await dora.store.ask({ code, owner, linkEnd });

    await askThroughNewLink(dora, { admin: ada, albumId: id });

    const asks = async () => (await ada.store.requests()).requests.length;
    await expect.poll(asks, { timeout: 8_000 }).toBe(1);
    await Promise.all([ada, dora].map((each) => each.store.close()));
  },
  30_000,
);
