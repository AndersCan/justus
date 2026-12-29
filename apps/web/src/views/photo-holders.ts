import { html, nothing, type TemplateResult } from "lit-html";
import { ref } from "lit-html/directives/ref.js";
import { keyed } from "lit-html/directives/keyed.js";
import type { HolderMember, Photo } from "@justus/core";
import { lightboxActor, lightboxEvents } from "../machines/lightbox-machine";
import { holdersLine, holdersSheetRows, isOnlyYours, videoHoldersLine } from "../utils/holders";
import { nameList, shownName } from "../utils/people";
import type { whyNoDelete } from "../utils/can-remove";
import { takenTime } from "../utils/photo-scope";
import { formatDay, formatFullDate } from "../utils/time";
import { isHeldHere, videoSize } from "../utils/video-words";
import { memberBadge } from "./avatar";
import { personBadge } from "./person-badge";
import { modalDialog } from "./modal-dialog";
import { originalLine } from "./original-line";

import { copy, t } from "../copy/copy";
/** The details button of the open photo or video, and the sheet it opens: its date, its size and who has it. */

const detailsModal = modalDialog(
  () => document.querySelector("[data-details-button]") ?? undefined,
);

export function openDetails(): void {
  lightboxActor.send(lightboxEvents.detailsOpened.create());
}

/** Close the sheet; focus goes back to the button that opened it. */
export function closeDetails(): void {
  lightboxActor.send(lightboxEvents.detailsClosed.create());
}

interface WhoHasItOptions {
  now: number;
  hasComputer?: boolean;
}

/** Who has it, in one line. A video whose holders are not known yet is not called a photo. */
function whoHasIt(photo: Photo, options: WhoHasItOptions): string {
  const { now, hasComputer } = options;
  if (photo.video === undefined) {
    return holdersLine(photo.holders, now, { hasComputer }).text;
  }
  return photo.holders === undefined
    ? copy("holders.can_t_tell_who_has_video")
    : videoHoldersLine(photo.holders, now, { hasComputer }).text;
}

function holdersText(photo: Photo, options: WhoHasItOptions) {
  const text = whoHasIt(photo, options);
  const listsOthers = photo.holders?.kind === "inAlbum" && !isOnlyYours(photo.holders);
  const saysOnlyHere =
    text === copy("holders.only_on_your_phone") || text === copy("holders.on_your_phone_removed");
  const hideLine = listsOthers && saysOnlyHere;
  if (hideLine) {
    return nothing;
  }
  const line = html`<p class="justus-holders-text mb-3 mt-1 text-sm text-fg">${text}</p>`;
  return keyed(text, line);
}

/** What the bar says of a video that is not on this phone yet; nothing once it is. A photo says so in the label over the picture. */
export function notHereYet(photo: Photo, now: number) {
  if (photo.video === undefined || photo.holders === undefined || isHeldHere(photo)) {
    return nothing;
  }
  return html`<p class="mt-0.5 text-xs text-fg" data-not-here>${whoHasIt(photo, { now })}</p>`;
}

export function detailsButton(): TemplateResult {
  return html`<button
    class="ui-icon-btn"
    data-details-button
    aria-label=${copy("lightbox.details")}
    @click=${openDetails}
  >
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5" />
      <path d="M12 8h.01" />
    </svg>
  </button>`;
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
  /** The album's name on this phone; "" leaves the removed note out. */
  album: string;
  /** The Admin's name as the album's list gives it; "" says "the Admin". */
  admin: string;
  /** Why this phone can't delete it; undefined when it can. */
  noDelete?: ReturnType<typeof whyNoDelete>;
  /** They have a computer of their own, which can have it too. */
  hasComputer?: boolean;
}

/**
 * Why a removed phone lists only itself: the Admin removed it, so for its own photo the Admin's
 * phone no longer shows it in that album. Follows from the removal; never a report from the Admin's phone.
 */
function removedNote(photo: Photo, who: DetailsSheetViewer) {
  if (photo.holders?.kind !== "removed" || who.album === "") return undefined;
  const adminInSentence = who.admin || copy("notices.the_admin");
  const whose = `${adminInSentence}'s`;
  const remover = who.admin || copy("notices.the_admin_2");
  const yourNote = photo.video
    ? t("photo_holders.removed_your_video", { who: remover, album: who.album, whose })
    : t("photo_holders.removed_your_photo", { who: remover, album: who.album, whose });
  const note = photo.mine
    ? yourNote
    : t("photo_holders.removed_other_photo", {
        who: remover,
        album: who.album,
      });
  return html`<p class="mt-2 break-words text-xs text-muted">${note}</p>`;
}

/** The sheet's words that name what it lists. */
function sheetWords(photo: Photo) {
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
    yours: copy("photo_holders.arriving"),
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

/** The people by what their phones have; nothing while that is not known, or while the line above says it all. */
function holdersLists(photo: Photo, who: DetailsSheetViewer, now: number) {
  if (photo.holders === undefined) {
    return nothing;
  }
  if (isOnlyYours(photo.holders)) {
    return nothing;
  }
  const rows = holdersSheetRows(photo.holders);
  const words = sheetWords(photo);
  const resolve = (m: HolderMember) => {
    const name = shownName(m, who.friends);
    return { name, badge: personBadge({ name, color: m.color, memberKey: m.key }) };
  };
  const others = rows.others.map((m) => resolve(m));
  const quiet = rows.quiet.map((m) => ({ ...resolve(m), lastSeenAt: m.lastSeenAt }));
  const waiting = rows.waiting.map((m) => resolve(m));
  const unsure = rows.unsure.map((m) => resolve(m));
  const previews = rows.previews.map((m) => resolve(m));
  const youName = copy("photo_holders.you");
  const yourColor = photo.holders?.kind === "inAlbum" ? photo.holders.yourColor : undefined;
  const youBadge = personBadge({ name: who.yourName || youName, color: yourColor, isYou: true });
  const sources = [
    ...others.map((r) => r.name),
    ...(rows.youArriving ? [] : [copy("photo_holders.you_in_a_sentence")]),
  ];
  return html`
        ${
          !rows.youArriving || others.length > 0
            ? html`<h4 class="ui-label">${words.has}</h4>
                <ul>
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
                  ${waiting.map((r) => personRow(r.name, r.badge))}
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
  const words = sheetWords(photo);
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
        ${holdersText(photo, { now, hasComputer: who.hasComputer })}
        ${holdersLists(photo, who, now)}
        ${removedNote(photo, who)}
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
