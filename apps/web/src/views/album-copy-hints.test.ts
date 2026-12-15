// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { html, render } from "lit-html";
import type { SyncStatus } from "@justus/core";
import { copy } from "../copy/copy";
import { people } from "../machines/people-machine";
import { requests } from "../machines/requests-machine";
import { friends, friendsActor } from "../machines/friends-machine";
import { statusSeen, syncActor } from "../machines/sync-machine";
import { gateway } from "../gateway";
import { albumView, requestIdentity } from "./album";

vi.mock("./toast", () => ({ toast: vi.fn() }));
vi.mock("./hand-over-sheet", () => ({ chooseNewAdmin: vi.fn() }));
vi.mock("./confirm", () => ({ confirmAction: vi.fn().mockResolvedValue(true) }));

vi.mock("../gateway", () => ({
  gateway: {
    friends: {
      list: vi.fn(async () => [null, { friends: [] }]),
      add: vi.fn(async (identity: string, name: string) => [null, { friend: { identity, name } }]),
    },
    folders: vi.fn(),
    restoreAlbum: vi.fn().mockResolvedValue([null, { ok: true }]),
    archiveAlbum: vi.fn().mockResolvedValue([null, { ok: true }]),
    requests: vi.fn().mockResolvedValue([null, { requests: [] }]),
    removeMember: vi.fn(),
    putAskAway: vi.fn().mockResolvedValue([null, { ok: true }]),
    saveInviteLink: vi.fn().mockResolvedValue([null, { ok: true }]),
    makeMember: vi.fn().mockResolvedValue([null, { ok: true }]),
    makeViewer: vi.fn().mockResolvedValue([null, { ok: true }]),
    takeBackOffer: vi.fn().mockResolvedValue([null, { ok: true }]),
    respond: vi.fn().mockResolvedValue([null, { ok: true }]),
    logs: { view: vi.fn(), clear: vi.fn() },
    media: { pickMany: vi.fn() },
    list: vi.fn().mockResolvedValue([null, { photos: [] }]),
    add: vi.fn(),
    upload: vi.fn(),
    remove: vi.fn(),
  },
}));

const status = {
  name: "Me",
  peers: 1,
  photos: 0,
  driveKey: "d",
  discoveryKey: "dk",
  members: [
    { key: "k0", name: "Me", admin: true, connected: true, color: 0 },
    { key: "k1", name: "Kim", admin: false, connected: true, identity: "i1", color: 1 },
  ],
  folder: { id: "f1", name: "Trip", role: "creator", shareKey: "s", driveKey: "d", members: 2 },
} as unknown as SyncStatus;

const ask = (requesterKey: string, checkCode: string) => ({
  declinedEarlier: undefined as boolean | undefined,
  removedEarlier: undefined as unknown,
  requesterIdentity: undefined as string | undefined,
  folderId: "f1",
  folderName: "Trip",
  requesterKey,
  requesterName: "Ben",
  shareKey: "s",
  requestedAt: Date.now(),
  viaInvite: true,
  checkCode,
});

async function show(list: ReturnType<typeof ask>[]) {
  vi.mocked(gateway.requests).mockResolvedValue([null, { requests: list }] as never);
  syncActor.send(statusSeen.create({ status }));
  people.open();
  requests.refresh();
  const host = document.createElement("div");
  render(albumView("f1"), host);
  await vi.waitFor(() => expect(host.textContent).toContain("wants to join"));
  return host;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("album join request copy hints", () => {
  test("the check line tells the Admin to match the words on the asker's phone", async () => {
    const host = await show([ask("a", "maple river stone")]);
    const row = host.querySelector<HTMLElement>('li[data-motion-key^="request:"]')!;
    const check = row.querySelector('[data-copy-id="album.same_words_on_phone"]');
    expect(check?.textContent).toBe(copy("album.same_words_on_phone", { name: "Ben" }));
    expect(check?.textContent).toBe("Check the words match on Ben's phone. If not, decline.");
  });

  test("the name is followed by a space before wants to join", () => {
    const host = document.createElement("div");
    const row = { name: "Ben", friend: false, requesterName: "Ben" } as never;
    render(requestIdentity(row, html`wants to join Trip`), host);
    expect(host.querySelector("p")?.textContent).toMatch(/Ben\s+wants to join Trip/);
    const name = host.querySelector(".font-semibold");
    expect(name?.nextSibling?.textContent ?? "").toMatch(/^\s+$/);
  });

  test("with words and no name clash the card asks the Admin to ask for the words, after the check sentence", async () => {
    const host = await show([ask("a", "maple river stone")]);
    const row = host.querySelector<HTMLElement>('li[data-motion-key^="request:"]');
    const hint = row?.querySelector('[data-copy-id="album.ask_for_the_words"]');
    expect({ hint: hint?.textContent, paragraph: hint?.closest("p")?.textContent }).toEqual({
      hint: "Unsure this is Ben? Ask them for the three words.",
      paragraph: `${copy("album.same_words_on_phone", { name: "Ben" })} ${copy("album.ask_for_the_words", { name: "Ben" })}`,
    });
    expect(copy("album.ask_for_the_words", { name: "Ben" })).toBe(
      "Unsure this is Ben? Ask them for the three words.",
    );
  });

  test("a name clash shows the friends warning and no ask for the words", async () => {
    friends.open({ identity: "id-ben", ownName: "Ben" });
    friends.add();
    friends.type("Dad");
    friends.save();
    await friendsActor.settled();
    const host = await show([
      { ...ask("b", "lamp ocean tiger"), requesterName: "Dad", requesterIdentity: "id-x" },
    ]);
    await vi.waitFor(() =>
      expect(
        host.querySelector('[data-copy-id="people.someone_not_in_your_friends"]'),
      ).not.toBeNull(),
    );
    const row = host.querySelector<HTMLElement>('li[data-motion-key^="request:"]');
    expect(row?.querySelector('[data-copy-id="album.ask_for_the_words"]')).toBeNull();
  });

  test("a request without three words shows no ask for the words", async () => {
    // An empty check code is how a request without three words arrives (checkSentence drops falsy codes).
    const host = await show([{ ...ask("c", "x"), checkCode: "" }]);
    const row = host.querySelector<HTMLElement>('li[data-motion-key^="request:"]');
    expect(row?.querySelector('[data-copy-id="album.ask_for_the_words"]')).toBeNull();
    expect(row?.querySelector('[data-copy-id="album.same_words_on_phone"]')).toBeNull();
  });
});
