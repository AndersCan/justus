import type { NewPhoneQuestion } from "@justus/core";
import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import { copy, t } from "../../copy/copy";
import {
  newPhoneQuestion,
  phonePlaceActor,
  startPhoneOver,
} from "../../machines/own-computer/new-phones";
import { mayRemoveComputer } from "../../machines/own-computer/phone-place-machine";
import { linkEndText } from "../../utils/time";
import { kidModeActor } from "../../kid-mode/kid-mode";
import { kidModeCard } from "../../kid-mode/kid-mode-card";
import { isKidModeOn } from "../../machines/kid-mode-machine";
import { confirmAction } from "../confirm";
import { modalDialog } from "../modal-dialog";
import { sheet } from "../titled-sheet";
import { computerNameIn } from "./code-sheet";
import { deviceId } from "./device-id";

const modal = modalDialog();

/** What happened, and until when nothing is decided. */
function whatCame(question: NewPhoneQuestion): TemplateResult {
  const { isFollowed, endsAt } = question;
  const name = computerNameIn({ name: question.computer });
  if (isFollowed) return t("new_phone.replaced_this", { name });
  if (endsAt === undefined) return t("new_phone.got_albums", { name });
  return t("new_phone.will_replace_this", { name, end: linkEndText(endsAt) });
}

interface QuestionBodyOptions {
  /** A no removes the computer as well. */
  isRemoving: boolean;
  isSaving: boolean;
  isNotSaved: boolean;
}

/** The label of an answer and, under it, what the tap does. */
function answerWords(label: TemplateResult, result: TemplateResult): TemplateResult {
  return html`<span class="min-w-0 [overflow-wrap:anywhere]">
    <span class="block">${label}</span>
    <span class="mt-0.5 block text-xs font-normal text-muted">${result}</span>
  </span>`;
}

function questionBody(question: NewPhoneQuestion, options: QuestionBodyOptions): TemplateResult {
  const { isRemoving, isSaving, isNotSaved } = options;
  const { phone } = question;
  function sayMine(): void {
    newPhoneQuestion.answer({ phone, isMine: true });
  }
  function sayNotMine(): void {
    newPhoneQuestion.answer({ phone, isMine: false });
  }
  const name = computerNameIn({ name: question.computer });
  const problem = isNotSaved
    ? html`<p class="mt-3 text-sm text-danger-fg" role="alert">${t("new_phone.not_saved")}</p>`
    : nothing;
  const ifNotMine = isRemoving
    ? t("new_phone.if_not_mine_removes", { name })
    : t("new_phone.if_not_mine");
  return html`<p class="mt-3 text-sm text-fg">${whatCame(question)}</p>
    ${deviceId({ identity: phone, label: t("new_phone.its_id"), how: t("new_phone.compare_id") })}
    ${problem}
    <div class="mt-4 flex flex-col gap-2">
      <button
        class="ui-btn-ghost w-full"
        type="button"
        data-is-mine
        ?disabled=${isSaving}
        @click=${sayMine}
      >
        ${answerWords(t("new_phone.is_mine"), t("new_phone.if_mine"))}
      </button>
      <button
        class="ui-btn-ghost w-full text-danger-fg"
        type="button"
        data-not-mine
        ?disabled=${isSaving}
        @click=${sayNotMine}
      >
        ${answerWords(t("new_phone.not_mine"), ifNotMine)}
      </button>
      <button
        class="ui-btn-ghost w-full"
        type="button"
        data-dismiss
        autofocus
        ?disabled=${isSaving}
        @click=${() => newPhoneQuestion.later({ phone })}
      >
        ${t("invite.not_now")}
      </button>
    </div>`;
}

/** On the old phone: whether the phone that a computer brought in is the person's. */
export function newPhoneQuestionSheet(): TemplateResult {
  return html`${watch(phonePlaceActor, ({ path: [state], context: { asked, stand } }) => {
    const isRemoving = mayRemoveComputer(stand);
    const isSaving = state === "savingAnswer";
    const isNotSaved = state === "answerNotSaved";
    const isOpen = isSaving || isNotSaved || state === "askingAboutNewPhone";
    if (!isOpen || asked === undefined) return nothing;
    const body = questionBody(asked, { isRemoving, isSaving, isNotSaved });
    return sheet(copy("new_phone.is_it_yours"), { modal, body });
  })}`;
}

function notice(line: TemplateResult, action: TemplateResult | typeof nothing = nothing) {
  return html`<div
    class="mb-4 flex items-center gap-3 rounded-xl bg-subtle px-4 py-2.5 ring-1 ring-trust-amber/40"
    data-phone-notice
  >
    <p class="min-w-0 flex-1 text-sm text-fg [overflow-wrap:anywhere]" role="status">${line}</p>
    ${action}
  </div>`;
}

/** Above every page: a question that was put off, or until when a new phone can only look. */
export function phonePlaceNotice(): TemplateResult {
  return html`${watch(phonePlaceActor, ({ path: [state], context: { stand, asked } }) => {
    if (state === "answeringLater" && asked !== undefined) {
      const answer = html`<button
        class="ui-btn-primary shrink-0"
        type="button"
        @click=${newPhoneQuestion.open}
      >
        ${t("new_phone.answer")}
      </button>`;
      return notice(whatCame(asked), answer);
    }
    const { cameBack } = stand;
    if (state !== "beingTheirPhone" || cameBack?.state !== "waiting") return nothing;
    const { endsAt } = cameBack;
    return notice(
      endsAt === undefined
        ? t("new_phone.look_until_yes")
        : t("new_phone.look_until", { end: linkEndText(endsAt) }),
    );
  })}`;
}

/** Asks first: what was never sent from here is gone for good. */
async function askToStartOver(): Promise<void> {
  const isSure = await confirmAction({
    title: copy("new_phone.start_over_question"),
    detail: copy("new_phone.start_over_detail"),
    confirmLabel: copy("own_computers.delete_everything"),
    tone: "danger",
  });
  if (isSure) await startPhoneOver({ isWanted: true });
}

function keepEverything(): void {
  void startPhoneOver({ isWanted: false });
}

/** Nothing is deleted before Justus opens again, so there is a way back. */
function startOverPart(willStartOver: boolean): TemplateResult {
  if (!willStartOver) {
    return html`<button
      class="ui-btn-ghost mt-6 text-danger-fg"
      type="button"
      data-start-over
      @click=${askToStartOver}
    >
      ${t("new_phone.start_over")}
    </button>`;
  }
  return html`<p class="mt-6 text-sm text-fg" role="status" data-reopen>
      ${t("new_phone.close_and_open")}
    </p>
    <button class="ui-btn-ghost mt-3" type="button" @click=${keepEverything}>
      ${t("own_computers.keep_everything")}
    </button>`;
}

interface ComingBackOptions {
  /** Until the first album of the lost phone is here. */
  coming: () => TemplateResult;
  otherwise: () => TemplateResult;
}

/** For a page without albums: on a new phone that just got them, they are still on their way. */
export function comingBackOr(options: ComingBackOptions) {
  return watch(phonePlaceActor, ({ context }) => {
    const isComing = context.stand.cameBack?.state === "waiting";
    return isComing ? options.coming() : options.otherwise();
  });
}

interface StoppedOptions {
  willStartOver?: boolean;
  title: TemplateResult;
  line: TemplateResult;
}

/** All that such a phone shows. */
function stoppedPage(options: StoppedOptions): TemplateResult {
  return html`<section class="mx-auto max-w-md py-10 text-center" data-phone-stopped>
    <h1 class="text-xl font-bold text-fg">${options.title}</h1>
    <p class="mt-2 text-sm text-fg">${options.line}</p>
    ${watch(kidModeActor, (kid) => {
      // Kid mode is turned off in Settings, which this phone doesn't show.
      return isKidModeOn(kid)
        ? html`<div class="mt-6 text-left">${kidModeCard(kid)}</div>`
        : startOverPart(options.willStartOver === true);
    })}
  </section>`;
}

/** Draws the app, unless this phone was replaced or the old phone said no to it. */
export function unlessStopped<Drawn>(draw: () => Drawn) {
  return watch(phonePlaceActor, ({ path: [state], context }) => {
    const { willStartOver } = context.stand;
    if (state === "movedToNewPhone") {
      const title = t("new_phone.moved");
      return stoppedPage({ title, willStartOver, line: t("new_phone.gets_nothing_new") });
    }
    if (state === "refusedByOldPhone") {
      const title = t("new_phone.refused");
      return stoppedPage({ title, willStartOver, line: t("new_phone.gets_no_albums") });
    }
    return draw();
  });
}

/** Draws what opens above the pages. Such a phone shows none of it: it would cover the page that says so. */
export function hiddenWhenStopped(draw: () => unknown) {
  return watch(phonePlaceActor, (place) => (isStopped(place) ? nothing : draw()));
}

/** Whether this phone shows nothing but that. */
export function isStopped(
  place: Pick<ReturnType<typeof phonePlaceActor.snapshot>, "path">,
): boolean {
  const [state] = place.path;
  return state === "movedToNewPhone" || state === "refusedByOldPhone";
}
