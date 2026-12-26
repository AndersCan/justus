import { VIDEO_SWITCH, type VideoSwitch } from "@justus/core";
import { bus, gateway } from "../gateway";
import { isRefusingChanges } from "../kid-mode/refusing";
import { foldersActor } from "../machines/folders-machine";
import { gallery, galleryActor, isBeingRemoved } from "../machines/gallery-machine";
import { photoAddActor } from "../machines/photo-add-machine";
import { wireAddVideoToFolders, wireAddVideoToPhotoAdd } from "../machines/video/wire-add-video";
import { workletBase } from "../utils/peer";
import { addTargets } from "../utils/photo-scope";
import { browserVideoEncoder, clearVideoLeftovers, openVideoFile } from "../video-encoder";
import { createBrowserHost } from "./browser-host";
import { type AddVideo, createAddVideo } from "./create-add-video";
import { createKillMarker } from "./kill-marker";
import { createPhoneHost, type VideoAlbumCalls } from "./phone-host";
import type { VideoHost } from "./video-host";
import type { AlbumEntry, AlbumFile } from "./video-port";

export interface StartOptions {
  /** `phone`: the page runs inside the Android or iOS app, which picks and shrinks. */
  shell: "phone" | "browser";
  /** The backend calls for videos. */
  album: VideoAlbumCalls;
  videos?: VideoSwitch;
}

/** The web view of the Linux app has no private file storage, where the encoder writes its copies. */
function hasFileStorage(): boolean {
  const storage: Partial<StorageManager> | undefined = navigator.storage;
  return storage?.getDirectory !== undefined;
}

/** Starts adding videos for the whole app. Call once; undefined where videos cannot be added. */
export function startAddVideo(options: StartOptions): AddVideo | undefined {
  const { videos = VIDEO_SWITCH, shell } = options;
  const canShrink = shell === "phone" || hasFileStorage();
  if (videos === "off" || !canShrink) {
    return undefined;
  }
  const host = createHost(options);
  const addVideo = createAddVideo({
    host,
    marker: createKillMarker({
      getStorage: () => localStorage,
      locks: navigator.locks,
      createId: () => crypto.randomUUID(),
    }),
    readAlbums,
    cancelAddVideo: (jobId) => options.album.cancelAddVideo(jobId),
    createId: () => crypto.randomUUID(),
    isInAlbum: (file) => findStaying(file).length > 0,
    takeBackDelete(file) {
      for (const { id, folderId } of findStaying(file)) {
        gallery.undoRemove(id, folderId);
      }
    },
    canAddTo: (folderId) =>
      addTargets(foldersActor.snapshot().context.folders).some(({ id }) => id === folderId),
    removeFromAlbum,
    wait,
    log,
  });
  wireAddVideoToPhotoAdd(addVideo.actor, photoAddActor);
  wireAddVideoToFolders(addVideo.actor, foldersActor);
  return addVideo;
}

/** The album's entries of this file, but for one the album is being told to delete. */
function findStaying(file: AlbumFile) {
  const snapshot = galleryActor.snapshot();
  return snapshot.context.photos.filter(
    (photo) =>
      photo.folderId === file.folderId &&
      photo.sha256 === file.sha256 &&
      !isBeingRemoved(snapshot, photo),
  );
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function log(message: string) {
  console.warn(`add video: ${message}`);
}

async function readAlbums(): Promise<AlbumFile[]> {
  const [failure, list] = await gateway.list();
  if (failure) {
    throw failure;
  }
  return list.photos.flatMap(({ folderId, sha256 }) =>
    folderId === undefined || sha256 === undefined ? [] : [{ folderId, sha256 }],
  );
}

async function removeFromAlbum(entry: AlbumEntry) {
  const [failure] = await gateway.remove(entry.id, entry.folderId);
  if (failure) {
    log(`a cancelled video stays in the album: ${failure.message}`);
  }
}

function createHost(options: StartOptions): VideoHost {
  if (options.shell === "browser") {
    return browserHost(options.album);
  }
  return phoneHost(options.album);
}

/** The browser sends a video past the bus, so Kid mode is asked here. */
async function sendVideo(...request: Parameters<typeof fetch>): Promise<Response> {
  if (isRefusingChanges()) throw new Error("photos.addVideo is refused while Kid mode is on");
  return fetch(...request);
}

function browserHost(album: VideoAlbumCalls): VideoHost {
  void clearVideoLeftovers();
  return createBrowserHost({
    createEncoder: browserVideoEncoder,
    openFile: openVideoFile,
    fetch: sendVideo,
    baseUrl: workletBase,
    cancelAddVideo: (jobId) => album.cancelAddVideo(jobId),
  });
}

function phoneHost(album: VideoAlbumCalls): VideoHost {
  return createPhoneHost({
    invoke: (envelope) => bus.invoke(envelope),
    album,
    page: window,
    wait,
  });
}
