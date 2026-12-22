import { VIDEO_SWITCH, type VideoSwitch } from "@justus/core";
import { bus, gateway } from "../gateway";
import { foldersActor } from "../machines/folders-machine";
import { gallery, galleryActor, isBeingRemoved } from "../machines/gallery-machine";
import { wireAddVideoToFolders, wireAddVideoToGallery } from "../machines/video/wire-add-video";
import { workletBase } from "../utils/peer";
import { addTargets } from "../utils/photo-scope";
import { browserVideoEncoder, clearVideoLeftovers, openVideoFile } from "../video-encoder";
import { createBrowserHost } from "./browser-host";
import { type AddVideo, createAddVideo } from "./create-add-video";
import { createKillMarker, type KillMarker } from "./kill-marker";
import { createPhoneHost, type VideoAlbumCalls } from "./phone-host";
import { createPhoneKillMarker } from "./phone-kill-marker";
import type { VideoHost } from "./video-host";
import type { AlbumEntry, AlbumFile } from "./video-port";

export interface StartOptions {
  /** `phone`: the page runs inside the Android or iOS app, which picks and shrinks. */
  shell: "phone" | "browser";
  /** The backend calls for videos. */
  album: VideoAlbumCalls;
  videos?: VideoSwitch;
}

/** Starts adding videos for the whole app. Call once; undefined while videos are switched off. */
export function startAddVideo(options: StartOptions): AddVideo | undefined {
  const { videos = VIDEO_SWITCH } = options;
  if (videos === "off") {
    return undefined;
  }
  const host = createHost(options);
  const addVideo = createAddVideo({
    host,
    marker: options.shell === "phone" ? phoneMarker() : browserMarker(),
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
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log,
  });
  wireAddVideoToGallery(addVideo.actor, galleryActor);
  wireAddVideoToFolders(addVideo.actor, foldersActor);
  return addVideo;
}

function browserMarker(): KillMarker {
  return createKillMarker({
    getStorage: () => localStorage,
    locks: navigator.locks,
    createId: () => crypto.randomUUID(),
  });
}

function phoneMarker(): KillMarker {
  return createPhoneKillMarker({
    async read() {
      const [failure, saved] = await gateway.prefs.read();
      if (failure) {
        throw failure;
      }
      return saved.values["adding-video"];
    },
    async save(note) {
      const [failure] = await gateway.prefs.write({ key: "adding-video", value: note });
      if (failure) {
        log(`the note for a closed app was not kept: ${failure.message}`);
        throw failure;
      }
    },
  });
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

function browserHost(album: VideoAlbumCalls): VideoHost {
  void clearVideoLeftovers();
  return createBrowserHost({
    createEncoder: browserVideoEncoder,
    openFile: openVideoFile,
    fetch: (input, init) => fetch(input, init),
    baseUrl: workletBase,
    cancelAddVideo: (jobId) => album.cancelAddVideo(jobId),
  });
}

function phoneHost(album: VideoAlbumCalls): VideoHost {
  return createPhoneHost({
    invoke: (envelope) => bus.invoke(envelope),
    album,
    page: window,
  });
}
