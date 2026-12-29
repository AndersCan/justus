import { describe, expect, test } from "vite-plus/test";
import type { FolderSummary, SyncStatus } from "@justus/core";
import { batchSummary, imageFiles, otherFiles, planAdd, videoFiles } from "./add-photos";

const album = (id: string, extra: Partial<FolderSummary> = {}) =>
  ({ id, name: id, role: "member", members: 1, ...extra }) as FolderSummary;

describe("planAdd", () => {
  test("the album on screen takes the photos", () => {
    expect(planAdd("a", [album("a"), album("b")], null)).toEqual({ kind: "direct", folderId: "a" });
  });

  test("a Viewer's album and a pending join cannot take photos", () => {
    const viewer = album("a", { role: "reader" });
    expect(planAdd("a", [viewer], null)).toEqual({ kind: "viewer", album: viewer });
    const pending = album("p", { pending: true });
    expect(planAdd("p", [pending], null)).toEqual({ kind: "pending", album: pending });
  });

  test("an album the lost phone led cannot take photos on the new one", () => {
    const led = album("a", {
      role: "reader",
      ledByLostPhone: "yours",
      invite: { code: "c", owner: "o" },
    });
    expect(planAdd("a", [led], null)).toEqual({ kind: "viewer", album: led });
    const theirs = album("a", { role: "member", ledByLostPhone: "theirs" });
    expect(planAdd("a", [theirs], null).kind).toBe("direct");
  });

  describe("a reader who joined through an ask", () => {
    const joined = album("a", { role: "reader", invite: { code: "c", owner: "o" } } as never);
    const status = (id: string, members: { viewer?: boolean }[]) =>
      ({ folder: { id }, members }) as unknown as SyncStatus;

    test("is a Viewer once their own entry says so", () => {
      expect(planAdd("a", [joined], status("a", [{ viewer: true }, {}]))).toEqual({
        kind: "viewer",
        album: joined,
      });
    });
    test("is unknown without the flag, with it on someone else, for another album, or with no status", () => {
      const unknown = { kind: "unknown", album: joined };
      expect(planAdd("a", [joined], status("a", [{}, {}]))).toEqual(unknown);
      expect(planAdd("a", [joined], status("a", [{}, { viewer: true }]))).toEqual(unknown);
      expect(planAdd("a", [joined], status("b", [{ viewer: true }]))).toEqual(unknown);
      expect(planAdd("a", [joined], null)).toEqual(unknown);
    });
    test("is a Viewer when removed", () => {
      const removed = { ...joined, notice: { kind: "removed" } } as FolderSummary;
      expect(planAdd("a", [removed], null).kind).toBe("viewer");
    });
  });
});

describe("batchSummary", () => {
  test("counts what was added", () => {
    expect(batchSummary({ added: 1, duplicates: 0, failed: [] }, "Trip")).toBe("Added to Trip");
    expect(batchSummary({ added: 12, duplicates: 2, failed: [] }, "Trip")).toBe(
      "Added 12 to Trip · 2 already there",
    );
  });

  test("a re-add of photos already there says so", () => {
    expect(batchSummary({ added: 0, duplicates: 3, failed: [] }, "Trip")).toBe(
      "Those are already in Trip",
    );
  });

  test("failures lead", () => {
    expect(batchSummary({ added: 3, duplicates: 0, failed: [1, 2] }, "Trip")).toBe(
      "2 couldn't be added. 3 added to Trip.",
    );
    expect(batchSummary({ added: 0, duplicates: 0, failed: [1] }, "Trip")).toBe(
      "1 couldn't be added to Trip.",
    );
  });
});

test("imageFiles keeps only images", () => {
  const files = [
    new File(["x"], "a.jpg", { type: "image/jpeg" }),
    new File(["x"], "notes.txt", { type: "text/plain" }),
  ];
  expect(imageFiles(files).map((f) => f.name)).toEqual(["a.jpg"]);
});

describe("telling photos and videos from other files", () => {
  const file = (name: string, type = "") => new File(["x"], name, { type });

  test("a file whose type the browser does not know goes by its name", () => {
    const files = [file("IMG_1.HEIC"), file("clip.MOV"), file("a.jpg", "application/octet-stream")];
    expect(imageFiles(files).map(({ name }) => name)).toEqual(["IMG_1.HEIC", "a.jpg"]);
    expect(videoFiles(files).map(({ name }) => name)).toEqual(["clip.MOV"]);
    expect(otherFiles(files)).toEqual([]);
  });

  test("what is neither is an other file, whatever its name says", () => {
    const files = [file("notes.txt", "text/plain"), file("folder"), file("page.jpg", "text/html")];
    expect([...imageFiles(files), ...videoFiles(files)]).toEqual([]);
    expect(otherFiles(files)).toEqual(files);
  });
});
