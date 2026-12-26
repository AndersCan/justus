import { expect, test, vi } from "vite-plus/test";
import { createPhotosPlugin } from "./photos-plugin";

test("deletes the three files of one picked photo at most, and only takes paths", async () => {
  const discardStaged = vi.fn();
  const plugin = createPhotosPlugin({ store: { discardStaged } as never, checkContract: true });
  const paths = [7, "copy.jpg", "thumb.jpg", "original.heic", "other.jpg"];
  const answer = await plugin.runtimes?.bare?.invoke?.(
    "photos.discardStaged",
    { paths },
    {} as never,
  );
  expect(answer).toEqual([null, {}]);
  expect(discardStaged.mock.calls).toEqual([["copy.jpg"], ["thumb.jpg"], ["original.heic"]]);
});
