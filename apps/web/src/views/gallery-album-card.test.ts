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
