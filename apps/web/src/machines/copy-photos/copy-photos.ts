import { gateway } from "../../gateway";
import { codeOf } from "../../add-video/phone-jobs";
import { REQUEST_CANCELLED_CODE } from "../requests-machine";
import {
  cancel,
  copyPhotosMachine,
  copyTo,
  startCopy,
  type CopyPhotosPort,
  type CopyTarget,
  type PhotosToCopy,
} from "./copy-photos-machine";

/** The photo being copied now. The phone knows a copy by the id of its photo. */
let idOnItsWay: string | undefined;

const port: CopyPhotosPort = {
  async copyPhoto(options) {
    const { id, from, to } = options;
    idOnItsWay = id;
    const [error, result] = await gateway.copyTo({ id, fromFolderId: from, toFolderId: to });
    idOnItsWay = undefined;
    if (error && codeOf(error) === REQUEST_CANCELLED_CODE) return "stopped";
    if (error) throw new Error(error.message);
    return result;
  },
};

export const copyPhotosActor = copyPhotosMachine.create({ port });

export const copyPhotos = {
  start: (photos: PhotosToCopy) => copyPhotosActor.send(startCopy.create(photos)),
  to: (album: CopyTarget) => copyPhotosActor.send(copyTo.create(album)),
  cancel: () => {
    copyPhotosActor.send(cancel.create());
    // Not answered to: the copy itself says whether it stopped or had just landed.
    if (idOnItsWay !== undefined) void gateway.cancelAddVideo(idOnItsWay);
  },
};
