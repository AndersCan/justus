import { describe, it, expect, vi, beforeEach } from "vite-plus/test";

const route = vi.hoisted(() => ({ current: "welcome" as string | undefined }));
const open = vi.hoisted(() => vi.fn());
const folderList = vi.hoisted(() => vi.fn());
const createFolder = vi.hoisted(() => vi.fn());
const focusOnArrival = vi.hoisted(() => vi.fn());

vi.mock("./arrival-focus", () => ({ focusOnArrival, arrivalFocus: () => undefined }));
vi.mock("./toast", () => ({ toast: vi.fn() }));
vi.mock("../gateway", () => ({
  gateway: {
    lock: { status: vi.fn(), setEnabled: vi.fn() },
    setName: vi.fn(),
    folders: folderList,
    createFolder,
  },
}));
vi.mock("../machines/router-machine", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../machines/router-machine")>()),
  currentPage: () => (route.current ? { route: route.current } : undefined),
  open,
}));

import { join } from "../machines/sharing/join-request";
import { foldersActor, folders, nameSeen } from "../machines/folders-machine";
import "./welcome";

const album = { id: "a1", name: "M" };

beforeEach(() => {
  open.mockClear();
  route.current = "welcome";
});

describe("welcome listener", () => {
  it("keeps the intro on a first run, even though the worklet made up a name", async () => {
    folderList.mockResolvedValue([null, { folders: [], activeFolderId: null }]);
    foldersActor.send(nameSeen.create({ name: "Device-12345" }));
    folders.refresh();
    await vi.waitFor(() => expect(folders.state()).not.toBe("albumsNotLoaded"));
    expect(open).not.toHaveBeenCalled();
  });

  it("skips the intro when the phone already has an album", async () => {
    folderList.mockResolvedValue([null, { folders: [album], activeFolderId: "a1" }]);
    folders.refresh();
    await vi.waitFor(() => expect(open).toHaveBeenCalledWith("/albums", { replace: true }));
  });

  it("releases an invite held during the intro when the intro is skipped", async () => {
    const released = vi.spyOn(join, "welcomeEnded");
    folderList.mockResolvedValue([null, { folders: [album], activeFolderId: "a1" }]);
    folders.refresh();
    await vi.waitFor(() => expect(released).toHaveBeenCalled());
    released.mockRestore();
  });

  it("asks the new album's page to take focus when the first album is created", async () => {
    folderList.mockResolvedValue([null, { folders: [], activeFolderId: null }]);
    createFolder.mockResolvedValue([null, { folder: { ...album, role: "creator" } }]);
    folders.refresh();
    await vi.waitFor(() => expect(folders.state()).not.toBe("albumsNotLoaded"));
    folders.create("M");
    await vi.waitFor(() => expect(open).toHaveBeenCalledWith("/albums/a1", { replace: true }));
    expect(focusOnArrival).toHaveBeenCalledWith("a1");
  });
});
