import { describe, expect, test } from "vite-plus/test";
import { photoEvents } from "./events";

describe("photoEvents.photos.list", () => {
  test("a later page asks for where it starts and which list it comes from", () => {
    expect(photoEvents.photos.list(true, { from: 3, listId: "7" }).args).toEqual({
      all: true,
      from: 3,
      listId: "7",
    });
  });

  test("page one asks for nothing but the album choice", () => {
    const args = [photoEvents.photos.list(true).args, photoEvents.photos.list().args];
    expect(args).toEqual([{ all: true }, {}]);
  });
});

describe("calls that wait while a video is written", () => {
  const { photos } = photoEvents;
  const addVideoLimit = photos.addVideo({ path: "v.mp4" } as never).timeoutMs;

  test.each([
    photos.add("p.jpg"),
    photos.copyTo({} as never),
    photos.copyOut({} as never),
    photos.remove("p1", "f1"),
    photos.respond("f1", "k1", true, "member"),
    photos.respond("f1", "k1", false),
    photos.removeMember("f1", "k1"),
    photos.makeMember("f1", "k1"),
    photos.makeViewer("f1", "k1"),
    photos.putAskAway("f1", "k1", 1),
    photos.setName("Ada"),
    photos.setPicture("data:image/jpeg;base64,/9j/"),
    photos.readStaged("p.jpg"),
    photos.report("f1", { driveKey: "k1" }, "other"),
    photos.enroll("k1", "Ben"),
    photos.askToAddPhotos("f1"),
    photos.leaveAlbum("f1"),
    photos.deleteAlbum("f1"),
  ])("$event waits as long as the video may take", (call) => {
    expect(call.timeoutMs).toBe(addVideoLimit);
  });
});
