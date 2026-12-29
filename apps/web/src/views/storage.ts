import { watch } from "@mantaq/lit";
import type { AlbumStorage, ClearResult, HolderMark, MarkTotal, StorageReport } from "@justus/core";
import { html, nothing, type TemplateResult } from "lit-html";
import { copy, t } from "../copy/copy";
import { currentPage, onPageChange } from "../machines/router-machine";
import {
  hadComputerWithEverything,
  isPersonsComputer,
  ownComputersActor,
} from "../machines/own-computer/own-computers";
import { storage, storageActor } from "../machines/storage/storage";
import type { StorageContext, StorageEnding } from "../machines/storage/storage-machine";
import { videoSize } from "../utils/video-words";
import { settingsLink } from "./back-links";
import { progressBar } from "./add-row";
import { confirmAction } from "./confirm";
import { errorBanner } from "./error-banner";
import { ownDevices, thisDevice } from "./this-device";

/** Settings › Storage: what Justus keeps on this phone, and how to get space back. */

const NO_PHOTOS: MarkTotal = { count: 0, bytes: 0 };
/** What cannot be got back comes first. */
const MARKS: readonly HolderMark[] = ["onlyHere", "notSeenLately", "elsewhere"];
/** Less than this in no album is not worth a row. */
const OTHER_BYTES = 100_000;

function sizeText(bytes: number): string {
  return bytes === 0 ? copy("lightbox.video_size", { megabytes: 0 }) : videoSize(bytes);
}

function sumOf(totals: readonly MarkTotal[]): MarkTotal {
  return totals.reduce(
    (sum, { count, bytes }) => ({ count: sum.count + count, bytes: sum.bytes + bytes }),
    NO_PHOTOS,
  );
}

/** What another phone may have, so what Clear space can ask about. */
function clearableIn({ marks }: AlbumStorage): MarkTotal {
  return marks ? sumOf([marks.elsewhere, marks.notSeenLately]) : NO_PHOTOS;
}

async function clearSpace(album: AlbumStorage) {
  const { count, bytes } = clearableIn(album);
  const ok = await confirmAction({
    title: copy("storage.clear_in", { album: album.name }),
    detail: copy("storage.clear_detail", {
      n: count,
      size: sizeText(bytes),
      device: thisDevice(),
    }),
    confirmLabel: copy("storage.clear"),
  });
  if (!ok) return;
  storage.clear({ folderId: album.folderId });
  focusResult();
}

/** The button just tapped cannot hold the focus: it is off while space is cleared, and may be gone after. */
function focusResult(): void {
  document.querySelector<HTMLElement>("[data-clearing]")?.focus();
}

function emptyCache(): void {
  storage.emptyCache();
  focusResult();
}

interface PageOptions {
  /** Something is being cleared or counted, or Justus must start again first, so nothing else can start. */
  isBusy: boolean;
}

function totals({ totalBytes, freeBytes }: StorageReport) {
  return html`<section class="ui-card p-5">
    <p class="text-lg font-semibold text-fg">${t("storage.used", { size: sizeText(totalBytes) })}</p>
    <p class="text-sm text-muted">${t("storage.free", { size: sizeText(freeBytes), device: thisDevice() })}</p>
  </section>`;
}

const MARK_NAMES: Record<HolderMark, () => TemplateResult> = {
  onlyHere: () => t("storage.only_here", { devices: ownDevices() }),
  notSeenLately: () => t("storage.not_seen_lately"),
  elsewhere: () => t("storage.elsewhere"),
};
/** A shape beside the words. Colours are for connections. */
const MARK_SHAPES: Record<HolderMark, string> = {
  onlyHere: "○",
  notSeenLately: "◐",
  elsewhere: "●",
};

/** Which originals the person's other device has is not known, so nothing is said of a loss when it can have them. */
function isOnOtherDevice(): boolean {
  return isPersonsComputer() || hadComputerWithEverything();
}

function markRow(mark: HolderMark, total: MarkTotal) {
  const isLoss = mark === "onlyHere" && total.count > 0 && !isOnOtherDevice();
  return html`<li class="flex gap-3 py-2" data-mark=${mark}>
    <span class="text-muted" aria-hidden="true">${MARK_SHAPES[mark]}</span>
    <div class="min-w-0">
      <p class="text-fg">${MARK_NAMES[mark]()}</p>
      <p class="text-sm text-muted">
        ${t("storage.photos_and_size", { n: total.count, size: sizeText(total.bytes) })}
      </p>
      ${isLoss ? html`<p class="text-sm text-fg">${t("storage.only_here_about")}</p>` : nothing}
    </div>
  </li>`;
}

/** Who else has the originals on this phone; nothing without an Originals album. */
function marksCard({ albums }: StorageReport) {
  const marked = albums.flatMap(({ marks }) => (marks ? [marks] : []));
  if (marked.length === 0) return nothing;
  return html`<section class="ui-card p-5" data-marks>
    <h2 class="ui-label mb-1">${t("originals.originals")}</h2>
    <ul class="divide-y divide-line">
      ${MARKS.map((mark) => markRow(mark, sumOf(marked.map((marks) => marks[mark]))))}
    </ul>
  </section>`;
}

function albumFacts({ kind, isArchived, marks }: AlbumStorage) {
  const onlyHere = marks?.onlyHere.count ?? 0;
  const facts = [
    ...(kind === "originals" ? [copy("originals.originals")] : []),
    ...(isArchived ? [copy("storage.archived")] : []),
    ...(onlyHere > 0
      ? [copy("storage.count_only_here", { n: onlyHere, devices: ownDevices() })]
      : []),
  ];
  return facts.length === 0
    ? nothing
    : html`<p class="text-sm text-muted">${facts.join(" · ")}</p>`;
}

function albumRow(album: AlbumStorage, options: PageOptions) {
  const { folderId, name, isArchived, bytes } = album;
  const canClear = clearableIn(album).count > 0;
  return html`<li class="py-1.5" data-album=${folderId}>
    <div class="flex items-baseline justify-between gap-3">
      <div class="min-w-0">
        ${
          // An archived album has no page.
          isArchived
            ? html`<p class="flex min-h-11 items-center text-fg [overflow-wrap:anywhere]">${name}</p>`
            : html`<a
                class="ui-focus inline-flex min-h-11 items-center text-fg underline-offset-2 hover:underline [overflow-wrap:anywhere]"
                href="/albums/${folderId}"
                >${name}</a
              >`
        }
        ${albumFacts(album)}
      </div>
      <span class="shrink-0 text-sm text-muted">${sizeText(bytes)}</span>
    </div>
    ${
      canClear
        ? html`<button
            class="ui-btn-ghost mt-2 min-h-11"
            type="button"
            aria-label=${copy("storage.clear_in", { album: name })}
            ?disabled=${options.isBusy}
            @click=${() => void clearSpace(album)}
          >
            ${t("storage.clear")}
          </button>`
        : nothing
    }
  </li>`;
}

function albumsCard({ albums }: StorageReport, options: PageOptions) {
  const largestFirst = albums.toSorted((a, b) => b.bytes - a.bytes);
  const list =
    albums.length === 0
      ? html`<p class="text-sm text-muted">${t("storage.no_albums", { device: thisDevice() })}</p>`
      : html`<ul class="divide-y divide-line">
          ${largestFirst.map((album) => albumRow(album, options))}
        </ul>`;
  return html`<section class="ui-card p-5">
    <h2 class="ui-label mb-1">${t("storage.albums")}</h2>
    ${list}
  </section>`;
}

function restCard(report: StorageReport, options: PageOptions) {
  const { totalBytes, cacheBytes, albums } = report;
  const inAlbums = albums.reduce((sum, { bytes }) => sum + bytes, 0);
  const other = totalBytes - inAlbums - cacheBytes;
  const cacheRow = html`<li class="flex items-center justify-between gap-3 py-2">
    <div class="min-w-0">
      <p class="text-fg">${t("storage.cache")}</p>
      <p class="text-sm text-muted">${sizeText(cacheBytes)}</p>
    </div>
    <button
      class="ui-btn-ghost min-h-11 shrink-0"
      type="button"
      aria-label=${copy("storage.empty_label")}
      ?disabled=${options.isBusy}
      @click=${emptyCache}
    >
      ${t("storage.empty")}
    </button>
  </li>`;
  const otherRow = html`<li class="flex items-center justify-between gap-3 py-2">
    <p class="text-fg">${t("storage.other")}</p>
    <span class="text-sm text-muted">${sizeText(other)}</span>
  </li>`;
  if (cacheBytes === 0 && other < OTHER_BYTES) return nothing;
  return html`<section class="ui-card p-5">
    <ul class="divide-y divide-line">
      ${cacheBytes > 0 ? cacheRow : nothing}${other >= OTHER_BYTES ? otherRow : nothing}
    </ul>
  </section>`;
}

/** What went, and what stayed and why. */
export function clearedText({ cleared, freedBytes, kept }: ClearResult): string {
  const went =
    cleared === 0
      ? copy("storage.cleared_none")
      : freedBytes === 0
        ? copy("storage.cleared_later", { n: cleared, device: thisDevice() })
        : copy("storage.cleared", {
            n: cleared,
            size: sizeText(freedBytes),
            device: thisDevice(),
          });
  const stayed = kept.map(({ why, count }) =>
    why === "inUse"
      ? copy("storage.kept_in_use", { n: count })
      : copy("storage.kept_nobody_confirmed", { n: count }),
  );
  return [went, ...stayed].join(" ");
}

function endingText(ending: StorageEnding): string {
  switch (ending.kind) {
    case "cleared":
      return clearedText(ending.result);
    case "emptied":
      return ending.isSpaceOwed
        ? copy("storage.owed")
        : copy("storage.emptied", { size: sizeText(ending.freedBytes) });
    case "notCleared":
      return copy("storage.could_not_clear");
    case "notEmptied":
      return copy("storage.could_not_empty");
  }
}

/** The bar while photos are cleared, then how it ended. The status region stays, so a screen reader hears both ends. */
function clearingPart(state: string, { progress, ending }: StorageContext) {
  const isClearing = state === "clearingSpace" || state === "followingClear";
  const isWorking = isClearing || state === "emptyingCache";
  const said = isWorking ? copy("storage.clearing") : ending ? endingText(ending) : "";
  const { done, total } = progress ?? { done: 0, total: 0 };
  const bar = html`<p class="mt-1 text-sm text-muted" aria-hidden="true">
      ${t("storage.done_of_total", { done, total })}
    </p>
    ${progressBar(copy("storage.clearing"), { value: done, max: total })}`;
  const look = said === "" ? "sr-only" : "ui-card p-5";
  return html`<section
    class="${look} ui-focus"
    tabindex="-1"
    data-clearing
  >
    <p class="text-sm text-fg" role="status">${said}</p>
    ${isClearing && total > 0 ? bar : nothing}
  </section>`;
}

/** Space that was cleared and is not back. A store that is locked is said first: nothing works until it is opened again. */
function spaceNote({ needsRestart, isSpaceOwed }: StorageReport, { ending }: StorageContext) {
  if (needsRestart) {
    return html`<p class="text-sm text-fg" role="alert">${t("storage.needs_restart")}</p>`;
  }
  const isSaid = ending?.kind === "emptied" && ending.isSpaceOwed;
  return isSpaceOwed && !isSaid
    ? html`<p class="text-sm text-muted">${t("storage.owed")}</p>`
    : nothing;
}

interface ReportOptions extends PageOptions {
  context: StorageContext;
}

function reportPart(report: StorageReport, options: ReportOptions) {
  return html`${spaceNote(report, options.context)} ${totals(report)} ${marksCard(report)}
  ${albumsCard(report, options)} ${restCard(report, options)}`;
}

function pageBody(state: string, context: StorageContext) {
  const { report } = context;
  if (state === "couldNotReadStorage") {
    return errorBanner(copy("storage.could_not_read"), {
      whatFailed: copy("storage.could_not_read"),
      onRetry: storage.open,
    });
  }
  if (!report) return html`<p class="text-sm text-muted" role="status">${t("storage.reading")}</p>`;
  const isBusy = state !== "showingStorage" || report.needsRestart === true;
  return html`${clearingPart(state, context)} ${reportPart(report, { context, isBusy })}`;
}

export function storageView() {
  return watch(storageActor, ({ path, context }) => {
    return html`<div class="max-w-2xl space-y-4">
      ${settingsLink()}
      <h1 class="text-2xl font-semibold tracking-tight text-fg">${t("storage.storage")}</h1>
      ${watch(ownComputersActor, () => pageBody(path[0] ?? "", context))}
    </div>`;
  });
}

/** The phone counts what it keeps each time the page opens. Call once, at start. */
export function readStorageOnOpen(): void {
  if (currentPage()?.route === "storage") storage.open();
  onPageChange((page) => {
    if (page?.route === "storage") storage.open();
  });
}
