import { expect, test } from "vite-plus/test";
import { foldersMachine } from "../folders-machine";
import { galleryMachine } from "../gallery-machine";
import { addVideoMachine } from "./add-video-machine";
import { wireAddVideoToFolders, wireAddVideoToGallery } from "./wire-add-video";

const video = { id: "a", name: "a.mov", folderId: "home" };

test("photos picked with a video are added first", () => {
  const addVideo = addVideoMachine.create({});
  const gallery = galleryMachine.create();
  wireAddVideoToGallery(addVideo, gallery);
  gallery.send({
    type: "ADD_MANY",
    payload: { sources: [{ kind: "path", path: "/p.jpg" }], folderId: "home" },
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
