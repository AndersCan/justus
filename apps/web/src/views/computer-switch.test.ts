// @vitest-environment happy-dom
import type { AlbumHelper, FolderSummary, SyncStatus } from "@justus/core";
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
  },
}));

const HOME = "a".repeat(64);
const WORK = "b".repeat(64);

const helping: AlbumHelper = {
  answersOnTheWay: 0,
  connected: true,
  identity: HOME,
  key: "k1",
  name: "Home",
  state: "waiting",
};

function albumOf(change: Partial<FolderSummary> = {}): FolderSummary {
  return {
    driveKey: "d",
    id: "f1",
    identities: [
      { identity: HOME, key: "k1" },
      { identity: WORK, key: "k2" },
      { identity: "c".repeat(64), key: "k3" },
    ],
    members: 4,
    name: "Trip",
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
      identity: "c".repeat(64),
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

function computerSwitch() {
  return host.querySelector<HTMLButtonElement>("[data-person-computer] [role=switch]");
}

/** The switch, on or off, and the text under it. */
function shown() {
  const line = host
    .querySelector("#person-computer-line")
    ?.textContent?.replaceAll(/\s+/g, " ")
    .trim();
  return { isOn: computerSwitch()?.getAttribute("aria-checked"), line };
}

/** The rows of the open sheet, from the top, by the first words in each. */
function rows() {
  const list = host.querySelector("dialog .divide-y");
  return [...(list?.children ?? [])].map((row) =>
    (row.querySelector("button, summary > span") ?? row).textContent?.trim(),
  );
}

async function openSheet(name: string) {
  const row = [...host.querySelectorAll("[data-member-key]")].find((item) =>
    item.textContent?.includes(name),
  );
  row?.querySelector<HTMLButtonElement>("[data-person-open]")?.click();
  await vi.waitFor(() => expect(host.querySelector("dialog")).not.toBeNull());
  await foldersActor.settled();
}

const WHO_CAN_SEE =
  "When it's on, anyone with an invite link can see its name and internet address.";
const OFF_LINE = `It takes join requests while your phone is off. ${WHO_CAN_SEE}`;
const WAITING_LINE = `Waiting for Home. If this stays, update Justus there. ${WHO_CAN_SEE}`;
const READY_LINE = `Ready in your albums where it can add photos. ${WHO_CAN_SEE}`;

beforeEach(() => {
  document.body.append(host);
  render(albumView("f1"), host);
  vi.mocked(gateway.setHelper)
    .mockReset()
    .mockResolvedValue([null, { ok: true }] as never);
  vi.mocked(confirmAction).mockReset().mockResolvedValue(true);
  vi.mocked(toast).mockReset();
});
afterEach(() => friends.close());

test("only the Admin has the switch, and only on somebody who can add photos", async () => {
  await show(albumOf());
  await openSheet("Home");
  expect(shown()).toEqual({ isOn: "false", line: OFF_LINE });
  friends.close();
  await openSheet("Oda");
  expect(host.querySelector("dialog")).not.toBeNull();
  expect(computerSwitch()).toBeNull();
  friends.close();
  await show(albumOf({ role: "member" }));
  await openSheet("Home");
  expect(host.querySelector("dialog")).not.toBeNull();
  expect(computerSwitch()).toBeNull();
});

test("the switch is right under the one for adding, and Remove, Report and Block are last", async () => {
  await show(albumOf());
  await openSheet("Home");
  const last = ["Add to friends", "Remove from Trip", "Report", "Block"];
  expect(rows()).toEqual([
    "Can add photos and videos",
    "Can save and share others' photos",
    "This is my computer",
    ...last,
  ]);
  friends.close();
  await openSheet("Oda");
  expect(rows()).toEqual([
    "Can add photos and videos",
    "Can save and share others' photos",
    ...last,
  ]);
  expect(host.querySelectorAll("dialog .divide-y")).toHaveLength(1);
});

test("there is no switch while the phone has not read who the person is", async () => {
  await show(albumOf({ identities: [] }));
  await openSheet("Home");
  expect(host.querySelector("dialog")).not.toBeNull();
  expect(computerSwitch()).toBeNull();
});

test("turning it on shows waiting at once, then ready, and off ends it", async () => {
  await show(albumOf());
  await openSheet("Home");
  computerSwitch()?.click();
  expect(shown()).toEqual({ isOn: "true", line: WAITING_LINE });
  expect(gateway.setHelper).toHaveBeenCalledWith(HOME);
  expect(confirmAction).not.toHaveBeenCalled();
  await show(albumOf({ helper: { ...helping, state: "ready" } }));
  expect(shown()).toEqual({ isOn: "true", line: READY_LINE });
  computerSwitch()?.click();
  expect(gateway.setHelper).toHaveBeenLastCalledWith(null);
  expect(shown().isOn).toBe("false");
});

test("a choice that could not be saved puts the switch back and says so", async () => {
  await show(albumOf());
  await openSheet("Home");
  vi.mocked(gateway.setHelper).mockResolvedValue([new Error("disk full"), null] as never);
  computerSwitch()?.click();
  expect(shown().isOn).toBe("true");
  await vi.waitFor(() => expect(shown()).toEqual({ isOn: "false", line: OFF_LINE }));
  expect(toast).toHaveBeenCalledWith("Couldn't change the setting for “Home”. Try again.");
});

test("choosing another computer asks first, and Cancel keeps the one before", async () => {
  await show(albumOf({ helper: helping }));
  await openSheet("Work");
  vi.mocked(confirmAction).mockResolvedValue(false);
  computerSwitch()?.click();
  expect(confirmAction).toHaveBeenCalledWith({
    cancelLabel: "Cancel",
    confirmLabel: "Use Work",
    title: "Use Work instead of Home?",
  });
  await Promise.resolve();
  expect(gateway.setHelper).not.toHaveBeenCalled();
  expect(shown().isOn).toBe("false");
  vi.mocked(confirmAction).mockResolvedValue(true);
  computerSwitch()?.click();
  await vi.waitFor(() => expect(gateway.setHelper).toHaveBeenCalledWith(WORK));
});

test("the album says to keep Justus open until the answers have gone, to the Admin only", async () => {
  const line = () => host.querySelector("[data-answers-on-the-way]")?.textContent?.trim();
  await show(albumOf({ helper: { ...helping, answersOnTheWay: 2, state: "ready" } }));
  expect(line()).toBe("Keep Justus open until Home has your answer.");
  await show(albumOf({ helper: { ...helping, state: "ready" } }));
  expect(line()).toBeUndefined();
  await show(albumOf({ helper: { ...helping, answersOnTheWay: 2 }, role: "member" }));
  expect(line()).toBeUndefined();
});
