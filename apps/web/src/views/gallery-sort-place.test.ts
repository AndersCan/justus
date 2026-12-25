// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import { foldersActor } from "../machines/folders-machine";
import { galleryActor } from "../machines/gallery-machine";
import { galleryView } from "./gallery";

const holiday = { id: "f1", name: "Holiday", role: "creator", members: 1 };
const lent = { id: "f2", name: "Lent", role: "reader", members: 2 };

function photoIn(folderId: string) {
  return { id: `p-${folderId}`, name: "beach.jpg", folderId, url: "u", mine: false, addedAt: 0 };
}

const photos = [photoIn("f1"), photoIn("f2")];
function list() {
  return Promise.resolve([null, { photos }]);
}
vi.mock("../gateway", () => ({ gateway: { list: () => list() } }));

/** The page reads the album list from the machine; hand it these. */
function useAlbums(folders: object[]) {
  const { context, ...snapshot } = foldersActor.snapshot();
  vi.spyOn(foldersActor, "snapshot").mockReturnValue({
    ...snapshot,
    context: { ...context, folders },
  } as never);
}
function pageFor(scope: Parameters<typeof galleryView>[0]) {
  const host = document.createElement("div");
  document.body.append(host);
  render(galleryView(scope), host);
  return host;
}
function sortsIn(host: ParentNode) {
  return [...host.querySelectorAll("[data-photo-sort]")];
}

beforeAll(async () => {
  galleryActor.send({ type: "LOAD" } as never);
  await vi.waitFor(() => expect(galleryActor.snapshot().context.photos).toHaveLength(2));
});
afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("where the sort sits", () => {
  test.each(["f1", "f2"])("not on the page of an album, %s: it is in the menu", (id) => {
    useAlbums([holiday, lent]);
    expect(sortsIn(pageFor({ kind: "album", id }))).toHaveLength(0);
  });

  test("nothing added by me yet: no sort", () => {
    useAlbums([holiday, lent]);
    expect(sortsIn(pageFor({ kind: "mine" }))).toHaveLength(0);
  });

  test("on All: before the first month, once", () => {
    useAlbums([holiday, lent]);
    const host = pageFor({ kind: "all" });
    expect(sortsIn(host.querySelector("[data-album-photos]")!)).toHaveLength(1);
    expect(sortsIn(host)).toHaveLength(1);
  });
});

describe("the top of an album", () => {
  test("Add is on the line of the way back, only where photos can be added", () => {
    useAlbums([holiday, lent]);
    const add = pageFor({ kind: "album", id: "f1" }).querySelector("[data-add-photos]");
    expect(add?.parentElement?.parentElement?.querySelector("[data-back-link]")).not.toBeNull();
    expect(pageFor({ kind: "album", id: "f2" }).querySelector("[data-add-photos]")).toBeNull();
  });
});
