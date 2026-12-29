// @vitest-environment happy-dom
import type { SyncStatus } from "@justus/core";
import { render } from "lit-html";
import { afterEach, expect, test, vi } from "vite-plus/test";

vi.mock("../../gateway", () => ({ gateway: {} }));

import { copy } from "../../copy/copy";
import { albumFromAlbum, albumFromAlbumActor } from "../../machines/sharing/album-from-album";
import { ledByLostPhonePart } from "./led-by-lost-phone";

const you = { key: "k0", name: "Ada", identity: "ada", viewer: false, admin: false };
const ben = { key: "k1", name: "Ben", identity: "ben", viewer: false, admin: false };
const kari = { key: "k2", name: "Kari", identity: "kari", viewer: true, admin: false };

const newAlbum = vi.fn();

function draw(members: object[] | undefined, isKidMode = false): HTMLElement {
  const status = members && ({ folder: { id: "a", name: "Hytta" }, members } as unknown);
  const host = document.createElement("div");
  const shown = { status: status as SyncStatus | undefined, isKidMode, newAlbum };
  render(ledByLostPhonePart(shown), host);
  return host;
}

function newAlbumIn(host: HTMLElement): HTMLButtonElement | null {
  return host.querySelector("[data-new-album-instead]");
}

afterEach(() => albumFromAlbum.cancel());

test("says that nobody can add for this phone, and starts an album with the same people", () => {
  const host = draw([you, ben, kari]);
  expect(host.querySelector("p")?.textContent).toBe(copy("new_phone.was_admin"));
  newAlbumIn(host)?.click();
  const { from, people } = albumFromAlbumActor.snapshot().context;
  expect(from).toBe("Hytta");
  expect(people).toEqual([
    { identity: "ben", name: "Ben", role: "member" },
    { identity: "kari", name: "Kari", role: "reader" },
  ]);
});

test("starts an ordinary new album when nobody else is in it", () => {
  const button = newAlbumIn(draw([you]));
  expect(button?.textContent?.trim()).toBe(copy("gallery.new_album"));
  button?.click();
  expect(newAlbum).toHaveBeenCalledOnce();
});

test("offers no new album in kid mode, or before the people are known", () => {
  expect(newAlbumIn(draw([you, ben], true))).toBeNull();
  expect(newAlbumIn(draw(undefined))).toBeNull();
});
