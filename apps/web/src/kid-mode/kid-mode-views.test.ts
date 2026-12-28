// @vitest-environment happy-dom
import type { Photo } from "@justus/core";
import { render, type TemplateResult } from "lit-html";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { folders } from "../machines/folders-machine";
import { gallery } from "../machines/gallery-machine";
import { foundOn } from "../machines/kid-mode-machine";
import { requests, requestsActor } from "../machines/requests-machine";
import { closeLightbox, lightboxView, openLightbox } from "../views/lightbox";
import { albumGridView, albumHeader } from "../views/gallery";
import { settingsView } from "../views/settings";
import { isKidMode, kidMode, kidModeActor } from "./kid-mode";
import { isRefusingChanges } from "./refusing";

const hoisted = vi.hoisted(() => ({
  gateway: {
    list: vi.fn(),
    folders: vi.fn(),
    lock: { status: vi.fn() },
    friends: {
      ownWords: vi.fn().mockResolvedValue([null, {}]),
      met: vi.fn().mockResolvedValue([null, { identities: [] }]),
    },
    prefs: { write: vi.fn() },
    requests: vi.fn(),
    respond: vi.fn().mockResolvedValue([null, {}]),
    logs: { view: vi.fn().mockResolvedValue([null, { lines: [] }]) },
  },
}));
vi.mock("../gateway", () => ({ gateway: hoisted.gateway }));

function draw(view: unknown) {
  const host = document.createElement("div");
  document.body.append(host);
  render(view as TemplateResult, host);
  return host;
}

/** The words of everything that can be tapped. */
function tappable(host: HTMLElement) {
  return [...host.querySelectorAll("button, a, input, wa-button, wa-dropdown, summary")].map(
    (control) =>
      control.getAttribute("aria-label") ?? control.textContent?.replace(/\s+/g, " ").trim(),
  );
}

const turnedOn = foundOn.create();

beforeEach(() => {
  hoisted.gateway.list.mockResolvedValue([null, { photos: [] }]);
  kidModeActor.send(turnedOn);
});
afterEach(() => {
  closeLightbox();
  document.body.replaceChildren();
  vi.clearAllMocks();
});

test("Settings holds the switch and nothing else to tap", () => {
  const host = draw(settingsView());
  expect(tappable(host)).toEqual(["Only look at photos and videos On"]);
  expect(host.querySelector("[role=switch]")?.getAttribute("aria-checked")).toBe("true");
});

test("Albums shows the albums, and nothing to make, answer or restore", async () => {
  const album = { id: "a", name: "Trip", role: "creator", members: 2, whoJoined: ["Ben"] };
  hoisted.gateway.folders.mockResolvedValue([
    null,
    { folders: [album], archived: [{ ...album, id: "z", name: "Old" }], activeFolderId: "a" },
  ]);
  const host = draw(albumGridView());
  folders.refresh();
  gallery.load();
  await vi.waitFor(() => expect(host.querySelector("[data-album-card]")).not.toBeNull());
  const controls = tappable(host).filter((label) => label !== "Refresh");
  expect(controls).toEqual(["Albums", "All", "Added by me", "Trip, 0 photos"]);
});

test("an album shows its name; people, requests and notices are gone", () => {
  const album = { id: "f1", name: "Trip", role: "creator", members: 2, whoJoined: ["Ben"] };
  const status = {
    folder: { id: "f1" },
    members: [{ key: "k0", name: "Me", connected: true, asksToAdd: 1 }],
  };
  const requests = [{ folderId: "f1", folderName: "Trip", requesterName: "Cy", requestedAt: 1 }];
  const page = { status, folders: [album], requests, photos: [], isKidMode: true };
  const host = draw(albumHeader(page as never, album as never));
  expect(host.textContent?.trim()).toBe("Trip");
  expect(tappable(host)).toEqual([]);
});

test("the open photo can be closed and stepped through, and that is all", () => {
  const photo = {
    id: "p1",
    url: "blob:p1",
    name: "p1",
    mime: "image/jpeg",
    size: 1,
    addedAt: 0,
    member: { key: "k1", name: "Ben" },
    folderId: "f1",
  } as Photo;
  const host = draw(lightboxView());
  openLightbox(photo, [photo]);
  expect(host.querySelector("[data-lightbox]")).not.toBeNull();
  expect(tappable(host)).toEqual(["Close", "Previous", "Next"]);
});

test("changes are refused from the moment Kid mode is on until the slide is done", async () => {
  expect([isKidMode(), isRefusingChanges()]).toEqual([true, true]);
  kidMode.switchTapped();
  await kidModeActor.settled();
  expect(isRefusingChanges()).toBe(true);
  kidMode.slidToTheEnd();
  expect([isKidMode(), isRefusingChanges()]).toEqual([false, false]);
  expect(localStorage.getItem("justus:kid-mode")).toBe("off");
});

test("Kid mode does not start while a delete can still be undone, and starts after", async () => {
  kidMode.switchTapped();
  await kidModeActor.settled();
  kidMode.slidToTheEnd();
  hoisted.gateway.prefs.write.mockResolvedValue([null, {}]);
  gallery.holdRemove("p1", "f1");
  kidMode.switchTapped();
  expect(kidModeActor.snapshot().path[0]).toBe("kidModeOff");
  gallery.undoRemove("p1", "f1");
  kidMode.switchTapped();
  await kidModeActor.settled();
  expect(hoisted.gateway.prefs.write.mock.calls).toEqual([[{ key: "kid-mode", value: "on" }]]);
  expect(isKidMode()).toBe(true);
});

test("Kid mode does not start while a No can still be undone, and starts once it is sent", async () => {
  kidMode.switchTapped();
  await kidModeActor.settled();
  kidMode.slidToTheEnd();
  hoisted.gateway.prefs.write.mockResolvedValue([null, {}]);
  const ask = { folderId: "f1", requesterKey: "k1", requesterName: "Ben" };
  hoisted.gateway.requests.mockResolvedValueOnce([null, { requests: [ask], declined: [] }]);
  hoisted.gateway.requests.mockResolvedValue([null, { requests: [], declined: [] }]);
  requests.refresh();
  await requestsActor.settled();
  requests.holdDecline("f1", "k1");
  expect(requestsActor.snapshot().context.heldDeclines).toHaveLength(1);
  kidMode.switchTapped();
  expect(kidModeActor.snapshot().path[0]).toBe("kidModeOff");
  await requests.sendDecline("f1", "k1");
  kidMode.switchTapped();
  await kidModeActor.settled();
  expect(isKidMode()).toBe(true);
});
