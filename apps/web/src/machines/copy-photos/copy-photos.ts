import { gateway } from "../../gateway";
import {
  cancel,
  copyPhotosMachine,
  copyTo,
  startCopy,
  type CopyPhotosPort,
  type CopyTarget,
  type PhotosToCopy,
} from "./copy-photos-machine";

const port: CopyPhotosPort = {
  async copyPhoto(options) {
    const { id, from, to } = options;
    const [error, result] = await gateway.copyTo({ id, fromFolderId: from, toFolderId: to });
    if (error) throw new Error(error.message);
    return result;
  },
};

export const copyPhotosActor = copyPhotosMachine.create({ port });

export const copyPhotos = {
  start: (photos: PhotosToCopy) => copyPhotosActor.send(startCopy.create(photos)),
  to: (album: CopyTarget) => copyPhotosActor.send(copyTo.create(album)),
  cancel: () => copyPhotosActor.send(cancel.create()),
};
