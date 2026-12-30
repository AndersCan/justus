// @vitest-environment happy-dom
import type { AskSummary } from "@justus/core";
import { render } from "lit-html";
import { expect, test, vi } from "vite-plus/test";
import { folders } from "../machines/folders-machine";
import { pendingAsks } from "./albums";
import { sharingView } from "./sharing";

const hoisted = vi.hoisted(() => ({ gateway: { folders: vi.fn() } }));
vi.mock("../gateway", () => ({ gateway: hoisted.gateway }));

function askFor(albumName: string, status: AskSummary["status"]): AskSummary {
  return { code: albumName, owner: "o", albumName, ownerName: "Ada", askedAt: 1, status };
}

function listOf(heading: string, options: { host: Element }): string {
  const title = [...options.host.querySelectorAll("h2")].find(
    (each) => each.textContent?.trim() === heading,
  );
  return title?.closest("section")?.querySelector("ul")?.textContent ?? "";
}

test("a request that was not accepted is listed under Couldn't join", async () => {
  const asks = [askFor("Summer", "declined"), askFor("Hytta", "waiting")];
  hoisted.gateway.folders.mockResolvedValue([
    null,
    { folders: [], archived: [], asks, activeFolderId: null },
  ]);
  const host = document.createElement("div");
  render(sharingView(), host);
  folders.refresh();
  await vi.waitFor(() => expect(listOf("Couldn't join", { host })).toContain("Summer"));
  expect(listOf("Couldn't join", { host })).toContain("Not accepted");
  expect(listOf("Waiting to join", { host })).toContain("Hytta");
  expect(listOf("Waiting to join", { host })).not.toContain("Summer");
});

test.each([
  { where: "Sharing", view: sharingView },
  { where: "Start sharing and Photos", view: pendingAsks },
])("a request whose link stopped working is not listed as waiting: $where", async ({ view }) => {
  const asks = [askFor("Summer", "linkOff"), askFor("Hytta", "waiting")];
  hoisted.gateway.folders.mockResolvedValue([
    null,
    { folders: [], archived: [], asks, activeFolderId: null },
  ]);
  const host = document.createElement("div");
  render(view(), host);
  folders.refresh();
  await vi.waitFor(() => expect(host.textContent).toContain("Hytta"));
  expect(listOf("Waiting to join", { host })).toContain("Hytta");
  expect(listOf("Waiting to join", { host })).not.toContain("Summer");
  expect(listOf("Couldn't join", { host })).toContain("Summer");
  expect(listOf("Couldn't join", { host })).not.toContain("Hytta");
});

test.each([
  { where: "Sharing", view: sharingView },
  { where: "Start sharing and Photos", view: pendingAsks },
])(
  "an album that let you in and can't be opened is not listed as waiting: $where",
  async (each) => {
    const asks: AskSummary[] = [
      { ...askFor("Summer", "waiting"), accepted: "cannotOpen" },
      { ...askFor("Hytta", "waiting"), accepted: "gettingAlbum" },
    ];
    hoisted.gateway.folders.mockResolvedValue([
      null,
      { folders: [], archived: [], asks, activeFolderId: null },
    ]);
    const host = document.createElement("div");
    render(each.view(), host);
    folders.refresh();
    await vi.waitFor(() => expect(listOf("Couldn't join", { host })).toContain("Summer"));
    expect(listOf("Waiting to join", { host })).toContain("Hytta");
    expect(listOf("Waiting to join", { host })).not.toContain("Summer");
    expect(listOf("Couldn't join", { host })).not.toContain("Hytta");
  },
);
