import { describe, expect, it } from "vite-plus/test";
import { join } from "node:path";
import { createPhotoStore } from "../src/photo-store.ts";
import { MAX_PEER_NAME, peerName } from "../src/membership/records.ts";
import { FakeLoopbackServer, fakeStoreDeps, restarted } from "./fakes/fake-store-deps.ts";

const code = "a".repeat(64);
const owner = "b".repeat(64);

function open(deps: ReturnType<typeof fakeStoreDeps>) {
  return createPhotoStore(deps);
}

describe("the album name from an invite link on a saved ask", () => {
  it("is saved and returned on the ask", async () => {
    const deps = fakeStoreDeps({ server: new FakeLoopbackServer() });
    const store = open(deps);
    await store.ready();
    const [err, out] = await store.ask({ code, owner, linkAlbum: "Holiday" });
    expect(err).toBeNull();
    expect(out?.ask.linkAlbum).toBe("Holiday");
    expect((await store.folders()).asks[0]?.linkAlbum).toBe("Holiday");
    await store.close();
  });

  it("is kept after a restart", async () => {
    const deps = fakeStoreDeps({ server: new FakeLoopbackServer() });
    const first = open(deps);
    await first.ready();
    await first.ask({ code, owner, linkAlbum: "Holiday" });
    await first.close();
    const second = open(restarted(deps));
    await second.ready();
    expect((await second.folders()).asks[0]?.linkAlbum).toBe("Holiday");
    await second.close();
  });

  it("is absent on an ask made without a name, so an old saved ask loads", async () => {
    const deps = fakeStoreDeps({ server: new FakeLoopbackServer() });
    const first = open(deps);
    await first.ready();
    await first.ask({ code, owner });
    await first.close();
    const second = open(restarted(deps));
    await second.ready();
    const ask = (await second.folders()).asks[0];
    expect(ask?.code).toBe(code);
    expect(ask?.linkAlbum).toBeUndefined();
    await second.close();
  });

  it("is cleaned and capped when the name is hostile", async () => {
    const deps = fakeStoreDeps({ server: new FakeLoopbackServer() });
    const store = open(deps);
    await store.ready();
    const hostile = `\u0000Hol\u0007iday ${"x".repeat(500)}`;
    const [, out] = await store.ask({ code, owner, linkAlbum: hostile });
    const name = out?.ask.linkAlbum ?? "";
    expect(name).toBe(peerName(hostile, ""));
    expect(name.length).toBeLessThanOrEqual(MAX_PEER_NAME);
    expect(name).not.toMatch(/[\u0000-\u001f]/);
    await store.close();
  });

  it("is stored empty as nothing when the name cleans to nothing", async () => {
    const deps = fakeStoreDeps({ server: new FakeLoopbackServer() });
    const store = open(deps);
    await store.ready();
    const [, out] = await store.ask({ code, owner, linkAlbum: "\u0000\u0007" });
    expect(out?.ask.linkAlbum).toBeUndefined();
    await store.close();
  });

  it("is kept when the same link is asked again", async () => {
    const deps = fakeStoreDeps({ server: new FakeLoopbackServer() });
    const store = open(deps);
    await store.ready();
    await store.ask({ code, owner, linkAlbum: "Holiday" });
    const [, again] = await store.ask({ code, owner });
    expect(again?.ask.linkAlbum).toBe("Holiday");
    await store.close();
  });

  it("is kept with the names the Admin's phone sent, also after a restart", async () => {
    const deps = fakeStoreDeps({ server: new FakeLoopbackServer() });
    const first = open(deps);
    await first.ready();
    await first.ask({ code, owner, linkAlbum: "Holiday" });
    await first.close();
    const saved = JSON.parse(deps.fs.readFileSync(join(deps.storageDir, "justus.json"), "utf8"));
    saved.asks[0].names = { album: "Trip", owner: "Admin" };
    deps.fs.writeFileSync(join(deps.storageDir, "justus.json"), JSON.stringify(saved));
    const second = open(restarted(deps));
    await second.ready();
    const ask = (await second.folders()).asks[0];
    expect(ask?.albumName).toBe("Trip");
    expect(ask?.linkAlbum).toBe("Holiday");
    await second.close();
  });

  it("is kept with the Admin's names after a decline and when asking again", async () => {
    const deps = fakeStoreDeps({ server: new FakeLoopbackServer() });
    const first = open(deps);
    await first.ready();
    await first.ask({ code, owner, linkAlbum: "Holiday" });
    await first.close();
    const saved = JSON.parse(deps.fs.readFileSync(join(deps.storageDir, "justus.json"), "utf8"));
    saved.asks[0].status = "declined";
    saved.asks[0].names = { album: "Trip", owner: "Admin" };
    deps.fs.writeFileSync(join(deps.storageDir, "justus.json"), JSON.stringify(saved));
    const second = open(restarted(deps));
    await second.ready();
    expect((await second.folders()).asks[0]?.linkAlbum).toBe("Holiday");
    const [, again] = await second.ask({ code, owner });
    expect(again?.ask.linkAlbum).toBe("Holiday");
    expect(again?.ask.albumName).toBe("Trip");
    expect(again?.ask.ownerName).toBe("Admin");
    await second.close();
  });

  it("a new link's name replaces the saved one on Ask again after a decline", async () => {
    const deps = fakeStoreDeps({ server: new FakeLoopbackServer() });
    const first = open(deps);
    await first.ready();
    await first.ask({ code, owner, linkAlbum: "Holiday" });
    await first.close();
    const saved = JSON.parse(deps.fs.readFileSync(join(deps.storageDir, "justus.json"), "utf8"));
    saved.asks[0].status = "declined";
    deps.fs.writeFileSync(join(deps.storageDir, "justus.json"), JSON.stringify(saved));
    const second = open(restarted(deps));
    await second.ready();
    const [, again] = await second.ask({ code, owner, linkAlbum: "Summer" });
    expect(again?.ask.linkAlbum).toBe("Summer");
    await second.close();
  });
});
