// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

const hoisted = vi.hoisted(() => ({
  send: vi.fn(),
  block: vi.fn(),
  toast: vi.fn(),
  folders: [] as {
    id: string;
    ledByLostPhone?: "yours" | "theirs";
    notice?: { kind: "removed" | "oldVersion" };
  }[],
  outputs: {} as Record<string, (e: { type: string; payload?: unknown }) => void>,
}));
vi.mock("../machines/report-machine", () => ({
  report: { send: hoisted.send },
  reportActor: {},
}));
vi.mock("../machines/blocks-machine", () => ({
  blocks: { block: hoisted.block, unblock: vi.fn() },
}));
vi.mock("../machines/folders-machine", () => ({
  foldersActor: { snapshot: () => ({ context: { folders: hoisted.folders } }) },
}));
vi.mock("./toast", () => ({ toast: hoisted.toast }));
vi.mock("@mantaq/sugar", () => ({
  onOutput: (_actor: unknown, fn: (typeof hoisted.outputs)[string]) => {
    hoisted.outputs.reporter = fn;
  },
}));

import { openReportSheet } from "./report-sheet";

const input = {
  folderId: "folder-1",
  about: { driveKey: "drive-secret-key", photoId: "photo-9" },
  name: "Ana",
  identity: "ident-ana",
};

function dialog(): HTMLDialogElement {
  const el = document.querySelector("dialog");
  if (!el) throw new Error("no dialog");
  return el;
}
function pick(reason: string) {
  const radio = dialog().querySelector<HTMLInputElement>(`[data-report-reason][value="${reason}"]`);
  if (!radio) throw new Error("no radio");
  radio.checked = true;
  radio.dispatchEvent(new Event("change", { bubbles: true }));
}
function done(): HTMLButtonElement {
  return dialog().querySelector<HTMLButtonElement>("[data-report-done]")!;
}

beforeEach(() => {
  document.body.innerHTML = "";
  hoisted.folders = [{ id: "folder-1" }];
  hoisted.send.mockReset();
  hoisted.block.mockReset();
  hoisted.toast.mockReset();
});

describe("report sheet", () => {
  test("Done stays disabled until a reason is chosen", () => {
    openReportSheet(input);
    expect(done().disabled).toBe(true);
    pick("spam");
    expect(done().disabled).toBe(false);
  });

  test("note is capped at 500 characters", () => {
    openReportSheet(input);
    const note = dialog().querySelector("[data-report-note]");
    expect(note?.getAttribute("maxlength")).toBe("500");
  });

  test("also-block is on by default and blocks the person on Done", () => {
    openReportSheet(input);
    expect(dialog().querySelector<HTMLInputElement>("[data-report-block]")?.checked).toBe(true);
    pick("harassment");
    done().click();
    expect(hoisted.send).toHaveBeenCalledWith({
      folderId: "folder-1",
      about: { driveKey: "drive-secret-key", photoId: "photo-9" },
      reason: "harassment",
    });
    expect(hoisted.block).not.toHaveBeenCalled();
    hoisted.outputs.reporter({ type: "REPORTED" });
    expect(hoisted.block).toHaveBeenCalledWith("ident-ana", "Ana");
  });

  test("REPORT_FAILED means no block, even with the box checked", () => {
    openReportSheet(input);
    pick("spam");
    done().click();
    hoisted.outputs.reporter({ type: "REPORT_FAILED" });
    expect(hoisted.block).not.toHaveBeenCalled();
  });

  test("empty identity hides the also-block checkbox and never blocks", () => {
    openReportSheet({ ...input, identity: "" });
    expect(dialog().querySelector("[data-report-block]")).toBeNull();
    pick("spam");
    done().click();
    hoisted.outputs.reporter({ type: "REPORTED" });
    expect(hoisted.send).toHaveBeenCalledOnce();
    expect(hoisted.block).not.toHaveBeenCalled();
  });

  test("unchecking also-block means no block", () => {
    openReportSheet(input);
    const box = dialog().querySelector<HTMLInputElement>("[data-report-block]")!;
    box.checked = false;
    box.dispatchEvent(new Event("change", { bubbles: true }));
    pick("spam");
    done().click();
    hoisted.outputs.reporter({ type: "REPORTED" });
    expect(hoisted.send).toHaveBeenCalledOnce();
    expect(hoisted.block).not.toHaveBeenCalled();
  });

  test("support mailto names the reason only, never a key", () => {
    openReportSheet(input);
    pick("violence");
    const href = dialog().querySelector("[data-report-support]")?.getAttribute("href") ?? "";
    expect(href.startsWith("mailto:cankodeas@gmail.com?subject=Report")).toBe(true);
    expect(href).not.toContain("drive-secret-key");
    expect(href).not.toContain("photo-9");
    expect(href).not.toContain("ident-ana");
  });

  test.each([
    { ledByLostPhone: "yours" },
    { ledByLostPhone: "theirs" },
    { notice: { kind: "removed" } },
    { notice: { kind: "oldVersion" } },
  ] as const)(
    "without an Admin who gets it (%o) nothing is reported: the mail to support is left, and the block",
    (why) => {
      hoisted.folders = [{ id: "folder-1", ...why }];
      openReportSheet(input);
      expect(dialog().querySelector("[data-report-done], [data-report-note]")).toBeNull();
      pick("violence");
      const mails = dialog().querySelectorAll<HTMLAnchorElement>("[data-report-support]");
      expect(mails).toHaveLength(1);
      expect(mails[0].href).toMatch(/^mailto:.*&body=/);
      mails[0].addEventListener("click", (e) => e.preventDefault());
      mails[0].click();
      expect(hoisted.send).not.toHaveBeenCalled();
      expect(hoisted.block).toHaveBeenCalledWith("ident-ana", "Ana");
      expect(document.querySelector("dialog")).toBeNull();
    },
  );

  test("toasts on REPORTED and REPORT_FAILED", () => {
    openReportSheet(input);
    hoisted.outputs.reporter({ type: "REPORTED" });
    expect(hoisted.toast).toHaveBeenLastCalledWith("Reported to the album's Admin");
    hoisted.outputs.reporter({ type: "REPORT_FAILED" });
    expect(hoisted.toast).toHaveBeenLastCalledWith("Couldn't send the report. Try again.");
  });
});
