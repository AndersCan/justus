import { html, nothing, type TemplateResult } from "lit-html";
import { ref } from "lit-html/directives/ref.js";
import { keyed } from "lit-html/directives/keyed.js";
import type { HolderMember, Photo } from "@justus/core";
import { lightboxActor, lightboxEvents } from "../machines/lightbox-machine";
import {
  holdersNote,
  holdersSheetRows,
  isOnlyYours,
  sendingWords,
  videoElsewhere,
} from "../utils/holders";
import { nameList, shownName } from "../utils/people";
import { type PresenceClock, presenceOf } from "../utils/presence";
import type { whyNoDelete } from "../utils/can-remove";
import { takenTime } from "../utils/photo-scope";
import { formatDay, formatFullDate } from "../utils/time";
import { isHeldHere, videoSize } from "../utils/video-words";
import { memberBadge } from "./avatar";
import { personBadge } from "./person-badge";
import { modalDialog } from "./modal-dialog";
import { originalLine } from "./original-line";

import { copy, t } from "../copy/copy";
/** The details sheet of the open photo or video: its date, its size and who has it. */

const detailsModal = modalDialog(() => document.querySelector("[data-viewer-menu]") ?? undefined);

export function openDetails(): void {
  lightboxActor.send(lightboxEvents.detailsOpened.create());
}

/** Close the sheet; focus goes back to the menu that opened it. */
export function closeDetails(): void {
  lightboxActor.send(lightboxEvents.detailsClosed.create());
}

/** What the lists can't say; its fade plays again when the text changes. */
function noteOverLists(photo: Photo, hasComputer?: boolean) {
  const text = holdersNote(photo, { hasComputer });
  if (text === undefined) return nothing;
  return keyed(text, html`<p class="justus-holders-text mb-3 mt-1 text-sm text-fg">${text}</p>`);
}

/** What the bar says of a video that is not on this phone yet; nothing once it is. A photo says so in the label over the picture. */
export function notHereYet(photo: Photo, now: number) {
  if (photo.video === undefined || photo.holders === undefined || isHeldHere(photo)) {
    return nothing;
  }
  const where = videoElsewhere(photo.holders, { now });
  return html`<p class="mt-0.5 text-xs text-fg" data-not-here>${where}</p>`;
}

function personRow(name: string, badge: TemplateResult, detail?: string) {
  return html`<li class="flex items-center gap-3 py-2">
    ${badge}
    <div class="min-w-0">
      <div class="truncate text-sm text-fg">${name}</div>
      ${detail ? html`<div class="text-xs text-muted">${detail}</div>` : null}
    </div>
  </li>`;
}

/** What the sheet knows about the phone showing it. */
interface DetailsSheetViewer {
  yourName: string;
  friends: Readonly<Record<string, string>>;
  /** Why this phone can't delete it; undefined when it can. */
  noDelete?: ReturnType<typeof whyNoDelete>;
  /** They have a computer of their own, which can have it too. */
  hasComputer?: boolean;
}

/** A phone that is out of the album, or has one from an old version, lists only itself. */
function removedNote(photo: Photo) {
  if (photo.holders?.kind !== "removed") return undefined;
  const note = t("photo_holders.removed_only_yours");
  return html`<p class="mt-2 break-words text-xs text-muted">${note}</p>`;
}

interface EveryHolderOffOptions {
  quietCount: number;
  clock: PresenceClock;
}

/** Whether the photo has holders and every one of them is off now, so nothing can arrive from them yet. Quiet holders are off by definition; people not known to have it do not count. */
function everyHolderOff(others: HolderMember[], options: EveryHolderOffOptions): boolean {
  const { quietCount, clock } = options;
  return (
    others.length + quietCount > 0 && others.every((m) => presenceOf(m, clock) !== "connected")
  );
}

interface AllHoldersOffOptions {
  now: number;
}

/** Whether the photo's holders are all off now: none of its others is connected, and it has at least one holder. */
function allHoldersOff(photo: Photo, options: AllHoldersOffOptions): boolean {
  const holders = photo.holders;
  if (holders?.kind !== "inAlbum") return false;
  const clock = { now: options.now };
  return everyHolderOff(holders.others, { quietCount: holders.quiet.length, clock });
}

interface SheetWordsOptions {
  /** Every holder of the photo is off, so nothing arrives from them yet. */
  allOff: boolean;
}

/** The sheet's words that name what it lists. */
function sheetWords(photo: Photo, options: SheetWordsOptions) {
  const { allOff } = options;
  if (photo.video) {
    return {
      title: t("photo_holders.who_has_this_video"),
      has: t("full_photo.has_video"),
      lacks: t("full_photo.lacks_video"),
      stillOnly: t("full_photo.only_picture_video"),
      yours: photo.holders?.kind === "removed" ? "" : copy("photo_holders.when_you_play_it"),
      lastHad: t("photo_holders.last_had_full_video"),
      former: copy("photo_holders.has_the_full_video_from"),
    };
  }
  return {
    title: t("photo_holders.who_has_this_photo"),
    has: t("full_photo.has"),
    lacks: t("full_photo.lacks"),
    stillOnly: t("full_photo.only_preview"),
    // Nothing arrives in an album that is only looked at, nor one that this phone cannot show, once its space was cleared, nor when every holder is off.
    yours:
      photo.holders?.kind === "removed" || photo.originalState === "cannotShow" || allOff
        ? ""
        : copy("photo_holders.arriving"),
    lastHad: t("photo_holders.last_had_full_photo"),
    former: copy("photo_holders.has_the_full_photo_from"),
  };
}

/** The date and the size, as far as they are known. High is named, since it is why a video is larger than others. */
function facts(photo: Photo): TemplateResult {
  const taken =
    photo.takenAt === undefined
      ? nothing
      : html`<p>${t("lightbox.taken", { date: formatFullDate(takenTime(photo)) })}</p>`;
  const size = videoSize(photo.size);
  const isHigh = photo.video?.quality === "high";
  const sizeLine = isHigh ? t("lightbox.size_high", { size }) : t("lightbox.size", { size });
  const fileLine = photo.original
    ? originalLine(photo.original)
    : html`<p data-size>${sizeLine}</p>`;
  return html`<div class="mt-2 text-sm text-muted">
    ${taken}
    ${fileLine}
  </div>`;
}

function whoDeletes(reason: DetailsSheetViewer["noDelete"]) {
  if (reason === undefined) {
    return nothing;
  }
  const line =
    reason === "viewer" ? t("lightbox.who_deletes_viewer") : t("lightbox.who_deletes_adder_admin");
  return html`<p class="mt-3 text-sm text-muted">${line}</p>`;
}

/** The people by what their phones have; nothing while that is not known, or while the note above says it all. */
function holdersLists(photo: Photo, who: DetailsSheetViewer, now: number) {
  if (photo.holders === undefined) {
    return nothing;
  }
  if (isOnlyYours(photo.holders)) {
    return nothing;
  }
  const rows = holdersSheetRows(photo.holders);
  const words = sheetWords(photo, { allOff: allHoldersOff(photo, { now }) });
  const resolve = (m: HolderMember) => {
    const name = shownName(m, who.friends);
    return { name, badge: personBadge({ name, color: m.color, memberKey: m.key }) };
  };
  const others = rows.others.map((m) => resolve(m));
  const quiet = rows.quiet.map((m) => ({ ...resolve(m), lastSeenAt: m.lastSeenAt }));
  // A video goes to nobody by itself: it comes when they play it.
  const isSending = !rows.youArriving && photo.video === undefined;
  const waiting = rows.waiting.map((m) => ({
    ...resolve(m),
    detail: isSending ? sendingWords(m, { now }) : undefined,
  }));
  const unsure = rows.unsure.map((m) => resolve(m));
  const previews = rows.previews.map((m) => resolve(m));
  const youName = copy("photo_holders.you");
  const yourColor = photo.holders?.kind === "inAlbum" ? photo.holders.yourColor : undefined;
  const youBadge = personBadge({ name: who.yourName || youName, color: yourColor, isYou: true });
  // This phone does not fetch a photo it cannot show; somebody else's still does.
  const isAwaited = photo.originalState !== "cannotShow" || rows.waiting.length > 0;
  const holderNames = [
    ...others.map((r) => r.name),
    ...(rows.youArriving ? [] : [copy("photo_holders.you_in_a_sentence")]),
  ];
  const sources = isAwaited ? holderNames : [];
  return html`
        ${
          !rows.youArriving || others.length > 0
            ? html`<h4 class="ui-label">${words.has}</h4>
                <ul data-has-it>
                  ${rows.youArriving ? null : personRow(youName, youBadge)}
                  ${others.map((r) => personRow(r.name, r.badge))}
                </ul>`
            : null
        }
        ${
          quiet.length > 0
            ? html`<h4 class="ui-label mt-4">${words.lastHad}</h4>
                <ul>
                  ${quiet.map((r) =>
                    personRow(
                      r.name,
                      r.badge,
                      copy("photo_holders.last_confirmed", { when: formatDay(r.lastSeenAt, now) }),
                    ),
                  )}
                </ul>
                <p class="text-xs text-muted">
                  ${t("photo_holders.off_or_wiped", { names: nameList(quiet.map((r) => r.name)) })}
                </p>`
            : null
        }
        ${
          previews.length > 0
            ? html`<h4 class="ui-label mt-4">${words.stillOnly}</h4>
                <ul>
                  ${previews.map((r) => personRow(r.name, r.badge))}
                </ul>`
            : null
        }
        ${
          rows.youArriving || rows.waiting.length > 0
            ? html`<h4 class="ui-label mt-4">${words.lacks}</h4>
                ${
                  sources.length > 0
                    ? html`<p class="text-xs text-muted">
                        ${t("photo_holders.can_still_get_it_from", { names: nameList(sources) })}
                      </p>`
                    : null
                }
                <ul>
                  ${rows.youArriving ? personRow(youName, youBadge, words.yours) : null}
                  ${waiting.map((r) => personRow(r.name, r.badge, r.detail))}
                </ul>`
            : null
        }
        ${
          rows.unsure.length > 0
            ? html`<h4 class="ui-label mt-4">${t("photo_holders.hasn_t_said_yet")}</h4>
                <ul>
                  ${unsure.map((r) => personRow(r.name, r.badge))}
                </ul>
                <p class="text-xs text-muted">${t("photo_holders.a_phone_says_what_it")}</p>`
            : null
        }
        ${
          rows.former.length + rows.left.length > 0
            ? html`<h4 class="ui-label mt-4">${t("photo_holders.no_longer_in_this_album")}</h4>
                <ul>
                  ${rows.former.map((name) =>
                    personRow(name, memberBadge(name, undefined), words.former),
                  )}
                  ${rows.left.map((name) =>
                    personRow(
                      name,
                      memberBadge(name, undefined),
                      copy("photo_holders.left_their_phone_deleted_its"),
                    ),
                  )}
                </ul>`
            : null
        }
  `;
}

export function detailsSheet(photo: Photo, who: DetailsSheetViewer, now = Date.now()) {
  const words = sheetWords(photo, { allOff: allHoldersOff(photo, { now }) });
  return html`<dialog
    class="ui-sheet-dialog"
    aria-label=${copy("lightbox.details")}
    ${ref(detailsModal)}
  >
    <div class="justus-sheet ui-sheet">
      <h2 class="text-base font-semibold text-fg">${t("lightbox.details")}</h2>
      <div class="max-h-[60vh] overflow-y-auto">
        ${facts(photo)}
        <h3 class="mt-4 text-sm font-semibold text-fg">${words.title}</h3>
        ${noteOverLists(photo, who.hasComputer)}
        ${holdersLists(photo, who, now)}
        ${removedNote(photo)}
        ${whoDeletes(who.noDelete)}
      </div>
      <p class="mt-3 text-sm text-muted">
        ${t("photo_holders.copies_outside_justus_not_listed")}
      </p>
      <div class="mt-4 flex justify-end">
        <button
          class="ui-btn-ghost"
          data-dismiss
          autofocus
          @click=${closeDetails}
        >
          ${t("photo_holders.close")}
        </button>
      </div>
    </div>
  </dialog>`;
}
