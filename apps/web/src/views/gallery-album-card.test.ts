// @vitest-environment happy-dom
import { render } from "lit-html";
import { expect, test, vi } from "vite-plus/test";
import { folders } from "../machines/folders-machine";
import { gallery } from "../machines/gallery-machine";
import { albumGridView } from "./gallery";

const hoisted = vi.hoisted(() => ({ gateway: { list: vi.fn(), folders: vi.fn() } }));
vi.mock("../gateway", () => ({ gateway: hoisted.gateway }));

const album = { id: "a", name: "Hytta", role: "reader", members: 2 };
const removed = { id: "b", name: "Lisbon trip", role: "reader", notice: { kind: "removed" } };

test("before the photo list arrives a card says nothing of how many photos there are", async () => {
  let arrive: (answer: unknown) => void = () => {};
  hoisted.gateway.list.mockReturnValueOnce(new Promise((done) => (arrive = done)));
  hoisted.gateway.folders.mockResolvedValue([
    null,
    { folders: [album], archived: [], activeFolderId: "a" },
  ]);
  const host = document.createElement("div");
  render(albumGridView(), host);
  folders.refresh();
  gallery.load();
  const card = await vi.waitUntil(() => host.querySelector('[data-album-card="a"]'));
  const said = () => ({ label: card.getAttribute("aria-label"), text: card.textContent?.trim() });
  expect(said()).toEqual({ label: "Hytta", text: "Hytta" });
  arrive([null, { photos: [] }]);
  await vi.waitFor(() => expect(said().label).toBe("Hytta, 0 photos"));
  expect(said().text).toContain("＋");
});

test("an empty album you were removed from has no plus sign on its card", async () => {
  hoisted.gateway.list.mockResolvedValue([null, { photos: [] }]);
  hoisted.gateway.folders.mockResolvedValue([
    null,
    { folders: [album, removed], archived: [], activeFolderId: "a" },
  ]);
  const host = document.createElement("div");
  render(albumGridView(), host);
  folders.refresh();
  gallery.load();
  await vi.waitFor(() => expect(host.querySelectorAll("[data-album-card]")).toHaveLength(2));
  expect(host.querySelector('[data-album-card="a"]')?.textContent).toContain("＋");
  expect(host.querySelector('[data-album-card="b"]')?.textContent).not.toContain("＋");
});

test.each([
  ["a video", { video: { codec: "h264", seconds: 2, width: 8, height: 8 } }, "1 video"],
  ["an original", { original: { mime: "image/heic", size: 9 } }, "1 photo"],
])("an album with only %s and no small picture has no plus sign", async (_what, kind, items) => {
  const item = {
    id: "p",
    url: "/full/p",
    name: "p",
    mime: "",
    size: 9,
    addedAt: 0,
    member: { key: "ben", name: "Ben" },
    folderId: "a",
    ...kind,
  };
  hoisted.gateway.list.mockResolvedValue([null, { photos: [item] }]);
  hoisted.gateway.folders.mockResolvedValue([
    null,
    { folders: [album], archived: [], activeFolderId: "a" },
  ]);
  const host = document.createElement("div");
  render(albumGridView(), host);
  folders.refresh();
  gallery.load();
  const card = await vi.waitUntil(() => host.querySelector('[data-album-card="a"]'));
  await vi.waitFor(() => expect(card.getAttribute("aria-label")).toBe(`Hytta, ${items}`));
  expect(host.querySelector("[data-album-cover]")).toBeNull();
  expect(card.textContent).not.toContain("＋");
});

test("a cover never asks for the whole file of somebody else", async () => {
  const photo = {
    id: "p",
    url: "/full/p",
    name: "p.jpg",
    mime: "image/jpeg",
    size: 1,
    addedAt: 0,
    member: { key: "ben", name: "Ben" },
    folderId: "a",
  };
  hoisted.gateway.list.mockResolvedValue([null, { photos: [photo] }]);
  const host = document.createElement("div");
  render(albumGridView(), host);
  gallery.load();
  await vi.waitFor(() => expect(host.querySelector("[data-album-cover]")).not.toBeNull());
  const cover = host.querySelector("[data-album-cover]");
  expect(cover?.getAttribute("src")).toBe("/full/p?for=grid");
});

test("an album that comes back to a new phone says so, not that it has no photos", async () => {
  const back = { ...album, id: "c", name: "Summer", keptForPerson: {} };
  hoisted.gateway.list.mockResolvedValue([null, { photos: [] }]);
  hoisted.gateway.folders.mockResolvedValue([
    null,
    { folders: [back], archived: [], activeFolderId: "c" },
  ]);
  const host = document.createElement("div");
  render(albumGridView(), host);
  folders.refresh();
  gallery.load();
  const card = await vi.waitUntil(() => host.querySelector('[data-album-card="c"]'));
  await vi.waitFor(() =>
    expect(card.getAttribute("aria-label")).toBe("Summer, Photos may still come"),
  );
  expect(card.querySelector("[data-album-items]")?.textContent).toContain("Photos may still come");
  expect(card.textContent).not.toMatch(/0 photos|＋/);
});

test("an empty album that is ending does not say photos may still come", async () => {
  const ending = {
    ...album,
    id: "d",
    name: "Winter",
    keptForPerson: { endsAt: Date.now() + 1000 },
  };
  hoisted.gateway.list.mockResolvedValue([null, { photos: [] }]);
  hoisted.gateway.folders.mockResolvedValue([
    null,
    { folders: [ending], archived: [], activeFolderId: "d" },
  ]);
  const host = document.createElement("div");
  render(albumGridView(), host);
  folders.refresh();
  gallery.load();
  const card = await vi.waitUntil(() => host.querySelector('[data-album-card="d"]'));
  await vi.waitFor(() => expect(card.getAttribute("aria-label")).toBe("Winter, 0 photos"));
  expect(card.querySelector("[data-album-items]")?.textContent?.trim()).toBe("0 photos · 2 people");
  expect(card.querySelector(".aspect-square")?.textContent?.trim()).toBe("");
});
