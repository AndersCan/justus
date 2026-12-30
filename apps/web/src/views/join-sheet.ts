import { html, nothing, type TemplateResult } from "lit-html";
import { ref } from "lit-html/directives/ref.js";
import type { AskChoice, JoinView } from "../machines/sharing/join-request";
import { stoppedWords } from "../machines/sharing/join-request-machine";
import type { KeepAllChoice, LinkOffWhy } from "@justus/core";
import { copy, t } from "../copy/copy";
import { errorDetails } from "./error-details";
import { albumShown, linkNamedOtherAlbum, ownerShown } from "../utils/invite-link";
import { modalDialog } from "./modal-dialog";
import { inNativeShell } from "./photo-picker";

export type JoinSheetActions = {
  closeStoppedLink(): void;
  notNow(): void;
  askToJoin(choice: AskChoice): void;
  cancelRequest(): void;
  closeWaiting(): void;
  dismissDecline(): void;
  askAgain(): void;
};

export type JoinSheetLines = {
  /** Under a stopped-link title when the Admin declined this phone before; omitted = no line. */
  asked?: unknown;
  /** The six words under the waiting text; omitted = no line. */
  checkCode?: unknown;
  /** The store page for this phone when its Justus is too old; omitted = no update button. */
  storeUrl?: string;
};

/** Reasons that can end an ask before its answer: the sheet says "Ada didn't accept." when the Admin declined an ask of this phone for the link before. */
const ENDS_THE_ASK: readonly (LinkOffWhy | undefined)[] = ["turnedOff", "ended", "replaced"];

const joinModal = modalDialog();

const WAITING_LINE_ID = "join-sheet-waiting-line";

function sheet(label: string, body: unknown, describedBy?: string) {
  return html`<dialog
    class="ui-sheet-dialog"
    aria-label=${label}
    aria-describedby=${describedBy ?? nothing}
    ${ref(joinModal)}
  >
    <div class="justus-sheet ui-sheet">${body}</div>
  </dialog>`;
}

/** Join states that draw no sheet: the paste box or the welcome shows them instead. */
const NO_SHEET_STATES: readonly JoinView["state"][] = [
  "noInviteOpen",
  "showingWelcome",
  "holdingInviteUntilWelcomeEnds",
  "showingLinkProblem",
  "showingHowToCopy",
  "checkingPastedLink",
];

const DATA_SAVER = "saver";

interface KeepCard {
  value: string;
  title: TemplateResult;
  line: TemplateResult;
  isFirst: boolean;
  /** Settings that count only while this card is picked. */
  switches?: TemplateResult;
}

/** What the cards and switches in the sheet say. Untouched, it is `JOIN_KEEP_ALL` in `apps/backend/src/photo-store.ts`, the default a friend's invite asks with. */
function keepChoiceIn(sheetBody: Element | null): KeepAllChoice {
  function isTicked(selector: string): boolean {
    return sheetBody?.querySelector<HTMLInputElement>(selector)?.checked === true;
  }
  if (isTicked(`input[value=${DATA_SAVER}]`)) return false;
  const mobileData = isTicked("[data-keep-mobile]");
  return isTicked("[data-keep-big-videos]") ? { mobileData } : { mobileData, skipsBigVideos: true };
}

const switchRow =
  "flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm font-medium text-fg";

/** Gone while Data saver is picked: nothing downloads by itself then. A computer has no mobile data to allow. */
function downloadSwitches(): TemplateResult {
  const mobileSwitch = inNativeShell()
    ? html`<label class=${switchRow}>
        <span class="min-w-0 break-words">${t("keep_all.mobile_data")}</span>
        <input class="h-5 w-5 shrink-0" type="checkbox" data-keep-mobile />
      </label>`
    : nothing;
  return html`<div class="px-4 pb-1 group-has-[[value=saver]:checked]:hidden">
    <label class=${switchRow}>
      <span class="min-w-0 break-words">${t("keep_all.big_videos")}</span>
      <input class="h-5 w-5 shrink-0" type="checkbox" data-keep-big-videos />
    </label>
    ${mobileSwitch}
  </div>`;
}

/** Names the limit until the switch for big videos is ticked. */
function downloadLine(): TemplateResult {
  return html`<span class="group-has-[[data-keep-big-videos]:checked]:hidden"
      >${t("join_keep.download_all_line")}</span
    ><span class="hidden group-has-[[data-keep-big-videos]:checked]:inline"
      >${t("join_keep.download_all_big_line")}</span
    >`;
}

function keepCard(card: KeepCard): TemplateResult {
  return html`<div
    class="rounded-control bg-subtle text-fg ring-1 ring-line has-[[type=radio]:checked]:bg-accent/10 has-[[type=radio]:checked]:ring-accent has-[[type=radio]:focus-visible]:ring-2 has-[:disabled]:opacity-50"
  >
    <label class="block cursor-pointer px-4 py-3 text-left">
      <input
        class="sr-only"
        type="radio"
        name="join-keep"
        value=${card.value}
        ?checked=${card.isFirst}
      />
      <span class="block font-medium text-sm">${card.title}</span>
      <span class="block text-xs text-muted">${card.line}</span>
    </label>
    ${card.switches}
  </div>`;
}

/** The joiner's screens: ask, waiting, not accepted. Draws from the view alone, so it can be previewed.
 * No photos or counts: names come only from the Admin's phone. */
/** What stopped the ask, with the raw text under Details when something failed. */
function errorLine({ error, detail }: JoinView) {
  if (!error) return null;
  return html`<div class="ui-error-banner mt-3" role="alert">
    ${error} ${detail ? errorDetails(detail) : null}
  </div>`;
}

export function renderJoinSheet(
  view: JoinView,
  actions: JoinSheetActions,
  lines: JoinSheetLines = {},
): TemplateResult | null {
  const { state, invite } = view;
  const drawsNoSheet = NO_SHEET_STATES.includes(state);
  if (drawsNoSheet || !invite) return null;
  const name = invite.ownerName;
  const owner = ownerShown(name, "mid");
  const Owner = ownerShown(name, "start");
  if (state === "linkStopped") {
    const { title, body } = stoppedWords(invite.why, name);
    return sheet(
      title,
      html`<h3 class="break-words text-base font-semibold text-fg">${title}</h3>
        ${ENDS_THE_ASK.includes(invite.why) ? lines.asked : null}
        <p class="mt-3 text-sm text-fg">${body}</p>
        <div class="mt-4 flex justify-end">
          <button
            class="ui-btn-ghost"
            data-dismiss
            autofocus
            @click=${() => actions.closeStoppedLink()}
          >
            ${invite.why === "expired" ? t("invite.ok") : t("invite.close")}
          </button>
        </div>`,
    );
  }
  if (state === "checkingLink") {
    const title = copy("join_request.checking_the_link");
    // Ends by itself within seconds, so there is no button and nothing dismisses it.
    return sheet(
      title,
      html`<h3 class="break-words text-base font-semibold text-fg">${title}</h3>`,
    );
  }
  if (state === "decidingToAsk" || state === "sendingRequest") {
    const sending = state === "sendingRequest";
    const askLabel = sending ? copy("invite.asking") : copy("albums.ask_to_join");
    const shown = albumShown(invite.album, { linkAlbum: invite.linkAlbum });
    const title =
      shown === ""
        ? copy("invite.ask_to_join_unnamed")
        : copy("invite.ask_to_join", { album: shown });
    return sheet(
      title,
      html`<h3 class="break-words text-base font-semibold text-fg">${title}</h3>
        <p class="mt-3 text-sm text-fg">${t("invite.will_see_your_name_and", { owner: Owner })}</p>
        <fieldset class="group mx-0 mt-4 grid min-w-0 gap-2 p-0" ?disabled=${sending}>
          <legend class="sr-only">${t("join_keep.legend")}</legend>
          ${keepCard({
            value: "all",
            title: t("join_keep.download_all"),
            line: downloadLine(),
            isFirst: true,
            switches: downloadSwitches(),
          })}
          ${keepCard({
            value: DATA_SAVER,
            title: t("join_keep.data_saver"),
            line: t("join_keep.data_saver_line"),
            isFirst: false,
          })}
        </fieldset>
        ${errorLine(view)}
        <div class="mt-4 flex justify-end gap-2">
          <button
            class="ui-btn-ghost"
            data-dismiss
            autofocus
            ?disabled=${sending}
            @click=${() => actions.notNow()}
          >
            ${t("invite.not_now")}
          </button>
          <button
            class="ui-btn-primary"
            ?disabled=${sending}
            @click=${(event: Event) => {
              const dialog = (event.currentTarget as HTMLElement).closest("dialog");
              actions.askToJoin({ keepAll: keepChoiceIn(dialog) });
            }}
          >
            ${askLabel}
          </button>
        </div>`,
    );
  }
  const isAccepted = invite.step === "gettingAlbum" || invite.step === "cannotOpen";
  if (state === "waitingToJoin" && !isAccepted) {
    const update = invite.step === "youToUpdate";
    const shown = albumShown(invite.album, { linkAlbum: invite.linkAlbum });
    const unnamed = shown === "";
    const title = update
      ? unnamed
        ? copy("invite.update_justus_to_join_unnamed")
        : copy("invite.update_justus_to_join", { album: shown })
      : unnamed
        ? copy("invite.waiting_for_to_let_you_in", { owner })
        : copy("invite.waiting_to_join", { album: shown });
    const warn = !update && linkNamedOtherAlbum(invite.linkAlbum, invite.album);
    const waitingLine = update
      ? t("invite.request_reaches_after_update", { owner })
      : unnamed
        ? t("invite.keep_justus_open_until", { owner })
        : t("invite.keep_justus_open_until_accepts", { owner });
    const storeUrl = update ? lines.storeUrl : undefined;
    const rowClass = update
      ? "mt-4 flex flex-wrap justify-end gap-2"
      : "mt-4 flex justify-end gap-2";
    const closeClass = warn || storeUrl ? "ui-btn-ghost" : "ui-btn-primary";
    const cancelClass = warn ? "ui-btn-primary" : "ui-btn-ghost mr-auto";
    // A plain https link opens outside the app in the iOS and Android shells; target="_blank" opens nothing, so there is no target.
    const storeLink = storeUrl
      ? html`<a class="ui-btn-primary" href=${storeUrl}>${copy("invite.update_justus_button")}</a>`
      : nothing;
    return sheet(
      title,
      html`<h3 class="break-words text-base font-semibold text-fg">${title}</h3>
        ${
          warn
            ? html`<div
                class="mt-3 rounded-xl bg-subtle px-4 py-2.5 text-sm text-fg ring-1 ring-trust-amber/40"
                role="status"
                data-link-named-other
              >
                <p>
                  ${copy("invite.link_named_other_album", {
                    linkAlbum: invite.linkAlbum ?? "",
                    album: invite.album,
                    owner,
                  })}
                </p>
                <p class="mt-1 text-muted">
                  ${copy("invite.link_names_help", {
                    close: copy("invite.ok"),
                    cancel: copy("invite.cancel_request"),
                  })}
                </p>
              </div>`
            : null
        }
        <p id=${WAITING_LINE_ID} class="mt-3 text-sm text-fg">${waitingLine}</p>
        ${lines.checkCode}
        <div class=${rowClass}>
          <button
            class=${cancelClass}
            ?autofocus=${warn}
            @click=${() => actions.cancelRequest()}
          >
            ${t("invite.cancel_request")}
          </button>
          <button
            class=${closeClass}
            data-dismiss
            ?autofocus=${!warn}
            @click=${() => actions.closeWaiting()}
          >
            ${t("invite.ok")}
          </button>
          ${storeLink}
        </div>`,
      WAITING_LINE_ID,
    );
  }
  if (state === "waitingToJoin") {
    const failed = invite.step === "cannotOpen";
    const cancelClass = failed ? "ui-btn-primary" : "ui-btn-ghost mr-auto";
    const shown = albumShown(invite.album, { linkAlbum: invite.linkAlbum });
    const failedTitle =
      shown === ""
        ? copy("invite.couldn_t_join_unnamed")
        : copy("invite.couldn_t_join", { album: shown });
    const title = failed ? failedTitle : copy("invite.accepted", { owner: Owner });
    const line = failed
      ? t("invite.ask_for_a_fresh_start", { owner })
      : shown === ""
        ? t("invite.keep_open_until_album_is_here")
        : t("invite.keep_open_until_named_album_is_here", { album: shown });
    return sheet(
      title,
      html`<h3 class="break-words text-base font-semibold text-fg">${title}</h3>
        <p id=${WAITING_LINE_ID} class="mt-3 text-sm text-fg">${line}</p>
        <div class="mt-4 flex justify-end gap-2">
          <button
            class=${cancelClass}
            ?autofocus=${failed}
            @click=${() => actions.cancelRequest()}
          >
            ${t("invite.cancel_request")}
          </button>
          <button
            class=${failed ? "ui-btn-ghost" : "ui-btn-primary"}
            data-dismiss
            ?autofocus=${!failed}
            @click=${() => actions.closeWaiting()}
          >
            ${failed ? t("invite.close") : t("invite.ok")}
          </button>
        </div>`,
      WAITING_LINE_ID,
    );
  }
  if (state === "declinedTwiceByAdmin") {
    const twiceTitle = copy("invite.didn_t_accept_your_request_twice", { owner: Owner });
    return sheet(
      twiceTitle,
      html`<h3 class="break-words text-base font-semibold text-fg">${twiceTitle}</h3>
        <p class="mt-3 text-sm text-fg">${t("invite.nothing_was_shared_with_you")}</p>
        <div class="mt-4 flex justify-end">
          <button
            class="ui-btn-ghost"
            data-dismiss
            autofocus
            @click=${() => actions.dismissDecline()}
          >
            ${t("invite.close")}
          </button>
        </div>`,
    );
  }
  const title = copy("invite.didn_t_accept_your_request", { owner: Owner });
  return sheet(
    title,
    html`<h3 class="break-words text-base font-semibold text-fg">${title}</h3>
      <p class="mt-3 text-sm text-fg">${t("invite.nothing_was_shared_with_you")}</p>
      ${errorLine(view)}
      <div class="mt-4 flex justify-end gap-2">
        <button
          class="ui-btn-ghost"
          data-dismiss
          autofocus
          ?disabled=${state === "sendingRequestAgain"}
          @click=${() => actions.dismissDecline()}
        >
          ${t("invite.not_now")}
        </button>
        <button
          class="ui-btn-primary"
          ?disabled=${state === "sendingRequestAgain"}
          @click=${() => actions.askAgain()}
        >
          ${copy("invite.ask_again")}
        </button>
      </div>`,
  );
}
