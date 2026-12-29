// @vitest-environment happy-dom
import { render } from "lit-html";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

const hoisted = vi.hoisted(() => ({
  open: true,
  list: [] as unknown[],
  act: vi.fn(),
  dismiss: vi.fn(),
  confirm: vi.fn(),
  toast: vi.fn(),
  photos: [] as unknown[],
}));
vi.mock("../machines/flags-machine", () => ({
  flags: {
    act: hoisted.act,
    dismiss: hoisted.dismiss,
    closeSheet: vi.fn(),
  },
  flagsActor: {},
  flagActionFailed: { is: ({ type }: { type: string }) => type === "FLAG_ACTION_FAILED" },
  reportedPersonRemoved: { is: () => false },
  flagsFolderId: () => "trip",
  flagsList: () => hoisted.list,
  flagsSheetOpen: () => hoisted.open,
}));
vi.mock("../machines/gallery-machine", () => ({
  galleryActor: {
    snapshot: () => ({ context: { photos: [] } }),
    on: () => () => undefined,
  },
  galleryViewModel: () => ({ photos: hoisted.photos }),
}));
vi.mock("./confirm", () => ({ confirmAction: hoisted.confirm }));
vi.mock("./toast", () => ({ toast: hoisted.toast }));
vi.mock("@mantaq/sugar", () => ({ onOutput: vi.fn() }));

import { onOutput } from "@mantaq/sugar";
import { flagsActor } from "../machines/flags-machine";
import { copy } from "../copy/copy";
import { notAllowedYetText } from "./own-computers/not-allowed-yet";
import { reportsSheet } from "./reports-sheet";

/** What the sheet does with an output of the reports machine. */
const heard = vi.mocked(onOutput).mock.calls.find(([actor]) => {
  return (actor as unknown) === flagsActor;
})?.[1] as (output: object) => void;

const withPhoto = {
  id: "flag-1",
  at: 2,
  from: { name: "Ana" },
  about: { name: "Ben", photoId: "photo-9", driveKey: "drive-secret-key" },
  reason: "spam",
  note: "looks like an ad",
};
const memberOnly = {
  id: "flag-2",
  at: 1,
  from: { name: "Cy" },
  about: { name: "Dee", driveKey: "drive-other" },
  reason: "harassment",
};

function mount() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  render(reportsSheet(), host);
  return host;
}
function row(id: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(`li[data-report-id="${id}"]`);
  if (!el) throw new Error(`no row ${id}`);
  return el;
}
function button(scope: ParentNode, attr: string): HTMLButtonElement {
  const el = scope.querySelector<HTMLButtonElement>(`[${attr}]`);
  if (!el) throw new Error(`no button ${attr}`);
  return el;
}

beforeEach(() => {
  document.body.innerHTML = "";
  hoisted.open = true;
  hoisted.list = [withPhoto, memberOnly];
  hoisted.photos = [];
  hoisted.act.mockReset();
  hoisted.dismiss.mockReset();
  hoisted.confirm.mockReset().mockResolvedValue(true);
  hoisted.toast.mockReset();
});

describe("reports sheet", () => {
  test("lists each report with reporter, about, reason and note", () => {
    mount();
    const first = row("flag-1");
    expect(first.textContent).toContain("Ana");
    expect(first.textContent).toContain("Ben");
    expect(first.querySelector("[data-report-reason]")).not.toBeNull();
    expect(first.textContent).toContain("looks like an ad");
    const second = row("flag-2");
    expect(second.textContent).toContain("Cy");
    expect(second.textContent).toContain("Dee");
    expect(second.querySelector("[data-report-note]")).toBeNull();
  });

  test("Remove photo or video only shows when the report is about a photo", () => {
    mount();
    expect(row("flag-1").querySelector("[data-report-remove-photo]")).not.toBeNull();
    expect(row("flag-2").querySelector("[data-report-remove-photo]")).toBeNull();
  });

  test("Remove photo or video confirms, then calls flags.act with the photo action", async () => {
    mount();
    button(row("flag-1"), "data-report-remove-photo").click();
    await vi.waitFor(() => expect(hoisted.act).toHaveBeenCalled());
    expect(hoisted.confirm).toHaveBeenCalledOnce();
    expect(hoisted.act).toHaveBeenCalledWith({ id: "flag-1", action: "removePhoto" });
    expect(hoisted.dismiss).not.toHaveBeenCalled();
  });

  test("a new phone that can't delete the reported photo yet says why", () => {
    hoisted.photos = [{ id: "photo-9", folderId: "trip", name: "beach.jpg" }];
    const payload = { message: "too soon", photoId: "photo-9" };
    const code = "justus.photos/new-phone-cannot-delete-yet";
    heard({ type: "FLAG_ACTION_FAILED", payload: { ...payload, code } });
    expect(hoisted.toast).toHaveBeenLastCalledWith(
      notAllowedYetText({ action: "delete", name: "beach.jpg" }),
    );
    heard({ type: "FLAG_ACTION_FAILED", payload });
    expect(hoisted.toast).toHaveBeenLastCalledWith(copy("reports_sheet.action_failed"));
  });

  test("Remove from album confirms, then calls flags.act with the member action", async () => {
    mount();
    button(row("flag-2"), "data-report-remove-member").click();
    await vi.waitFor(() => expect(hoisted.act).toHaveBeenCalled());
    expect(hoisted.act).toHaveBeenCalledWith({ id: "flag-2", action: "removeMember" });
  });

  test("Remove from album says which originals nobody can get after it, and only for originals", async () => {
    const dee = { key: "drive-other", name: "Dee" };
    const nobody = { others: [], quiet: [], unsure: [], waiting: [], previews: [], former: [] };
    const photo = {
      id: "p",
      folderId: "trip",
      member: dee,
      holders: { kind: "inAlbum", here: true, ...nobody, waiting: [dee] },
    };
    const original = { v: 1, format: "heic", bytes: 5, hdr: "no" };
    const lastCopy = {
      ...photo,
      id: "q",
      member: { key: "k0", name: "Ada" },
      holders: { kind: "inAlbum", here: false, ...nobody, others: [dee] },
    };
    const access = "They lose access to this album. This report is dismissed too.";
    mount();
    hoisted.photos = [photo, lastCopy];
    button(row("flag-2"), "data-report-remove-member").click();
    hoisted.photos = [
      { ...photo, original },
      { ...lastCopy, original },
    ];
    button(row("flag-2"), "data-report-remove-member").click();
    await vi.waitFor(() => expect(hoisted.act).toHaveBeenCalledTimes(2));
    expect(hoisted.confirm.mock.calls.map(([asked]) => asked.detail)).toEqual([
      access,
      [
        "1 photo Dee added isn't on Dee's phone, and is gone for everyone after this.",
        "1 photo may be only on Dee's phone, and gone for everyone else after this.",
        access,
        "The 1 photo Dee added leaves this album on your phone now.",
      ].join("\n"),
    ]);
  });

  test("declined confirmation sends no action", async () => {
    hoisted.confirm.mockResolvedValue(false);
    mount();
    button(row("flag-1"), "data-report-remove-photo").click();
    await vi.waitFor(() => expect(hoisted.confirm).toHaveBeenCalled());
    await Promise.resolve();
    expect(hoisted.act).not.toHaveBeenCalled();
  });

  test("Dismiss calls flags.dismiss with the report id and no confirmation", () => {
    mount();
    button(row("flag-2"), "data-report-dismiss").click();
    expect(hoisted.dismiss).toHaveBeenCalledWith("flag-2");
    expect(hoisted.confirm).not.toHaveBeenCalled();
    expect(hoisted.act).not.toHaveBeenCalled();
  });

  test("renders nothing while the sheet is closed", () => {
    hoisted.open = false;
    const host = mount();
    expect(host.querySelector("dialog")).toBeNull();
    expect(host.children.length).toBe(0);
  });
});
