import { describe, expect, it } from "vite-plus/test";
import { createPhotoStore } from "./photo-store.ts";
import { createPhotosPlugin } from "./photos-plugin.ts";
import { FakeLoopbackServer, fakeStoreDeps } from "../test/fakes/fake-store-deps.ts";

/** The arguments the store's `respond` gets for one `photos.respond` message. */
async function passedOn(args: Record<string, unknown>): Promise<unknown[]> {
  const store = createPhotoStore(fakeStoreDeps({ server: new FakeLoopbackServer() }));
  await store.ready();
  const calls: unknown[][] = [];
  const respond: typeof store.respond = (...passed) => {
    calls.push(passed);
    return Promise.resolve([null, { ok: true }]);
  };
  const plugin = createPhotosPlugin({ store: { ...store, respond } });
  await plugin.runtimes?.bare?.invoke?.("photos.respond", args, {
    runtime: "bare",
    payload: new Uint8Array(),
  });
  await store.close();
  return calls.flat();
}

describe("photos.respond", () => {
  it("passes on the identity the row showed", async () => {
    const args = { folderId: "f", requesterKey: "k", approve: true, role: "member", askedBy: "i" };
    expect(await passedOn(args)).toEqual(["f", "k", true, "member", { askedBy: "i" }]);
  });

  it("marks a missing identity as missing, so the store checks it", async () => {
    const args = { folderId: "f", requesterKey: "k", approve: true, role: "member" };
    expect(await passedOn(args)).toEqual(["f", "k", true, "member", { askedBy: undefined }]);
  });
});
