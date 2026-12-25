// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { folders, foldersActor } from "../machines/folders-machine";
import { open } from "../machines/router-machine";

const gateway = vi.hoisted(() => ({
  folders: vi.fn(),
  dismissWhoJoined: vi.fn(),
  setActive: vi.fn(),
}));
vi.mock("../gateway", () => ({ gateway }));

await import("./joined-read");

interface JoinedAlbum {
  id: string;
  whoJoined?: string[];
}

function album(joined: JoinedAlbum) {
  return { name: joined.id, role: "reader", members: 3, pending: false, ...joined };
}

async function list(albums: ReturnType<typeof album>[]) {
  gateway.folders.mockResolvedValue([
    null,
    { folders: albums, asks: [], offers: [], activeFolderId: "trip" },
  ]);
  folders.refresh();
  await vi.waitFor(() => expect(foldersActor.snapshot().context.folders).toEqual(albums));
  await foldersActor.settled();
  gateway.folders.mockClear();
}

function hidePage(state: DocumentVisibilityState) {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  open("/albums");
  vi.restoreAllMocks();
  gateway.dismissWhoJoined.mockReset().mockResolvedValue([null, { ok: true }]);
});

describe("the line that says who joined an album", () => {
  test("stays while its album is open and goes once the person leaves that album", async () => {
    await list([
      album({ id: "trip", whoJoined: ["Cy"] }),
      album({ id: "quiet" }),
      album({ id: "summer", whoJoined: ["Di"] }),
    ]);
    open("/albums/trip");
    expect(gateway.dismissWhoJoined.mock.calls).toEqual([]);
    gateway.folders.mockResolvedValue([
      null,
      { folders: [album({ id: "trip" })], asks: [], offers: [], activeFolderId: "trip" },
    ]);
    open("/albums");
    expect(gateway.dismissWhoJoined.mock.calls).toEqual([["trip"]]);
    await vi.waitFor(() =>
      expect(foldersActor.snapshot().context.folders).toEqual([album({ id: "trip" })]),
    );
  });

  test("goes when the app is put away with its album open", async () => {
    await list([album({ id: "trip", whoJoined: ["Cy"] })]);
    open("/albums/trip");
    hidePage("visible");
    expect(gateway.dismissWhoJoined.mock.calls).toEqual([]);
    hidePage("hidden");
    expect(gateway.dismissWhoJoined.mock.calls).toEqual([["trip"]]);
  });

  test("stays when another page or an album nobody joined is left", async () => {
    await list([album({ id: "trip", whoJoined: ["Cy"] }), album({ id: "quiet" })]);
    open("/");
    hidePage("hidden");
    open("/albums/quiet");
    open("/albums");
    expect(gateway.dismissWhoJoined.mock.calls).toEqual([]);
  });
});
