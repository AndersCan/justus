import { type FolderSummary, MAX_ORIGINAL_BYTES } from "@justus/core";
import { html, nothing } from "lit-html";
import { copy, t } from "../copy/copy";
import { foldersActor } from "../machines/folders-machine";
import { COULD_NOT_DECODE } from "../utils/encode-photo";
import { hasAgreedToOriginals, keepOriginalsAgreed } from "../utils/originals-agreed";
import { confirmAction } from "./confirm";

/** Albums that hold every photo as it was picked: what they say about themselves and before the first add. */

function albumOf(folderId: string): FolderSummary | undefined {
  return foldersActor.snapshot().context.folders.find(({ id }) => id === folderId);
}

export function holdsOriginals(folderId: string): boolean {
  return albumOf(folderId)?.kind === "originals";
}

/**
 * Says who gets the original and what it can tell them, before anything is picked. Answers whether to go on.
 * A yes counts for every later add to the album on this phone.
 */
export async function agreeToAddOriginals(folderId: string): Promise<boolean> {
  if (hasAgreedToOriginals(folderId)) return true;
  const hasAgreed = await confirmAction({
    title: copy("originals.add_title", { album: albumOf(folderId)?.name ?? "" }),
    detail: copy("originals.add_detail"),
    confirmLabel: copy("originals.add_confirm"),
    cancelLabel: copy("invite.cancel"),
  });
  if (hasAgreed) keepOriginalsAgreed(folderId);
  return hasAgreed;
}

/** The line under an album's name when its kind keeps this phone from adding. No call to update for a Viewer, who cannot add either way. */
export function albumKindLine(album: Pick<FolderSummary, "kind" | "role">) {
  const { kind, role } = album;
  const isViewerOfNewer = kind === "newer" && role === "reader";
  const canGoOn = kind === undefined || kind === "originals";
  if (canGoOn || isViewerOfNewer) return nothing;
  const text = kind === "newer" ? t("originals.newer_line") : t("originals.unread_line");
  return html`<p class="text-sm text-muted" data-album-kind=${kind}>${text}</p>`;
}

/** What everybody in an Originals album gets, on its People page. */
export function originalsLine({ kind }: Pick<FolderSummary, "kind">) {
  if (kind !== "originals") return nothing;
  return html`<p class="text-sm text-muted" data-album-kind=${kind}>${t("originals.album_line")}</p>`;
}

/** Too large here is mostly too many pixels: the picker and the page leave out a file over 100 MB themselves. The same file is refused every time. */
const NEVER_GOES_IN: ReadonlySet<string> = new Set([
  "justus.photos/original-too-large",
  "justus.photos/original-not-a-photo",
]);

/** Whether trying these photos again can help. */
export function canRetry(failed: readonly { code?: string }[]): boolean {
  return failed.some(({ code = "" }) => !NEVER_GOES_IN.has(code));
}

export interface LeftOutOriginals {
  tooLarge?: number;
  noSpace?: number;
}

/** What to say about originals a pick could not take, one line per reason. */
export function leftOutLines({ tooLarge = 0, noSpace = 0 }: LeftOutOriginals): string[] {
  return [
    ...(tooLarge > 0 ? [copy("originals.too_large", { n: tooLarge })] : []),
    ...(noSpace > 0 ? [copy("originals.no_space", { n: noSpace })] : []),
  ];
}

/** Why photos were refused, one line per reason. Any other failure needs no more than its name. */
export function refusalLines(failed: readonly { code?: string }[]): string[] {
  const codes = failed.map(({ code = "" }) => code);
  const noSpace = codes.filter((code) => code === "justus.photos/original-no-space").length;
  const cannotOpen = codes.filter(
    (code) => NEVER_GOES_IN.has(code) || code === COULD_NOT_DECODE,
  ).length;
  return [
    ...(codes.includes("justus.photos/store-locked") ? [copy("storage.needs_restart")] : []),
    ...(noSpace > 0 ? [copy("originals.no_space", { n: noSpace })] : []),
    ...(cannotOpen > 0 ? [copy("originals.not_a_photo", { n: cannotOpen })] : []),
  ];
}

export function isTooLarge(file: File): boolean {
  return file.size > MAX_ORIGINAL_BYTES;
}
