import { expect, test } from "vite-plus/test";
import { foldersMachine } from "../folders-machine";
import { photoAddMachine } from "../photo-add-machine";
import { addVideoMachine } from "./add-video-machine";
import { wireAddVideoToFolders, wireAddVideoToPhotoAdd } from "./wire-add-video";

const video = { id: "a", name: "a.mov", folderId: "home" };

test("photos picked with a video are added first", () => {
  const addVideo = addVideoMachine.create({});
  const photoAdd = photoAddMachine.create({
    gateway: { upload: () => new Promise(() => {}), add: () => new Promise(() => {}) } as never,
  });
  wireAddVideoToPhotoAdd(addVideo, photoAdd);
  photoAdd.send({
    type: "ADD_MANY",
    payload: { sources: [{ kind: "path", path: "/p.jpg" }], folderId: "home", via: "library" },
  } as never);
  addVideo.send({ type: "VIDEOS_PICKED", payload: { videos: [video] } });
  expect(addVideo.state.name).toBe("waitingForPhotos");
});

test("an album that becomes view-only or disappears ends its videos", () => {
  for (const folders of [[{ id: "home", name: "Home", role: "reader" }], []]) {
    const addVideo = addVideoMachine.create({});
    const albums = foldersMachine.create();
    wireAddVideoToFolders(addVideo, albums);
    const load = (list: object[]) => {
      albums.send({ type: "REFRESH" });
      albums.inject({
        type: "ALBUMS_LOADED",
        payload: { folders: list, asks: [], offers: [], activeId: null },
      } as never);
    };
    load([{ id: "home", name: "Home", role: "member" }]);
    addVideo.send({ type: "VIDEOS_PICKED", payload: { videos: [video] } });
    load(folders);
    expect(addVideo.snapshot().context.outcomes).toEqual([
      { video, added: false, reason: "addRightLost" },
    ]);
  }
});
