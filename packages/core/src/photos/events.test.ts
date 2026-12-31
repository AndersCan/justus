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

describe("Sharing of one person", () => {
  const { photos } = photoEvents;

  test("an accept says that Sharing is off, and says nothing of it otherwise", () => {
    const off = photos.respond("f1", "k1", true, "reader", "id1", true).args;
    expect(off).toMatchObject({ role: "reader", isSharingOff: true });
    const on = photos.respond("f1", "k1", true, "reader", "id1").args;
    expect(on).not.toHaveProperty("isSharingOff");
  });

  test("a later change names the album, the person and the new setting", () => {
    const change = { folderId: "f1", memberKey: "k1", isOn: false };
    expect(photos.setSharing(change)).toMatchObject({ event: "photos.setSharing", args: change });
  });
});

test("a No says what the row showed of the ask", () => {
  const asked = { requesterName: "Ben", requestedAt: 5, viaInvite: true };
  const { args } = photoEvents.photos.respond("f1", "k1", false, undefined, "i", undefined, asked);
  expect(args).toEqual({ folderId: "f1", requesterKey: "k1", approve: false, askedBy: "i", asked });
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
    photos.setSharing({ folderId: "f1", memberKey: "k1", isOn: false }),
    photos.setCover({ folderId: "f1", cover: "k1:p1" }),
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

describe("videos first in download all", () => {
  test("a folder's download all passes videos first on", () => {
    const change = { folderId: "f1", isOn: true, mobileData: false, videosFirst: true } as const;
    expect(photoEvents.photos.setKeepAll(change).args).toEqual(change);
  });

  test("an ask passes its download all, with videos first, on", () => {
    const keepAll = { mobileData: false, videosFirst: true } as const;
    expect(photoEvents.photos.ask("c", "o", { keepAll }).args).toEqual({
      code: "c",
      owner: "o",
      keepAll,
    });
  });
});
