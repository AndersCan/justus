import type { FolderSummary, SyncStatus } from "@justus/core";

import { copy } from "../copy/copy";
import { isOnlyLookedAt } from "./only-looked-at";
/** Whether the album can take photos, decided before the picker opens so a
 * dead end never costs the user a pick. Photos go into one named album; on
 * Photos the sheet names it before anything is added. */
export type AddPlan =
  /** The album takes them. */
  | { kind: "direct"; folderId: string }
  /** The user can view the album but not add to it (Reader / Viewer). */
  | { kind: "viewer"; album: FolderSummary }
  /** The user is still waiting for the Admin's approval. */
  | { kind: "pending"; album: FolderSummary }
  /** A newer Justus made the album, and it holds something this version does not know. */
  | { kind: "newer"; album: FolderSummary }
  /** What the album holds has not arrived yet. */
  | { kind: "unread"; album: FolderSummary }
  /** Joined through an accepted ask; the Admin's lists have not yet said Collaborator or Viewer. */
  | { kind: "unknown"; album: FolderSummary };

export function planAdd(
  folderId: string,
  folders: FolderSummary[],
  status: SyncStatus | null,
): AddPlan {
  const album = folders.find((f) => f.id === folderId);
  if (!album) return { kind: "direct", folderId };
  if (album.pending) return { kind: "pending", album };
  if (album.keptForPerson || album.ledByLostPhone === "yours") return { kind: "viewer", album };
  if (album.role !== "reader") {
    if (album.kind === "newer" || album.kind === "unread") return { kind: album.kind, album };
    return { kind: "direct", folderId: album.id };
  }
  if (isOnlyLookedAt(album)) return { kind: "viewer", album };
  if (!album.invite?.owner) return { kind: "viewer", album };
  if (status?.folder.id === album.id && status.members[0]?.viewer === true) {
    return { kind: "viewer", album };
  }
  return { kind: "unknown", album };
}

type Files = Iterable<File> | ArrayLike<File> | null | undefined;

const PHOTO_NAME = /\.(avif|bmp|gif|heic|heif|jpe?g|png|tiff?|webp)$/i;
const VIDEO_NAME = /\.(3gp|m4v|mkv|mov|mp4|webm)$/i;
/** What a browser says about a file whose kind it does not know. Many do not know HEIC. */
const UNKNOWN_TYPES: ReadonlySet<string> = new Set(["", "application/octet-stream"]);

function kindOfFile({ type, name }: File): "photo" | "video" | "other" {
  if (type.startsWith("image/")) return "photo";
  if (type.startsWith("video/")) return "video";
  if (!UNKNOWN_TYPES.has(type)) return "other";
  if (PHOTO_NAME.test(name)) return "photo";
  return VIDEO_NAME.test(name) ? "video" : "other";
}

/** Picks, drops and pastes may carry anything. */
export function imageFiles(files: Files): File[] {
  return Array.from(files ?? []).filter((file) => kindOfFile(file) === "photo");
}

export function videoFiles(files: Files): File[] {
  return Array.from(files ?? []).filter((file) => kindOfFile(file) === "video");
}

/** Neither photos nor videos. */
export function otherFiles(files: Files): File[] {
  return Array.from(files ?? []).filter((file) => kindOfFile(file) === "other");
}

/** The line shown when a batch finishes. */
export function batchSummary(
  batch: { added: number; duplicates: number; failed: unknown[] },
  album: string,
): string {
  const { added, duplicates } = batch;
  const failed = batch.failed.length;
  if (failed > 0) {
    const lead =
      failed === 1
        ? copy("add_photos.1_photo_couldn_t_be")
        : copy("add_photos.photos_couldn_t_be_added", { failed });
    return added > 0
      ? copy("add_photos.added_to", { lead, added, album })
      : copy("add_photos.to", { lead, album });
  }
  if (added === 0) {
    return duplicates === 1
      ? copy("add_photos.that_photo_is_already_in", { album })
      : copy("add_photos.those_photos_are_already_in", { album });
  }
  const lead =
    added === 1
      ? copy("add_photos.added_a_photo_to", { album })
      : copy("add_photos.added_photos_to", { added, album });
  return duplicates > 0 ? copy("add_photos.already_there", { lead, duplicates }) : lead;
}
