// @vitest-environment happy-dom
import type { FolderSummary, SyncStatus } from "@justus/core";
import { render } from "lit-html";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { gateway } from "../gateway";
import { folders, foldersActor } from "../machines/folders-machine";
import { friends } from "../machines/friends-machine";
import { statusSeen, syncActor } from "../machines/sync-machine";
import { albumView } from "./album";
import "./albums";
import { confirmAction } from "./confirm";
import { toast } from "./toast";

vi.mock("./toast", () => ({ toast: vi.fn() }));
vi.mock("./confirm", () => ({ confirmAction: vi.fn() }));
vi.mock("../gateway", () => ({
  gateway: {
    friends: {
      list: vi.fn(async () => [null, { friends: [] }]),
      words: vi.fn(async () => [null, {}]),
    },
    flags: vi.fn().mockResolvedValue([null, { flags: [] }]),
    folders: vi.fn(),
    list: vi.fn().mockResolvedValue([null, { photos: [] }]),
    logs: { clear: vi.fn(), view: vi.fn() },
    media: { pickMedia: vi.fn() },
    requests: vi.fn().mockResolvedValue([null, { requests: [] }]),
    setHelper: vi.fn(),
    setMayTakeOut: vi.fn(),
  },
}));

const HOME = "a".repeat(64);
const WORK = "b".repeat(64);
const ODA = "c".repeat(64);

function albumOf(change: Partial<FolderSummary> = {}): FolderSummary {
  return {
    driveKey: "d",
    id: "f1",
    identities: [
      { identity: HOME, key: "k1" },
      { identity: WORK, key: "k2" },
      { identity: ODA, key: "k3" },
    ],
    members: 4,
    name: "Home",
    pending: false,
    role: "creator",
    shareKey: "s",
    ...change,
  } as FolderSummary;
}

/** The backend now says this about the album, on the page and in the list. */
async function show(folder: FolderSummary) {
  vi.mocked(gateway.folders).mockResolvedValue([
    null,
    { activeFolderId: "f1", folders: [folder] },
  ] as never);
  const members = [
    { admin: true, color: 0, connected: true, key: "k0", name: "Me" },
    { admin: false, color: 1, connected: true, identity: HOME, key: "k1", name: "Home" },
    { admin: false, color: 2, connected: true, identity: WORK, key: "k2", name: "Work" },
    {
      admin: false,
      color: 3,
      connected: true,
      identity: ODA,
      key: "k3",
      name: "Oda",
      viewer: true,
    },
  ];
  const status = { driveKey: "d", folder, members, name: "Me", peers: 1, photos: 0 };
  syncActor.send(statusSeen.create({ status: status as unknown as SyncStatus }));
  folders.refresh();
  await foldersActor.settled();
}

const host = document.createElement("div");

function takeOutSwitch() {
  return host.querySelector<HTMLButtonElement>("[data-person-take-out] [role=switch]");
}

/** The switch, on or off, and the text under it. */
function shown() {
  const line = host
    .querySelector("#person-take-out-line")
    ?.textContent?.replaceAll(/\s+/g, " ")
    .trim();
  return { isOn: takeOutSwitch()?.getAttribute("aria-checked"), line };
}

async function openSheet(name: string) {
  const row = [...host.querySelectorAll("[data-member-key]")].find((item) =>
    item.textContent?.includes(name),
  );
  row?.querySelector<HTMLButtonElement>("[data-person-open]")?.click();
  await vi.waitFor(() => expect(host.querySelector("dialog")).not.toBeNull());
  await foldersActor.settled();
}

const WHAT_IT_DOES = "Covers screenshots, recordings, saving and sharing.";
const PHOTOS_STAY = "Photos stay in Justus: no screenshots, recordings, saving or sharing.";

beforeEach(() => {
  document.body.append(host);
  render(albumView("f1"), host);
  vi.mocked(gateway.setMayTakeOut)
    .mockReset()
    .mockResolvedValue([null, { ok: true }] as never);
  vi.mocked(confirmAction).mockReset().mockResolvedValue(true);
  vi.mocked(toast).mockReset();
});
afterEach(() => friends.close());

test("only the Admin has the switch, on everyone else, Oda included", async () => {
  await show(albumOf());
  await openSheet("Home");
  expect(shown()).toEqual({ isOn: "true", line: WHAT_IT_DOES });
  friends.close();
  await openSheet("Oda");
  expect(host.querySelector("dialog")).not.toBeNull();
  expect(takeOutSwitch()).not.toBeNull();
  friends.close();
  await show(albumOf({ role: "member" }));
  await openSheet("Home");
  expect(host.querySelector("dialog")).not.toBeNull();
  expect(takeOutSwitch()).toBeNull();
});

test("there is no switch while the phone has not read who the person is", async () => {
  await show(albumOf({ identities: [] }));
  await openSheet("Home");
  expect(host.querySelector("dialog")).not.toBeNull();
  expect(takeOutSwitch()).toBeNull();
});

test("the switch is on by default, and the line under it says what it covers", async () => {
  await show(albumOf());
  await openSheet("Home");
  expect(shown()).toEqual({ isOn: "true", line: WHAT_IT_DOES });
});

test("tapping flips the switch at once and saves it by identity, with no toast on success", async () => {
  await show(albumOf());
  await openSheet("Home");
  takeOutSwitch()?.click();
  expect(shown().isOn).toBe("false");
  expect(gateway.setMayTakeOut).toHaveBeenCalledWith({
    folderId: "f1",
    identity: HOME,
    allowed: false,
  });
  await show(albumOf({ staysFor: [HOME] }));
  expect(shown().isOn).toBe("false");
  takeOutSwitch()?.click();
  expect(gateway.setMayTakeOut).toHaveBeenLastCalledWith({
    folderId: "f1",
    identity: HOME,
    allowed: true,
  });
  await vi.waitFor(() => expect(gateway.setMayTakeOut).toHaveBeenCalledTimes(2));
  expect(toast).not.toHaveBeenCalled();
});

test("off for one person leaves it on for another", async () => {
  await show(albumOf({ staysFor: [HOME] }));
  await openSheet("Home");
  expect(shown().isOn).toBe("false");
  friends.close();
  await openSheet("Work");
  expect(shown().isOn).toBe("true");
});

test("a change that could not be saved puts the switch back and says so", async () => {
  await show(albumOf());
  await openSheet("Home");
  vi.mocked(gateway.setMayTakeOut).mockResolvedValue([new Error("disk full"), null] as never);
  takeOutSwitch()?.click();
  expect(shown().isOn).toBe("false");
  await vi.waitFor(() => expect(shown()).toEqual({ isOn: "true", line: WHAT_IT_DOES }));
  expect(toast).toHaveBeenCalledWith("Couldn't change the setting for “Home”. Try again.");
});

test("the person sees on their own row that their photos stay in Justus", async () => {
  const line = () => host.querySelector("[data-photos-stay]")?.textContent?.trim();
  await show(albumOf({ role: "member", photosStay: true }));
  expect(line()).toBe(PHOTOS_STAY);
  const others = [...host.querySelectorAll("[data-member-key]")].filter(
    (row) => !row.textContent?.includes("Me"),
  );
  expect(others.length).toBeGreaterThan(0);
  for (const row of others) expect(row.querySelector("[data-photos-stay]")).toBeNull();
  await show(albumOf({ role: "member" }));
  expect(line()).toBeUndefined();
});
