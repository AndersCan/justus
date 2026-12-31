import { describe, expect, test } from "vite-plus/test";
import { createDownloadFirst } from "./download-first";
import type { FileToKeep } from "./keep-files";

const photosFirst = { videosFirst: false };
const videosFirst = { videosFirst: true };

function file(id: string): FileToKeep {
  return { id, path: `/photos/${id}`, driveKey: "ada", size: 1, isVideo: false };
}

function video(id: string): FileToKeep {
  return { id, path: `/photos/${id}`, driveKey: "ada", size: 1, isVideo: true };
}

describe("the ids to fetch first", () => {
  test("a put id comes first, and each id once", () => {
    const downloadFirst = createDownloadFirst();
    downloadFirst.put("a");
    downloadFirst.put("b");
    downloadFirst.put("a");
    expect(downloadFirst.ids()).toEqual(["a", "b"]);
  });

  test("the file under way comes right after a put id, unless it is that id", () => {
    const downloadFirst = createDownloadFirst();
    downloadFirst.put("c");
    downloadFirst.runStarts(photosFirst);
    downloadFirst.fileStarts(file("a"));
    downloadFirst.put("b");
    expect(downloadFirst.ids()).toEqual(["b", "a", "c"]);
    downloadFirst.put("a");
    expect(downloadFirst.ids()).toEqual(["a", "b", "c"]);
  });
});

describe("when a run is overtaken", () => {
  test("nothing is overtaken until the album is listed again", () => {
    const downloadFirst = createDownloadFirst();
    downloadFirst.put("a");
    downloadFirst.runStarts(photosFirst);
    expect(downloadFirst.isOvertaken()).toBe(false);
  });

  test("no files, or the first under way, do not overtake", () => {
    const downloadFirst = createDownloadFirst();
    downloadFirst.put("a");
    downloadFirst.runStarts(photosFirst);
    downloadFirst.fileStarts(file("a"));
    downloadFirst.listed([], photosFirst);
    expect(downloadFirst.isOvertaken()).toBe(false);
    downloadFirst.listed([file("a")], photosFirst);
    expect(downloadFirst.isOvertaken()).toBe(false);
  });

  test("a file this run tried does not overtake, until it is put again", () => {
    const downloadFirst = createDownloadFirst();
    downloadFirst.runStarts(photosFirst);
    downloadFirst.fileStarts(file("a"));
    downloadFirst.fileStarts(file("b"));
    downloadFirst.listed([file("a"), file("b")], photosFirst);
    expect(downloadFirst.isOvertaken()).toBe(false);
    downloadFirst.put("a");
    downloadFirst.listed([file("a"), file("b")], photosFirst);
    expect(downloadFirst.isOvertaken()).toBe(true);
  });

  test("a first file that is one of the ids overtakes, a later one does not", () => {
    const downloadFirst = createDownloadFirst();
    downloadFirst.put("z");
    downloadFirst.runStarts(photosFirst);
    downloadFirst.fileStarts(file("x"));
    downloadFirst.listed([file("y"), file("z")], photosFirst);
    expect(downloadFirst.isOvertaken()).toBe(false);
    downloadFirst.listed([file("z"), file("y")], photosFirst);
    expect(downloadFirst.isOvertaken()).toBe(true);
  });

  test("with videos first, a video overtakes a file under way that is no video", () => {
    const downloadFirst = createDownloadFirst();
    downloadFirst.runStarts(videosFirst);
    downloadFirst.fileStarts(file("photo"));
    downloadFirst.listed([video("video")], videosFirst);
    expect(downloadFirst.isOvertaken()).toBe(true);
  });

  test("with videos first, no video overtakes a video under way", () => {
    const downloadFirst = createDownloadFirst();
    downloadFirst.runStarts(videosFirst);
    downloadFirst.fileStarts(video("first-video"));
    downloadFirst.listed([video("second-video")], videosFirst);
    expect(downloadFirst.isOvertaken()).toBe(false);
  });

  test("without videos first, a video does not overtake a photo", () => {
    const downloadFirst = createDownloadFirst();
    downloadFirst.runStarts(photosFirst);
    downloadFirst.fileStarts(file("photo"));
    downloadFirst.listed([video("video")], photosFirst);
    expect(downloadFirst.isOvertaken()).toBe(false);
  });

  test("a changed videosFirst overtakes, in either direction", () => {
    const downloadFirst = createDownloadFirst();
    downloadFirst.runStarts(photosFirst);
    downloadFirst.fileStarts(file("photo"));
    downloadFirst.listed([file("other")], videosFirst);
    expect(downloadFirst.isOvertaken()).toBe(true);
    downloadFirst.listed([file("other")], photosFirst);
    expect(downloadFirst.isOvertaken()).toBe(false);
  });

  test("a tried file the list lacks is not tried any more", () => {
    const downloadFirst = createDownloadFirst();
    downloadFirst.runStarts(videosFirst);
    downloadFirst.fileStarts(video("video"));
    downloadFirst.fileStarts(file("photo"));
    downloadFirst.listed([file("other")], videosFirst);
    downloadFirst.listed([video("video")], videosFirst);
    expect(downloadFirst.isOvertaken()).toBe(true);
  });

  test("a file this run tried does not hide the ones after it", () => {
    const downloadFirst = createDownloadFirst();
    downloadFirst.put("away");
    downloadFirst.put("refused");
    downloadFirst.runStarts(photosFirst);
    downloadFirst.fileStarts(video("refused"));
    downloadFirst.fileStarts(file("photo"));
    downloadFirst.listed([video("refused"), video("away"), file("photo")], photosFirst);
    expect(downloadFirst.isOvertaken()).toBe(true);
    downloadFirst.listed([video("refused"), video("other"), file("photo")], videosFirst);
    expect(downloadFirst.isOvertaken()).toBe(true);
    downloadFirst.listed([video("refused"), file("photo"), video("other")], photosFirst);
    expect(downloadFirst.isOvertaken()).toBe(false);
  });

  test("a run that ends is not overtaken, and a new run starts clean", () => {
    const downloadFirst = createDownloadFirst();
    downloadFirst.put("a");
    downloadFirst.runStarts(photosFirst);
    downloadFirst.listed([file("a")], photosFirst);
    expect(downloadFirst.isOvertaken()).toBe(true);
    downloadFirst.runEnds();
    expect(downloadFirst.isOvertaken()).toBe(false);
    downloadFirst.listed([file("a")], photosFirst);
    downloadFirst.runStarts(photosFirst);
    expect(downloadFirst.isOvertaken()).toBe(false);
  });
});
