import { describe, expect, it } from "vite-plus/test";
import { createPhotoStore } from "./photo-store.ts";
import { createPhotosPlugin } from "./photos-plugin.ts";
import { FakeLoopbackServer, fakeStoreDeps } from "../test/fakes/fake-store-deps.ts";

interface Sent {
  event: "photos.respond" | "photos.setSharing";
  args: Record<string, unknown>;
}

/** The arguments the store gets for one message, and the answer to it. */
async function send({ event, args }: Sent) {
  const store = createPhotoStore(fakeStoreDeps({ server: new FakeLoopbackServer() }));
  await store.ready();
  const calls: unknown[][] = [];
  const respond: typeof store.respond = (...passed) => {
    calls.push(passed);
    return Promise.resolve([null, { ok: true }]);
  };
  const setSharing: typeof store.setSharing = (...passed) => {
    calls.push(passed);
    return Promise.resolve([null, { ok: true }]);
  };
  const plugin = createPhotosPlugin({ store: { ...store, respond, setSharing } });
  const answer = await plugin.runtimes?.bare?.invoke?.(event, args, {
    runtime: "bare",
    payload: new Uint8Array(),
  });
  await store.close();
  return { passed: calls.flat(), answer };
}

async function passedOn(args: Record<string, unknown>): Promise<unknown[]> {
  return (await send({ event: "photos.respond", args })).passed;
}

const REFUSED = [expect.objectContaining({ code: "PLUGIN_ERROR" }), null];

describe("photos.respond", () => {
  it("passes on the identity the row showed", async () => {
    const args = { folderId: "f", requesterKey: "k", approve: true, role: "member", askedBy: "i" };
    expect(await passedOn(args)).toEqual(["f", "k", true, "member", { askedBy: "i" }]);
  });

  it("marks a missing identity as missing, so the store checks it", async () => {
    const args = { folderId: "f", requesterKey: "k", approve: true, role: "member" };
    expect(await passedOn(args)).toEqual(["f", "k", true, "member", { askedBy: undefined }]);
  });

  it.each([true, false])("passes on isSharingOff %s", async (isSharingOff) => {
    const args = { folderId: "f", requesterKey: "k", approve: true, role: "member", isSharingOff };
    expect(await passedOn(args)).toEqual(["f", "k", true, "member", { isSharingOff }]);
  });

  it.each([null, 0, 1, "true", "", {}])("refuses isSharingOff %j", async (isSharingOff) => {
    const args = { folderId: "f", requesterKey: "k", approve: true, isSharingOff };
    const sent = await send({ event: "photos.respond", args });
    expect(sent).toEqual({ passed: [], answer: REFUSED });
  });
});

describe("photos.setSharing", () => {
  it.each([true, false])("passes on isOn %s", async (isOn) => {
    const args = { folderId: "f", memberKey: "k", isOn };
    expect((await send({ event: "photos.setSharing", args })).passed).toEqual([args]);
  });

  it.each([undefined, null, 1, "true"])("refuses isOn %j", async (isOn) => {
    const sent = await send({
      event: "photos.setSharing",
      args: { folderId: "f", memberKey: "k", isOn },
    });
    expect(sent).toEqual({ passed: [], answer: REFUSED });
  });
});
