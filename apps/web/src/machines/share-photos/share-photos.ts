import type { FolderSummary, Photo } from "@justus/core";
import { gateway } from "../../gateway";
import { isDesktopApp } from "../../utils/is-desktop-app";
import { isStoreApp } from "../../utils/is-store-app";
import { codeOf } from "../actor-utils";
import {
  type Aim,
  cancel,
  photosGone,
  type PhotosToShare,
  type PickedPhoto,
  shareNow,
  sharePhotosMachine,
  type SharePhotosPort,
  sharePicked,
  startPicking,
  togglePhoto,
} from "./share-photos-machine";

/** The failure of a call, thrown with its code: the code decides what is said. */
function thrown(error: Pick<Error, "message">): Error {
  return Object.assign(new Error(error.message), { code: codeOf(error) });
}

const port: SharePhotosPort = {
  async copyOut(options) {
    const [error, file] = await gateway.copyOut(options);
    if (error) throw thrown(error);
    return file.name;
  },
  async openSheet(files) {
    const [error] = await gateway.share.sendFiles(files);
    if (error) throw thrown(error);
  },
  async save(files) {
    const [error, done] = isStoreApp()
      ? await gateway.share.saveFiles(files)
      : await gateway.saveOut(files);
    if (error) throw thrown(error);
    return done.saved;
  },
  // Files that stay behind go with the next share, so a failure needs no word.
  clear: (batch) => void gateway.cancelCopyOut(batch).catch(() => undefined),
  newBatch: () => crypto.randomUUID(),
};

export const sharePhotosActor = sharePhotosMachine.create({ port });

/** What decides which photos of an album go out. */
export interface AlbumOptions {
  /** What the album holds. */
  kind: FolderSummary["kind"];
  /** The person is not in the album any more: its Admin removed them, or this is a computer of theirs that still has it. */
  isLeft?: boolean;
}

type AlbumLeft = Pick<FolderSummary, "notice" | "keptForPerson">;

/** Whether the person is out of the album, though this device still shows it. */
export function hasLeft(album: AlbumLeft | undefined): boolean {
  return album?.notice?.kind === "removed" || album?.keptForPerson?.endsAt !== undefined;
}

/**
 * Your own photos and videos go out of any album, also those from the phone this one replaced. Another person's go
 * out only of an Originals album, and no videos: anywhere else they were shared with that album alone. They also
 * stay in once the person is not in the album any more.
 */
export function mayLeave(photo: Photo, options: AlbumOptions): boolean {
  const { kind, isLeft } = options;
  if (photo.folderId === undefined) return false;
  const isOwn = photo.mine === true || photo.fromOldPhone === true;
  if (kind === "originals") return isOwn || (!isLeft && photo.video === undefined);
  return kind === undefined && isOwn;
}

/**
 * What this app can do with photos of such an album. Only the phone apps have a share sheet for files,
 * and a page in a browser cannot save.
 */
export function aimsFor(kind: FolderSummary["kind"]): Aim[] {
  if (kind !== "originals") return isStoreApp() ? ["share"] : [];
  if (isStoreApp()) return ["save", "share"];
  return isDesktopApp() ? ["save"] : [];
}

export function canShareOut(photo: Photo, options: AlbumOptions): boolean {
  return aimsFor(options.kind).includes("share") && mayLeave(photo, options);
}

export function canSaveOut(photo: Photo, options: AlbumOptions): boolean {
  return aimsFor(options.kind).includes("save") && mayLeave(photo, options);
}

/** Whether the photo can be picked in its album, to share or to save. */
export function canPick(photo: Photo, options: AlbumOptions): boolean {
  return canShareOut(photo, options) || canSaveOut(photo, options);
}

export function pickOf(photo: Photo): PickedPhoto {
  return { id: photo.id, memberKey: photo.member.key };
}

export const sharePhotos = {
  pick: (album: Pick<FolderSummary, "id" | "kind">) =>
    sharePhotosActor.send(startPicking.create({ folderId: album.id, kind: album.kind })),
  toggle: (photo: Photo) => sharePhotosActor.send(togglePhoto.create(pickOf(photo))),
  sendPicked: (aim: Aim) => sharePhotosActor.send(sharePicked.create({ aim })),
  now: (photos: PhotosToShare) => sharePhotosActor.send(shareNow.create(photos)),
  gone: (photos: PickedPhoto[]) => sharePhotosActor.send(photosGone.create({ photos })),
  cancel: () => sharePhotosActor.send(cancel.create()),
};
