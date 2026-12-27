import type { Photo } from "@justus/core";
import { gateway } from "../../gateway";
import { isStoreApp } from "../../utils/is-store-app";
import {
  cancel,
  photosGone,
  shareNow,
  sharePhotosMachine,
  sharePicked,
  startPicking,
  togglePhoto,
  type PhotosToShare,
  type SharePhotosPort,
} from "./share-photos-machine";

const port: SharePhotosPort = {
  async copyOut(options) {
    const [error, file] = await gateway.copyOut(options);
    if (error) throw new Error(error.message);
    return file.name;
  },
  async openSheet(files) {
    const [error] = await gateway.share.sendFiles(files);
    if (error) throw new Error(error.message);
  },
  newBatch: () => crypto.randomUUID(),
};

export const sharePhotosActor = sharePhotosMachine.create({ port });

/** Only the phone apps have a share sheet for files, and only your own photos go out: another person shared theirs with this album alone. */
export function canShareOut(photo: Photo): boolean {
  return isStoreApp() && photo.mine === true && photo.folderId !== undefined;
}

export const sharePhotos = {
  pick: (folderId: string) => sharePhotosActor.send(startPicking.create({ folderId })),
  toggle: (id: string) => sharePhotosActor.send(togglePhoto.create({ id })),
  sharePicked: () => sharePhotosActor.send(sharePicked.create()),
  now: (photos: PhotosToShare) => sharePhotosActor.send(shareNow.create(photos)),
  gone: (ids: string[]) => sharePhotosActor.send(photosGone.create({ ids })),
  cancel: () => sharePhotosActor.send(cancel.create()),
};
