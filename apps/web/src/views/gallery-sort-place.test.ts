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
  test.each([{ kind: "all" }, { kind: "album", id: "f1" }] as const)(
    "on the line of the add button, once: %o",
    (scope) => {
      useAlbums([holiday, lent]);
      const sorts = sortsIn(pageFor(scope));
      expect(sorts).toHaveLength(1);
      expect(sorts[0]?.parentElement?.querySelector("[data-add-photos]")).not.toBeNull();
    },
  );

  test("nothing added by me yet: the add button without a sort", () => {
    useAlbums([holiday, lent]);
    const host = pageFor({ kind: "mine" });
    expect(host.querySelector("[data-add-photos]")).not.toBeNull();
    expect(sortsIn(host)).toHaveLength(0);
  });

  test.each([{ kind: "all" }, { kind: "album", id: "f2" }] as const)(
    "a person who can't add still gets it, above the photos: %o",
    (scope) => {
      useAlbums([lent]);
      const host = pageFor(scope);
      expect(host.querySelector("[data-add-photos]")).toBeNull();
      expect(sortsIn(host.querySelector("[data-album-photos]")!)).toHaveLength(1);
      expect(sortsIn(host)).toHaveLength(1);
    },
  );
});
