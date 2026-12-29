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
  function listOf(heading: string): string {
    const title = [...host.querySelectorAll("h2")].find(
      (each) => each.textContent?.trim() === heading,
    );
    return title?.closest("section")?.querySelector("ul")?.textContent ?? "";
  }
  expect(listOf("Waiting to join")).toContain("Hytta");
  expect(listOf("Waiting to join")).not.toContain("Summer");
  expect(listOf("Couldn't join")).toContain("Summer");
  expect(listOf("Couldn't join")).not.toContain("Hytta");
});
