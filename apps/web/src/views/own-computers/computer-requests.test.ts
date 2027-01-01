// @vitest-environment happy-dom
import type { AlbumHelper, FolderSummary, OwnComputer } from "@justus/core";
import { html, render } from "lit-html";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { gateway } from "../../gateway";
import { folders, foldersActor } from "../../machines/folders-machine";
import { ownComputers, readOwnComputers } from "../../machines/own-computer/own-computers";
import { computerSwitch } from "../computer-switch";
import { confirmAction } from "../confirm";
import { computerSheet } from "./computer-sheet";

vi.mock("../confirm", () => ({ confirmAction: vi.fn() }));
vi.mock("../../gateway", () => ({
  gateway: {
    computers: { read: vi.fn() },
    folders: vi.fn(),
    setHelper: vi.fn(),
    friends: {
      words: (identity: string) => {
        const head = identity.slice(0, 2);
        return Promise.resolve([undefined, { words: { theirs: `id of ${head}`, yours: "" } }]);
      },
      ownWords: () => Promise.resolve([undefined, { words: "own words" }]),
    },
  },
}));

const HOME_MAC: OwnComputer = { identity: "a".repeat(64), name: "Home Mac", isOnline: true };
const HELPING: AlbumHelper = {
  answersOnTheWay: 0,
  connected: true,
  identity: HOME_MAC.identity,
  name: "Home Mac",
  state: "waiting",
};
const WHO_CAN_SEE =
  "When it's on, anyone with an invite link can see its name and internet address.";
const LABEL = "Take join requests while your phone is off";

const sheetHost = document.createElement("div");
const personHost = document.createElement("div");

/** The backend now says this about the one album. */
async function show(change: Partial<FolderSummary>): Promise<void> {
  const album = { id: "f1", name: "Trip", role: "creator", shareKey: "s", ...change };
  vi.mocked(gateway.folders).mockResolvedValue([
    null,
    { activeFolderId: "f1", folders: [album] },
  ] as never);
  folders.refresh();
  await foldersActor.settled();
}

function switchesIn(host: HTMLElement): HTMLButtonElement[] {
  return [...host.querySelectorAll<HTMLButtonElement>("[role=switch]")];
}

function isOn(host: HTMLElement): string | null | undefined {
  return switchesIn(host)[0]?.getAttribute("aria-checked");
}

/** The switch on the sheet: its label, on or off, and the text under it. */
function shown() {
  function text(selector: string): string | undefined {
    return sheetHost.querySelector(selector)?.textContent?.replaceAll(/\s+/g, " ").trim();
  }
  return {
    label: text("[role=switch]"),
    isOn: isOn(sheetHost),
    line: text("#person-computer-line"),
  };
}

beforeEach(async () => {
  document.body.append(sheetHost, personHost);
  vi.mocked(gateway.setHelper)
    .mockReset()
    .mockResolvedValue([null, { ok: true }] as never);
  vi.mocked(confirmAction).mockReset().mockResolvedValue(true);
  vi.mocked(gateway.computers.read).mockResolvedValue([
    null,
    { isComputer: false, computers: [HOME_MAC] },
  ] as never);
  await readOwnComputers();
  render(html`${computerSheet()}`, sheetHost);
  ownComputers.open(HOME_MAC.identity);
});

afterEach(() => {
  ownComputers.close();
  render(null, personHost);
});

test("the Admin of an album has one switch on their computer's sheet, and nobody else has any", async () => {
  await show({ role: "member" });
  expect(sheetHost.querySelector("dialog")).not.toBeNull();
  expect(switchesIn(sheetHost)).toHaveLength(0);
  await show({});
  expect(switchesIn(sheetHost)).toHaveLength(1);
  expect(shown()).toEqual({ label: LABEL, isOn: "false", line: WHO_CAN_SEE });
});

test("turning it on shows waiting at once, then ready, and off ends it", async () => {
  await show({});
  switchesIn(sheetHost)[0]?.click();
  const waiting = "Waiting for Home Mac. If this stays, update Justus there.";
  expect(shown()).toEqual({ label: LABEL, isOn: "true", line: `${waiting} ${WHO_CAN_SEE}` });
  expect(gateway.setHelper).toHaveBeenCalledWith(HOME_MAC.identity);
  await show({ helper: { ...HELPING, state: "ready" } });
  expect(shown().line).toBe(`Ready. ${WHO_CAN_SEE}`);
  switchesIn(sheetHost)[0]?.click();
  expect(gateway.setHelper).toHaveBeenLastCalledWith(null);
  expect(shown().isOn).toBe("false");
});

test("using it in place of another computer asks first", async () => {
  await show({ helper: { ...HELPING, identity: "b".repeat(64), name: "Work" } });
  vi.mocked(confirmAction).mockResolvedValue(false);
  switchesIn(sheetHost)[0]?.click();
  expect(confirmAction).toHaveBeenCalledWith({
    cancelLabel: "Cancel",
    confirmLabel: "Use Home Mac",
    title: "Use Home Mac instead of Work?",
  });
  await Promise.resolve();
  expect(gateway.setHelper).not.toHaveBeenCalled();
});

test("a computer that is also one of the album's people has the same state on both sheets", async () => {
  await show({});
  render(html`${computerSwitch({ identity: HOME_MAC.identity, name: "Mac" })}`, personHost);
  expect([isOn(sheetHost), isOn(personHost)]).toEqual(["false", "false"]);
  switchesIn(personHost)[0]?.click();
  expect([isOn(sheetHost), isOn(personHost)]).toEqual(["true", "true"]);
  await show({ helper: { ...HELPING, state: "ready" } });
  expect([isOn(sheetHost), isOn(personHost)]).toEqual(["true", "true"]);
  switchesIn(sheetHost)[0]?.click();
  expect([isOn(sheetHost), isOn(personHost)]).toEqual(["false", "false"]);
});
