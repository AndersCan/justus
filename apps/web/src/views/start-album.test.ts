// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vite-plus/test";

const hoisted = vi.hoisted(() => ({ folders: vi.fn(), createFolder: vi.fn(), toast: vi.fn() }));
vi.mock("../gateway", () => ({ gateway: hoisted }));
vi.mock("./toast", () => ({ toast: hoisted.toast }));

import { folders } from "../machines/folders-machine";
import { open } from "../machines/router-machine";
import { startAlbum } from "./start-album";

const NOT_MADE = [["Couldn't create the album. Try again."]];
const none = { folders: [], archived: [], deleted: [], activeFolderId: "", asks: [], offers: [] };
const trip = { id: "trip", name: "Trip", role: "creator", members: 1, active: true };

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

function nameField(): HTMLInputElement {
  const field = document.querySelector("input");
  if (!field) throw new Error("the sheet has no name field");
  return field;
}

function submit() {
  document.querySelector("form")?.dispatchEvent(new Event("submit", { cancelable: true }));
}

/** The list of albums is asked for and does not come until `arrive`. */
function readingAlbums() {
  let arrive = () => {};
  hoisted.folders.mockReturnValueOnce(
    new Promise((resolve) => (arrive = () => resolve([null, none]))),
  );
  folders.refresh();
  return { arrive: () => arrive() };
}

test("an album whose list of albums never comes is not made, is told, and keeps its name", async () => {
  vi.useFakeTimers();
  const { arrive } = readingAlbums();
  const starting = startAlbum();
  nameField().value = "Trip";
  submit();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(await starting).toBeNull();
  expect(hoisted.toast.mock.calls).toEqual(NOT_MADE);
  expect(hoisted.createFolder).not.toHaveBeenCalled();
  arrive();
  await vi.advanceTimersByTimeAsync(0);
});

test("an album the phone cannot make is told, and the next try starts with its name", async () => {
  hoisted.createFolder.mockResolvedValue([new Error("disk full"), null]);
  hoisted.folders.mockResolvedValue([null, none]);
  const starting = startAlbum();
  expect(nameField().value).toBe("Trip");
  submit();
  expect(await starting).toBeNull();
  expect(hoisted.toast.mock.calls).toEqual(NOT_MADE);
});

test("closing the sheet forgets the name that could not be made", async () => {
  const closing = startAlbum();
  expect(nameField().value).toBe("Trip");
  document.querySelector<HTMLButtonElement>("[data-dismiss]")?.click();
  expect(await closing).toBeNull();
  const next = startAlbum();
  expect(nameField().value).toBe("");
  document.querySelector<HTMLButtonElement>("[data-dismiss]")?.click();
  await next;
});

test("leaving the page closes the sheet", async () => {
  const starting = startAlbum();
  nameField().value = "Trip";
  open("/settings");
  expect(document.querySelector("dialog")).toBeNull();
  expect(await starting).toBeNull();
});

test("an album the phone made after the app stopped waiting is taken, not told as failed", async () => {
  hoisted.createFolder.mockResolvedValue([new Error("Timed out"), null]);
  hoisted.folders.mockResolvedValue([null, { ...none, folders: [trip] }]);
  const starting = startAlbum();
  nameField().value = "Trip";
  submit();
  expect(await starting).toBe("trip");
  expect(hoisted.toast).not.toHaveBeenCalled();
});

test("an album of the same name from before is not taken for the one that failed", async () => {
  hoisted.createFolder.mockResolvedValue([new Error("Timed out"), null]);
  hoisted.folders.mockResolvedValue([null, { ...none, folders: [trip] }]);
  const starting = startAlbum();
  nameField().value = "Trip";
  submit();
  expect(await starting).toBeNull();
  expect(hoisted.toast.mock.calls).toEqual(NOT_MADE);
});

test("an album named while the albums are still being read is made once they are in", async () => {
  const { arrive } = readingAlbums();
  hoisted.createFolder.mockResolvedValue([null, { folder: trip }]);
  const starting = startAlbum();
  nameField().value = "Trip";
  submit();
  await vi.waitFor(() => expect(document.querySelector("form")).toBeNull());
  expect(hoisted.createFolder).not.toHaveBeenCalled();

  arrive();
  expect(await starting).toBe("trip");
  expect(hoisted.createFolder).toHaveBeenCalledTimes(1);
  expect(hoisted.toast).not.toHaveBeenCalled();
  void startAlbum();
  expect(nameField().value).toBe("");
});
