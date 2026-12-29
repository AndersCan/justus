// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import type { SyncStatus } from "@justus/core";
import { gateway } from "../gateway";
import { gallery, galleryActor, galleryViewModel } from "../machines/gallery-machine";
import { statusSeen, syncActor } from "../machines/sync-machine";
import { sharePhotos, sharePhotosActor } from "../machines/share-photos/share-photos";
import { albumMenu } from "./album-menu";

vi.mock("../gateway", () => ({
  gateway: { list: vi.fn(), requests: vi.fn(), folders: vi.fn() },
}));
vi.mock("./toast", () => ({ toast: vi.fn() }));
vi.mock("./confirm", () => ({ confirmAction: vi.fn(async () => true) }));

const status = {
  name: "Me",
  peers: 1,
  photos: 0,
  driveKey: "d",
  discoveryKey: "dk",
  members: [{ key: "k0", name: "Me", admin: true, connected: true, color: 0 }],
  folder: { id: "f1", name: "Trip", role: "creator", shareKey: "s", driveKey: "d", members: 1 },
} as unknown as SyncStatus;

/** Loads the album's photos through the mocked gateway, then renders its menu. */
async function menuWith(photos: unknown[], shown = status) {
  vi.mocked(gateway.list).mockResolvedValue([null, { photos }] as never);
  await gallery.load();
  await vi.waitFor(() =>
    expect(galleryViewModel(galleryActor.snapshot(), null).state).toBe("showingPhotos"),
  );
  syncActor.send(statusSeen.create({ status: shown }));
  const host = document.createElement("div");
  render(albumMenu(shown, { sort: "added" }), host);
  return host;
}

const ownPhoto = { id: "a", folderId: "f1", mine: true, holders: undefined };
const othersPhoto = { id: "b", folderId: "f1", mine: false, holders: undefined };

const shareItem = (host: HTMLElement) =>
  host.querySelector("wa-dropdown-item[value='sharePhotos']");

describe("album menu offers sharing photos out", () => {
  beforeEach(() => {
    vi.mocked(gateway.requests).mockResolvedValue([null, { requests: [] }] as never);
  });

  afterEach(() => {
    sharePhotos.cancel();
    Reflect.deleteProperty(window, "BareShell");
    Reflect.deleteProperty(window, "__ekrooh");
    vi.restoreAllMocks();
  });

  test("offered in a phone app, when the person added photos to the album", async () => {
    Object.assign(window, { BareShell: true });
    const host = await menuWith([ownPhoto]);
    expect(shareItem(host)).not.toBeNull();
  });

  test("not offered in a browser", async () => {
    const host = await menuWith([ownPhoto]);
    expect(shareItem(host)).toBeNull();
  });

  test("not offered in a phone app with no photos of the person's own in the album", async () => {
    Object.assign(window, { BareShell: true });
    const host = await menuWith([othersPhoto]);
    expect(shareItem(host)).toBeNull();
  });

  test("offered in an album that can only be looked at, which nothing can be added to", async () => {
    Object.assign(window, { BareShell: true });
    const folder = { ...status.folder, role: "reader", notice: { kind: "oldVersion" } };
    const ben = { key: "k1", name: "Ben", identity: "ben", connected: false, color: 1 };
    const members = [...status.members, ben];
    const old = { ...status, folder, members } as unknown as SyncStatus;
    const host = await menuWith([ownPhoto, othersPhoto], old);
    const items = [...host.querySelectorAll("wa-dropdown-item")];
    const values = items.map((each) => each.getAttribute("value"));
    expect(values).toContain("sharePhotos");
    expect(values).toContain("newAlbum");
  });

  describe("in an Originals album", () => {
    const originals = {
      ...status,
      folder: { ...status.folder, kind: "originals" },
    } as unknown as SyncStatus;
    const labelOf = (host: HTMLElement) => shareItem(host)?.textContent?.trim();

    test("a phone shares or saves photos of others too, and copies none", async () => {
      Object.assign(window, { BareShell: true });
      const host = await menuWith([ownPhoto, othersPhoto], originals);
      expect(labelOf(host)).toBe("Share or save photos");
      expect(host.querySelector("wa-dropdown-item[value='copyPhotos']")).toBeNull();
      const onlyTheirs = await menuWith([othersPhoto], originals);
      expect(labelOf(onlyTheirs)).toBe("Share or save photos");
    });

    test("a computer saves them, and a page in a browser does not", async () => {
      expect(shareItem(await menuWith([ownPhoto], originals))).toBeNull();
      Object.assign(window, { __ekrooh: { bootstrap: "key" } });
      expect(labelOf(await menuWith([othersPhoto], originals))).toBe("Save photos");
    });

    test("not offered with only videos of others", async () => {
      Object.assign(window, { BareShell: true });
      expect(shareItem(await menuWith([{ ...othersPhoto, video: {} }], originals))).toBeNull();
    });
  });

  test("choosing it puts the actor in pickingPhotos for that album", async () => {
    Object.assign(window, { BareShell: true });
    const host = await menuWith([ownPhoto]);
    const menu = host.querySelector("wa-dropdown");
    expect(menu).not.toBeNull();
    menu!.dispatchEvent(
      new CustomEvent("wa-select", { detail: { item: { value: "sharePhotos" } } }),
    );
    expect(sharePhotosActor.snapshot().path[0]).toBe("pickingPhotos");
    expect(sharePhotosActor.snapshot().context.folderId).toBe("f1");
  });
});

describe("album menu on somebody's own computer", () => {
  const kept = {
    ...status,
    folder: { ...status.folder, role: "reader", keptForPerson: {} },
  } as unknown as SyncStatus;

  test("only sorts, with no line under it", async () => {
    const host = await menuWith([othersPhoto], kept);
    expect(
      [...host.querySelectorAll("wa-dropdown-item")].map((entry) => entry.getAttribute("value")),
    ).toEqual(["sortAdded", "sortTaken"]);
    expect(host.querySelector("[role=separator]")).toBeNull();
  });

  test("is not there while the album has no photos", async () => {
    const host = await menuWith([], kept);
    expect(host.querySelector("wa-dropdown")).toBeNull();
  });
});
