// @vitest-environment happy-dom
import type { Photo } from "@justus/core";
import { render } from "lit-html";
import { expect, test, vi } from "vite-plus/test";
import { folders } from "../machines/folders-machine";
import { gallery, galleryActor } from "../machines/gallery-machine";
import { albumGridView, galleryView } from "./gallery";

const hoisted = vi.hoisted(() => ({ gateway: { list: vi.fn(), folders: vi.fn() } }));
vi.mock("../gateway", () => ({ gateway: hoisted.gateway }));

interface PhotoFacts {
  mine: boolean;
  here: boolean;
}

function photo(id: string, { mine, here }: PhotoFacts) {
  const facts = { url: `blob:${id}`, name: id, mime: "image/jpeg", size: 1, addedAt: 1 };
  const holders = { kind: "inAlbum", here, others: [], quiet: [], previews: [], waiting: [] };
  const member = { key: "m", name: "M" };
  return { id, ...facts, folderId: "trip", mine, member, holders } as unknown as Photo;
}

const trip = { id: "trip", name: "Trip", role: "reader", members: 2 };

function albumsAre(album: object) {
  hoisted.gateway.folders.mockResolvedValue([
    null,
    { folders: [album], archived: [], activeFolderId: "trip" },
  ]);
  folders.refresh();
}

test("once removed, only the person's own photos and those here in full show, before a new list comes", async () => {
  const photos = [
    photo("own", { mine: true, here: true }),
    photo("opened", { mine: false, here: true }),
    photo("small", { mine: false, here: false }),
  ];
  hoisted.gateway.list.mockResolvedValue([null, { photos }]);
  const [album, grid] = [document.createElement("div"), document.createElement("div")];
  render(galleryView({ kind: "album", id: "trip" }), album);
  render(albumGridView(), grid);
  const tiles = () =>
    [...album.querySelectorAll<HTMLElement>("[data-photo-tile]")].map((t) => t.dataset.photoTile);
  const count = () => grid.querySelector("[data-album-items]")?.textContent;
  gallery.load();
  albumsAre(trip);
  await vi.waitFor(() => expect(tiles()).toHaveLength(3));
  expect(count()).toContain("3 photos");

  albumsAre({ ...trip, notice: { kind: "removed" } });
  await vi.waitFor(() => expect(count()).toContain("2 photos"));
  expect(tiles()).toEqual(["trip/own", "trip/opened"]);
  expect(galleryActor.snapshot().context.photos).toHaveLength(3);
});
