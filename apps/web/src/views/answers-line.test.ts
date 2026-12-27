// @vitest-environment happy-dom
import type { AlbumHelper, FolderSummary } from "@justus/core";
import { render } from "lit-html";
import { expect, test, vi } from "vite-plus/test";
import { albumGridBody, albumHeader } from "./gallery";

vi.mock("../gateway", () => ({
  gateway: {
    add: vi.fn(),
    friends: { list: vi.fn(async () => [null, { friends: [] }]) },
    list: vi.fn(),
    remove: vi.fn(),
    upload: vi.fn(),
  },
}));

const HOME = "a".repeat(64);
const LINE = "Keep Justus open until Home has your answer.";

interface OwingOptions {
  id: string;
  role?: FolderSummary["role"];
}

/** An album with this many answers that the computer does not have yet. */
function owing(answersOnTheWay: number, options: OwingOptions): FolderSummary {
  const helper: AlbumHelper = {
    answersOnTheWay,
    connected: true,
    identity: HOME,
    name: "Home",
    state: "ready",
  };
  return { helper, members: 2, name: "Trip", role: "creator", ...options } as FolderSummary;
}

interface PageOptions {
  folders: FolderSummary[];
  isKidMode?: boolean;
}

function pageOf(options: PageOptions) {
  const members = [
    { connected: true, key: "k0", name: "Me" },
    { connected: true, key: "k1", name: "Home" },
  ];
  const [folder] = options.folders;
  const page = { foldersError: null, photos: [], requests: [], status: { folder, members } };
  return { ...page, ...options } as never;
}

function linesOn(page: unknown) {
  const host = document.createElement("div");
  render(page, host);
  const lines = [...host.querySelectorAll("[data-answers-on-the-way]")];
  return { host, lines: lines.map((line) => line.textContent?.trim()) };
}

function list(options: PageOptions & { archived?: FolderSummary[] }) {
  const { archived = [], ...page } = options;
  const seenNow = { albums: {} } as never;
  return linesOn(
    albumGridBody(pageOf(page), { archived, canChange: true, notices: null as never, seenNow }),
  );
}

test("an album has the line in place of who is connected", () => {
  const album = owing(1, { id: "f1" });
  const { host, lines } = linesOn(albumHeader(pageOf({ folders: [album] }), album));
  expect(lines).toEqual([LINE]);
  expect(host.textContent).not.toContain("connected now");
  const done = owing(0, { id: "f1" });
  const after = linesOn(albumHeader(pageOf({ folders: [done] }), done));
  expect(after.lines).toEqual([]);
  expect(after.host.textContent).toContain("connected now");
});

test("the album list has one line, also when several albums wait", () => {
  const several = [owing(0, { id: "f1" }), owing(1, { id: "f2" }), owing(3, { id: "f3" })];
  expect(list({ folders: several }).lines).toEqual([LINE]);
  expect(list({ archived: [owing(1, { id: "f4" })], folders: [] }).lines).toEqual([LINE]);
  expect(list({ folders: [owing(0, { id: "f1" })] }).lines).toEqual([]);
});

test("nobody but the Admin has the line, nor does a child in Kid mode", () => {
  const theirs = owing(1, { id: "f1", role: "member" });
  expect(list({ folders: [theirs] }).lines).toEqual([]);
  expect(linesOn(albumHeader(pageOf({ folders: [theirs] }), theirs)).lines).toEqual([]);
  const own = owing(1, { id: "f1" });
  expect(list({ folders: [own], isKidMode: true }).lines).toEqual([]);
  const page = pageOf({ folders: [own], isKidMode: true });
  expect(linesOn(albumHeader(page, own)).lines).toEqual([]);
});
