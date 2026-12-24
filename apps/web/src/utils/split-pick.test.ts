import { expect, test } from "vite-plus/test";
import { splitPick } from "./split-pick";

const failed = (id: string) => ({ id, name: `${id}.mov`, error: "unreadable" as const });

test("a mixed pick is split by kind, and each kind keeps its picked order", () => {
  const split = splitPick([
    { kind: "video", ...failed("one") },
    { kind: "photo", path: "/b.jpg", name: "b.jpg" },
    { kind: "video", ...failed("two") },
    { kind: "photo", path: "/a.jpg" },
  ]);
  expect(split).toEqual({
    photos: [
      { kind: "path", path: "/b.jpg", name: "b.jpg" },
      { kind: "path", path: "/a.jpg" },
    ],
    videos: [failed("one"), failed("two")],
  });
});

test("an empty pick holds nothing", () => {
  expect(splitPick([])).toEqual({ photos: [], videos: [] });
});
