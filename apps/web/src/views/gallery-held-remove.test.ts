// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vite-plus/test";
import { render } from "lit-html";

vi.mock("../gateway", () => ({
  gateway: {
    list: vi.fn(),
    add: vi.fn(),
    upload: vi.fn(),
    remove: vi.fn(),
    seen: {
      read: vi.fn(async () => [null, { seen: { version: 1, known: {} } }]),
      write: vi.fn(async () => [null, {}]),
    },
  },
}));

const { scopePhotos } = await import("./gallery");
const { galleryActor } = await import("../machines/gallery-machine");

const photo = (id: string) => ({ id, name: id, folderId: "f1", url: "u", mine: true });

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

it("the photo grid leaves out a photo whose delete waits in its Undo window", () => {
  vi.spyOn(galleryActor, "snapshot").mockReturnValue({
    context: { photos: [photo("a"), photo("b")], heldRemoves: [{ id: "a", folderId: "f1" }] },
  } as never);
  const host = document.createElement("div");
  document.body.append(host);
  render(
    scopePhotos(galleryActor, {
      scope: { kind: "all" },
      sort: "added",
      density: "comfortable" as never,
      empty: () => "",
    }) as never,
    host,
  );
  const labels = [...host.querySelectorAll("figure")].map((f) => f.getAttribute("aria-label"));
  expect(labels).toEqual(["View b"]);
});
