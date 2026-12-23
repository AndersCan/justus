// @vitest-environment happy-dom
import { expect, test, vi } from "vite-plus/test";

const gateway = vi.hoisted(() => ({ folders: vi.fn(), createFolder: vi.fn() }));
vi.mock("../gateway", () => ({ gateway }));

import { folders } from "../machines/folders-machine";
import { startAlbum } from "./start-album";

const none = { folders: [], archived: [], deleted: [], activeFolderId: "", asks: [], offers: [] };

test("an album named while the albums are still being read is made once they are in", async () => {
  let arrive = () => {};
  gateway.folders.mockReturnValueOnce(
    new Promise((resolve) => (arrive = () => resolve([null, none]))),
  );
  const trip = { id: "trip", name: "Trip", role: "creator", members: 1, active: true };
  const made = { ...none, folders: [trip], activeFolderId: "trip" };
  gateway.folders.mockResolvedValue([null, made]);
  gateway.createFolder.mockResolvedValue([null, { ...made, folder: trip }]);
  folders.refresh();

  const starting = startAlbum();
  const name = document.querySelector("input");
  if (!name) throw new Error("the sheet has no name field");
  name.value = "Trip";
  name.dispatchEvent(new Event("input", { bubbles: true }));
  document.querySelector("form")?.dispatchEvent(new Event("submit", { cancelable: true }));
  await vi.waitFor(() => expect(document.querySelector("form")).toBeNull());
  expect(gateway.createFolder).not.toHaveBeenCalled();

  arrive();
  expect(await starting).toBe("trip");
  expect(gateway.createFolder).toHaveBeenCalledTimes(1);
});
