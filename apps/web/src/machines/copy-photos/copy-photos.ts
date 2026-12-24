import { ErrorCode } from "@ekrooh/bare/core";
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

/** The copy on its way. Each try has a new name, so stopping it can never reach another copy or an add. */
let jobOnItsWay: string | undefined;

const port: CopyPhotosPort = {
  async copyPhoto(options) {
    const { id, from, to } = options;
    const jobId = crypto.randomUUID();
    jobOnItsWay = jobId;
    const [error, result] = await gateway.copyTo({ id, fromFolderId: from, toFolderId: to, jobId });
    jobOnItsWay = undefined;
    // The person is told it failed, so the phone must not go on with it.
    if (error && codeOf(error) === ErrorCode.TIMEOUT) void gateway.cancelAddVideo(jobId);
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
    if (jobOnItsWay !== undefined) void gateway.cancelAddVideo(jobOnItsWay);
  },
};
