/** The list of the photos a computer keeps for a while after its person deleted them. */
import { isTextJSON } from "../membership/records";

export interface KeptPhoto {
  /** Made from the drive and the path the photo had, so it is in the list once. */
  id: string;
  /** What its file is called when it is saved somewhere. */
  name: string;
  album: string;
  isVideo: boolean;
  /** Its files in the folder. A video can be without a picture. */
  file: string;
  thumb?: string;
  /** When it goes (ms). */
  endsAt: number;
}

export type KeptPhotos = readonly KeptPhoto[];

export const NO_KEPT_PHOTOS: KeptPhotos = [];

/** A plain name, so nothing outside the folder is ever read or deleted. */
function isFileName(name: unknown): name is string {
  return typeof name === "string" && /^[a-z0-9][a-z0-9.-]*$/.test(name);
}

function keptPhotoIn(saved: unknown): KeptPhoto | undefined {
  if (!isTextJSON(saved)) return undefined;
  const { id, name, album, isVideo, file, thumb, endsAt } = saved;
  if (typeof id !== "string" || typeof album !== "string" || typeof endsAt !== "number") {
    return undefined;
  }
  if (!isFileName(name) || !isFileName(file)) return undefined;
  const picture = isFileName(thumb) ? { thumb } : {};
  return { id, name, album, isVideo: isVideo === true, file, ...picture, endsAt };
}

/** The saved file; undefined when it has another shape. */
export function keptPhotosFromJson(parsed: unknown): KeptPhotos | undefined {
  if (!isTextJSON(parsed) || parsed.version !== 1 || !Array.isArray(parsed.photos)) {
    return undefined;
  }
  const photos = parsed.photos.map(keptPhotoIn).filter((photo) => photo !== undefined);
  return photos.length === parsed.photos.length ? photos : undefined;
}

export function keptPhotosToJson(photos: KeptPhotos): unknown {
  return { version: 1, photos };
}
