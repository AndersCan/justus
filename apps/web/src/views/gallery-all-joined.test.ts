// @vitest-environment happy-dom
import { expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import { folders, foldersActor } from "../machines/folders-machine";
import { galleryView } from "./gallery";
import { copy } from "../copy/copy";

const gateway = vi.hoisted(() => ({ folders: vi.fn(), dismissWhoJoined: vi.fn() }));
vi.mock("../gateway", () => ({ gateway }));

const album = (id: string, name: string, whoJoined?: string[]) => ({
  id,
  name,
  role: "reader",
  members: 3,
  pending: false,
  whoJoined,
});

const listed = (albums: ReturnType<typeof album>[]) => [
  null,
  { folders: albums, asks: [], offers: [], activeFolderId: "s" },
];

const line = (name: string, albumName: string) =>
  copy("notices.joined_album_named", { name, albumName });

test("All shows one row per album someone joined, in list order, and Dismiss clears only that album's", async () => {
  const trip = album("t", "Trip", ["Eve"]);
  const quiet = album("q", "Quiet");
  gateway.folders.mockResolvedValue(listed([album("s", "Summer", ["Cy", "Di"]), quiet, trip]));
  gateway.dismissWhoJoined.mockResolvedValue([null, {}]);
  const host = document.createElement("div");
  folders.refresh();
  await vi.waitFor(() => expect(foldersActor.snapshot().context.folders).toHaveLength(3));
  await foldersActor.settled();
  const draw = () => render(galleryView({ kind: "all" }), host);
  const rows = () => [...host.querySelectorAll('[data-motion-key^="who-joined:"]')];
  draw();
  expect(rows().map((row) => row.querySelector('[role="status"]')?.textContent?.trim())).toEqual([
    `${line("Cy", "Summer")} ${line("Di", "Summer")}`,
    line("Eve", "Trip"),
  ]);
  expect(rows().map((row) => row.querySelectorAll("button").length)).toEqual([1, 1]);
  const tripRow = rows()[1];
  gateway.folders.mockResolvedValue(listed([quiet, trip, album("s", "Summer")]));

  rows()[0].querySelector("button")?.click();
  await foldersActor.settled();
  draw();

  expect(gateway.dismissWhoJoined.mock.calls).toEqual([["s"]]);
  expect(rows()).toEqual([tripRow]);
});
