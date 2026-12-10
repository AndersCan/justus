// @vitest-environment happy-dom
import { describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import { albumAddRow } from "./gallery";

vi.mock("../gateway", () => ({
  gateway: { list: vi.fn(), add: vi.fn(), upload: vi.fn(), remove: vi.fn() },
}));

const album = {
  id: "f1",
  name: "M",
  role: "creator",
  members: 1,
  invite: { code: "c", owner: "o" },
};
const status = { name: "Nils", members: [], folder: { ...album } };

/** The album page while its photos are still on their way: the list starts empty. */
function pageIn(state: string, photos: unknown[] = []) {
  return { state, status, folders: [album], photos, batch: null, busy: false, fatal: false };
}

function inviteInHeader(page: unknown) {
  const host = document.createElement("div");
  render(albumAddRow(page as never, album as never), host);
  return host.querySelector("[data-invite-hint]");
}

describe("solo Admin's invite while the album's photos load (#1094, #1170)", () => {
  test.each(["loadingPhotos", "photosNotLoaded"])(
    "stays in the album header in state %s with no photos yet",
    (state) => {
      expect(inviteInHeader(pageIn(state))).not.toBeNull();
    },
  );

  test("stays in the header once photos are in the album", () => {
    const photo = { id: "p1", folderId: "f1" };
    expect(inviteInHeader(pageIn("ready", [photo]))).not.toBeNull();
  });
});
