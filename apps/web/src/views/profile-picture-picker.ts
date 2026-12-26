import { isVideoEncoderFailure } from "@justus/core";
import { copy } from "../copy/copy";
import { gateway } from "../gateway";
import { pictures } from "../machines/pictures-machine";
import { takePickedPhoto } from "../profile-picture/take-picked-photo";
import { openAvatarCropSheet } from "./avatar-crop-sheet";
import { toast } from "./toast";

/** Asks where to crop `photo`, then saves it as this phone's profile picture. */
export function cropAndSave(photo: Blob): Promise<void> {
  return openAvatarCropSheet({ photo, onSave: pictures.setOwn });
}

/** One photo from the phone's own picker, then the crop sheet. The file input is dead in the phone apps. */
export async function pickProfilePicture(): Promise<void> {
  const [failure, result] = await gateway.media.pickMedia({ limit: 1, photosOnly: true });
  if (failure || !result || isVideoEncoderFailure(result)) {
    toast(copy("gallery.couldn_t_open_your_photos"));
    return;
  }
  const [picked] = result.items;
  if (picked?.kind !== "photo") return;
  const photo = await takePickedPhoto(picked);
  if (photo) await cropAndSave(photo);
  else toast(copy("avatar_crop.cannot_read"));
}
