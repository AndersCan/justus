import { inspectPhoto } from "@justus/core";
import type { Files } from "../ports/files.ts";
import { type FileAt, readerOfFile } from "./format-check.ts";

/** The largest grid picture another phone may send with an original. */
export const GRID_PICTURE_BYTES = 512 * 1024;
const GRID_PICTURE_SIDE = 1_024;

/** Whether a grid picture from another phone is a JPEG small enough to draw many of. */
export async function isGridPicture(files: Files, options: FileAt): Promise<boolean> {
  const { size } = files.statSync(options.path);
  if (size > GRID_PICTURE_BYTES) return false;
  const picture = await inspectPhoto(readerOfFile(files, options), { size });
  if (!picture.ok || picture.facts.format !== "jpeg") return false;
  const { width = 0, height = 0 } = picture.facts;
  return Math.max(width, height) <= GRID_PICTURE_SIDE;
}
