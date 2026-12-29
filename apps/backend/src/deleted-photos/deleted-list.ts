/** The list of the photos a computer keeps for a while after its person deleted them. */
import { isTextJSON } from "../membership/records";
import type { EndDate } from "./end-date";

export interface KeptPhoto extends EndDate {
  /** Made from the drive and the path the photo had, so it is in the list once. */
  id: string;
  /** What its file is called when it is saved somewhere. */
  name: string;
  album: string;
  isVideo: boolean;
  /** Its files in the folder. A video can be without a picture. */
  file: string;
  thumb?: string;
}

export type KeptPhotos = readonly KeptPhoto[];

/** A file in the folder that belongs to no photo of the list. */
export interface LeftFile extends EndDate {
  file: string;
}

export interface DeletedList {
  photos: KeptPhotos;
  /** Ids of photos whose time is over, newest first. What the Admin took out can stay on the drive for longer. */
  ended: readonly string[];
  /** Files of a list that was damaged, or that Justus was closed on: they stay as long as a photo does. */
  left: readonly LeftFile[];
}

export const NO_KEPT_PHOTOS: DeletedList = { photos: [], ended: [], left: [] };

/** A plain name, so nothing outside the folder is ever read or deleted. */
function isFileName(name: unknown): name is string {
  return typeof name === "string" && /^[a-z0-9][a-z0-9.-]*$/.test(name);
}

function keptPhotoIn(saved: unknown): KeptPhoto | undefined {
  if (!isTextJSON(saved)) return undefined;
  const { id, name, album, isVideo, file, thumb, endsAt, countedAt } = saved;
  if (typeof id !== "string" || typeof album !== "string" || typeof endsAt !== "number") {
    return undefined;
  }
  if (!isFileName(name) || !isFileName(file)) return undefined;
  const picture = isFileName(thumb) ? { thumb } : {};
  const counted = typeof countedAt === "number" ? { countedAt } : {};
  return { id, name, album, isVideo: isVideo === true, file, ...picture, endsAt, ...counted };
}

function leftFileIn(saved: unknown): LeftFile | undefined {
  if (!isTextJSON(saved)) return undefined;
  const { file, endsAt, countedAt } = saved;
  if (typeof file !== "string" || typeof endsAt !== "number") return undefined;
  return { file, endsAt, ...(typeof countedAt === "number" ? { countedAt } : {}) };
}

/** The saved file, without what cannot be read in it; undefined when it has another shape. */
export function keptPhotosFromJson(parsed: unknown): DeletedList | undefined {
  if (!isTextJSON(parsed) || parsed.version !== 1 || !Array.isArray(parsed.photos)) {
    return undefined;
  }
  const read = parsed.photos.map(keptPhotoIn);
  const photos = read.filter((photo) => photo !== undefined);
  const ended = Array.isArray(parsed.ended) ? parsed.ended : [];
  const left = Array.isArray(parsed.left) ? parsed.left.map(leftFileIn) : [];
  return {
    photos,
    ended: ended.filter((id) => typeof id === "string"),
    left: left.filter((each) => each !== undefined),
  };
}

export function keptPhotosToJson(list: DeletedList): unknown {
  return { version: 1, ...list };
}
