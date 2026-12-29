// @vitest-environment happy-dom
import { beforeEach, expect, test, vi } from "vite-plus/test";
import { folders, foldersActor } from "../machines/folders-machine";
import { open } from "../machines/router-machine";
import { join } from "../machines/sharing/join-request";
import { toast } from "./toast";

const gateway = vi.hoisted(() => ({ folders: vi.fn(), setActive: vi.fn() }));
vi.mock("../gateway", () => ({ gateway }));
vi.mock("./toast", () => ({ toast: vi.fn() }));

await import("./joined-toast");

const summer = { id: "f1", name: "Summer", role: "reader", members: 2, pending: false };

async function list(albums: (typeof summer)[]) {
  gateway.folders.mockResolvedValue([
    undefined,
    { folders: albums, asks: [], offers: [], activeFolderId: "f1" },
  ]);
  folders.refresh();
  await foldersActor.settled();
}

function accept(folderId: string) {
  join.requestAnswered({ code: "c", answer: "accepted", folderId });
}

beforeEach(async () => {
  open("/albums");
  await list([]);
  vi.mocked(toast).mockClear();
});

test("an accept opens the album and says once that you are in it", async () => {
  await list([summer]);
  accept("f1");
  expect(location.pathname).toBe("/albums/f1");
  expect(vi.mocked(toast).mock.calls).toEqual([["You're now in “Summer”."]]);
  await list([summer]);
  open("/albums");
  open("/albums/f1");
  expect(toast).toHaveBeenCalledTimes(1);
});

test("an accept that comes before the album is listed says so once it is", async () => {
  accept("f1");
  expect(toast).not.toHaveBeenCalled();
  await list([summer]);
  expect(vi.mocked(toast).mock.calls).toEqual([["You're now in “Summer”."]]);
});

test("whoever left the album before it was listed is told nothing on another page", async () => {
  accept("f1");
  open("/albums");
  await list([summer]);
  open("/albums/f1");
  expect(toast).not.toHaveBeenCalled();
});

test("an album this phone was removed from again says nothing", async () => {
  await list([{ ...summer, notice: { kind: "removed" } } as never]);
  accept("f1");
  expect(toast).not.toHaveBeenCalled();
});

test("a link to an album this phone is already in opens it without a word", async () => {
  const code = "a".repeat(64);
  await list([{ ...summer, invite: { code } } as never]);
  join.openLink(`justus://join?i=${code}&o=${"b".repeat(64)}`);
  expect(location.pathname).toBe("/albums/f1");
  expect(toast).not.toHaveBeenCalled();
});
