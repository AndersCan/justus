import { type FolderSummary, MAX_ORIGINAL_BYTES } from "@justus/core";
import { html, nothing } from "lit-html";
import { copy, t } from "../copy/copy";
import { foldersActor } from "../machines/folders-machine";
import { confirmAction } from "./confirm";

/** Albums that hold every photo as it was picked: what they say about themselves and before each add. */

function albumOf(folderId: string): FolderSummary | undefined {
  return foldersActor.snapshot().context.folders.find(({ id }) => id === folderId);
}

export function holdsOriginals(folderId: string): boolean {
  return albumOf(folderId)?.kind === "originals";
}

/** Says who gets the original and what it can tell them, before anything is picked. Answers whether to go on. */
export function agreeToAddOriginals(folderId: string): Promise<boolean> {
  return confirmAction({
    title: copy("originals.add_title", { album: albumOf(folderId)?.name ?? "" }),
    detail: copy("originals.add_detail"),
    confirmLabel: copy("originals.add_confirm"),
    cancelLabel: copy("invite.cancel"),
  });
}

/** The line under an album's name. Nothing for an album of smaller copies, the usual kind. */
export function albumKindLine({ kind }: Pick<FolderSummary, "kind">) {
  if (kind === undefined) return nothing;
  const text = {
    originals: () => t("originals.album_line"),
    newer: () => t("originals.newer_line"),
    unread: () => t("originals.unread_line"),
  }[kind]();
  return html`<p class="text-sm text-muted" data-album-kind=${kind}>${text}</p>`;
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

export function isTooLarge(file: File): boolean {
  return file.size > MAX_ORIGINAL_BYTES;
}
