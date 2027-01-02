// @vitest-environment happy-dom
import type { ComputersSummary, OwnComputer } from "@justus/core";
import { html, render } from "lit-html";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { copy } from "../../copy/copy";
import { foldersActor } from "../../machines/folders-machine";
import { friendsActor } from "../../machines/friends-machine";
import { computersRead } from "../../machines/own-computer/own-computers-machine";
import {
  computerCodeActor,
  isOwnComputerOnline,
  ownComputersActor,
} from "../../machines/own-computer/own-computers";
import { shownCodeRead } from "../../machines/own-computer/shown-code-machine";
import { homeComputersView } from "../home-computers";

const HOME = "0c".repeat(32);
const ADA = { identity: "0a".repeat(32), name: "Ada", isShutOut: false };
const CODE = {
  secret: "c0".repeat(32),
  computer: HOME,
  name: "Home Mac",
  endsAt: Date.now() + 60_000,
};
const MAC: OwnComputer = {
  identity: HOME,
  name: "Home Mac",
  isOnline: true,
  saves: { photosLeft: 0, albumsLeft: 0, albumsOff: 0 },
};

/** Sends a summary to the computers machine. */
function read(summary: Partial<ComputersSummary>): void {
  ownComputersActor.send(
    computersRead.create({ summary: { isComputer: false, computers: [], ...summary } }),
  );
}

/** Lets the watched views draw again after a change. */
function settle(): Promise<void> {
  return new Promise((done) => setTimeout(done, 0));
}

let host: HTMLElement;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  vi.spyOn(foldersActor, "snapshot").mockReturnValue({
    path: ["showingAlbums"],
    context: { folders: [], archived: [] },
  } as never);
  vi.spyOn(friendsActor, "snapshot").mockReturnValue({ context: { friends: {} } } as never);
});

afterEach(() => {
  read({ isComputer: false, computers: [] });
  vi.restoreAllMocks();
  host.remove();
});

async function show(): Promise<void> {
  render(html`<main>${homeComputersView()}</main>`, host);
  await settle();
}

describe("a phone that can be a backup", () => {
  test("offers to show its code, and still adds a backup", async () => {
    read({ canShowCode: true });
    await show();
    expect([
      host.querySelector("[data-phone-as-backup] [data-show-code]") !== null,
      host.querySelector("[data-add-computer]") !== null,
    ]).toEqual([true, true]);
  });

  test("showing the code is its main button, and adding a backup is not", async () => {
    read({ canShowCode: true });
    await show();
    const buttons = [...host.querySelectorAll(".ui-btn-primary")];
    expect(buttons.map((each) => each.textContent?.trim())).toEqual([
      copy("own_computers.show_code"),
    ]);
  });

  test("without canShowCode it offers nothing of the kind", async () => {
    read({});
    await show();
    expect(host.querySelector("[data-phone-as-backup]")).toBeNull();
  });

  test("with a code it shows the code part, and no add button", async () => {
    read({ canShowCode: true, code: CODE });
    await show();
    expect([
      host.querySelector("main h2")?.textContent?.trim(),
      host.querySelector("[data-add-computer]"),
    ]).toEqual([copy("own_computers.save_here"), null]);
  });

  test("says it when the time of its code is over", async () => {
    read({ canShowCode: true });
    computerCodeActor.send(shownCodeRead.create({ code: CODE }));
    computerCodeActor.send(shownCodeRead.create({}));
    await show();
    expect(host.querySelector("[data-phone-as-backup] [role=status]")?.textContent?.trim()).toBe(
      copy("own_computers.code_ran_out"),
    );
  });
});

describe("whose phone it is", () => {
  test("a phone with an owner says to start over with this phone", async () => {
    read({ owner: ADA });
    await show();
    expect(host.querySelector("[data-start-over]")?.textContent?.trim()).toBe(
      copy("own_computers.start_over", { here: "this phone" }),
    );
  });

  test("a computer with an owner says to start over with this computer", async () => {
    read({ isComputer: true, owner: ADA });
    await show();
    expect(host.querySelector("[data-start-over]")?.textContent?.trim()).toBe(
      copy("own_computers.start_over", { here: "this computer" }),
    );
  });
});

describe("the phone glyph on a backup", () => {
  test.each([
    ["a phone", { ...MAC, isPhone: true as const }, 1],
    ["a computer", MAC, 0],
  ])("is drawn or not in the row of %s", async (_what, backup, count) => {
    read({ computers: [backup] });
    await show();
    const glyphs = host.querySelectorAll("[data-own-computer] [data-testid='phone-glyph']");
    expect(glyphs.length).toBe(count);
  });
});

describe("isOwnComputerOnline on a phone", () => {
  test("is false on a phone that has an owner, even when a computer is online", () => {
    read({ owner: ADA, computers: [MAC] });
    expect(isOwnComputerOnline()).toBe(false);
  });
});
