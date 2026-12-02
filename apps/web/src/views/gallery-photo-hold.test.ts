// @vitest-environment happy-dom
import type * as Anchor from "./photo-anchor";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { nothing, render } from "lit-html";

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

const settles: string[] = [];
const holds = vi.fn();
vi.mock("./photo-anchor", async (original) => {
  const real = await original<typeof Anchor>();
  return {
    holdAnchor: holds,
    photoAnchor: (settle: string) => {
      settles.push(settle);
      return real.photoAnchor(settle);
    },
  };
});

const { galleryView, scopePhotos } = await import("./gallery");
const { galleryActor } = await import("../machines/gallery-machine");
const { prefs } = await import("../machines/prefs-machine");

function photo(id: string) {
  return {
    id,
    name: id,
    folderId: "f1",
    url: "u",
    mine: false,
    addedAt: 0,
    member: { key: "k", name: "k" },
  };
}

const hosts: HTMLElement[] = [];
function draw(body: unknown) {
  const host = document.createElement("div");
  document.body.append(host);
  hosts.push(host);
  render(body as never, host);
  return host;
}

afterEach(() => {
  for (const host of hosts.splice(0)) render(nothing, host);
  document.body.replaceChildren();
  settles.length = 0;
  holds.mockClear();
  prefs.setSort("added");
  prefs.setDensity("comfortable");
  vi.restoreAllMocks();
});

describe("a photo page holds the photo looked at", () => {
  it("turns the browser's own anchoring off while it is on screen", () => {
    draw(galleryView({ kind: "all" }));
    expect(document.documentElement.style.overflowAnchor).toBe("none");
  });

  it("starts over for another album, sort or density", () => {
    draw(galleryView({ kind: "all" }));
    draw(galleryView({ kind: "mine" }));
    draw(galleryView({ kind: "album", id: "f1" }));
    prefs.setSort("taken");
    prefs.setDensity("compact");
    expect([...new Set(settles)]).toEqual([
      "all|added|comfortable",
      "mine|added|comfortable",
      "album:f1|added|comfortable",
      "all|taken|comfortable",
      "mine|taken|comfortable",
      "album:f1|taken|comfortable",
      "all|taken|compact",
      "mine|taken|compact",
      "album:f1|taken|compact",
    ]);
  });

  it("lets the grid ask for the hold before it moves tiles", async () => {
    const view = { scope: { kind: "all" } as const, sort: "added" as const };
    let photos = [photo("a")];
    vi.spyOn(galleryActor, "snapshot").mockImplementation(() => ({ context: { photos } }) as never);
    const listeners: (() => void)[] = [];
    vi.spyOn(galleryActor, "on").mockImplementation((_name, options) => {
      listeners.push(() => (options as { fn: (s: unknown) => void }).fn(galleryActor.snapshot()));
      return () => {};
    });
    const host = draw(
      scopePhotos(galleryActor, { ...view, density: "comfortable", empty: () => null }),
    );
    photos = [photo("b"), photo("a")];
    for (const listener of listeners) listener();
    await Promise.resolve();
    expect(holds).toHaveBeenCalledTimes(2);
    holds.mockClear();
    photos = [photo("a"), photo("b")];
    render(
      scopePhotos(galleryActor, {
        ...view,
        sort: "taken",
        density: "comfortable",
        empty: () => null,
      }),
      host,
    );
    expect(holds).not.toHaveBeenCalled();
  });
});
