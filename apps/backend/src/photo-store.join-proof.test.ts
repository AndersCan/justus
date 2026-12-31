/** A yes that names an asker other than the one the Admin sees is cancelled and seats nobody. */
import { expect, it } from "vite-plus/test";
import { createPhotoStore } from "./photo-store.ts";
import { createFakeHub } from "../test/fakes/fake-world.ts";
import { fakeStoreDeps } from "../test/fakes/fake-store-deps.ts";

interface DeviceOptions {
  hub?: ReturnType<typeof createFakeHub>;
}

function device(name: string, options: DeviceOptions = {}) {
  const deps = fakeStoreDeps({ hub: options.hub ?? createFakeHub(), deviceName: name });
  return { deps, store: createPhotoStore(deps) };
}

it("a yes naming an asker other than the one shown is cancelled and seats nobody", async () => {
  const admin = device("Nils");
  await admin.store.ready();
  const created = await admin.store.createFolder("Hytta");
  const album = created[1]?.folder;
  if (!album) throw new Error("the album was not created");
  const maya = device("Maya", { hub: admin.deps.hub });
  await maya.store.ready();
  const code = (await admin.store.folders()).folders.find((f) => f.id === album.id)?.invite?.code;
  if (!code) throw new Error("the album has no invite");
  const owner = admin.store.debugState().identityDrive;
  if (typeof owner !== "string") throw new Error("the admin has no identity drive");
  expect((await maya.store.ask({ code, owner }))[0]).toBeNull();

  let requesterKey = "";
  await expect
    .poll(
      async () => {
        requesterKey = (await admin.store.requests()).requests[0]?.requesterKey ?? "";
        return requesterKey;
      },
      { timeout: 10_000 },
    )
    .not.toBe("");

  const someoneElse = "e".repeat(64);
  const [error] = await admin.store.respond(album.id, requesterKey, true, "member", {
    askedBy: someoneElse,
  });
  expect(error?.code).toBe("justus.photos/request-cancelled");
  expect((await maya.store.folders()).folders.some((f) => f.shareKey === album.shareKey)).toBe(
    false,
  );
  await Promise.all([admin, maya].map(({ store }) => store.close()));
}, 30_000);
