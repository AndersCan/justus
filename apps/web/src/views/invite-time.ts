import { html, nothing, type TemplateResult } from "lit-html";
import { live } from "lit-html/directives/live.js";
import { t } from "../copy/copy";
import { inviteLink } from "../machines/sharing/invite-link";
import { VALID_FOR_LABEL, type ValidFor } from "../machines/sharing/invite-link-machine";
import { longerTimes } from "../utils/invite-state";
import { linkEndText } from "../utils/time";

interface NewLinkTimeOptions {
  /** The album whose next link gets the time. */
  folderId: string;
  validFor: ValidFor;
}

/** "Link valid for" before a link is sent: one radio per time, picking one chooses that time for the next link. */
export function newLinkTimePart(options: NewLinkTimeOptions): TemplateResult {
  return html`<fieldset>
    <legend class="sr-only">${t("invite.link_works_for")}</legend>
    ${newLinkTimeRadios(options)}
  </fieldset>`;
}

function newLinkTimeRadios(options: NewLinkTimeOptions): TemplateResult[] {
  const times: ValidFor[] = ["10m", "1h", "1d", "7d"];
  return times.map((time) => newLinkTimeRadio(time, options));
}

function newLinkTimeRadio(time: ValidFor, options: NewLinkTimeOptions): TemplateResult {
  const { folderId, validFor } = options;
  function pick() {
    inviteLink.chooseLinkTime(folderId, time);
  }
  const isChosen = time === validFor;
  return html`<label class="flex min-h-11 items-center gap-2 text-sm text-fg">
    <input
      class="h-5 w-5 accent-accent"
      type="radio"
      name="link-valid-for"
      value=${time}
      .checked=${live(isChosen)}
      @change=${pick}
    />
    ${VALID_FOR_LABEL[time]}
  </label>`;
}

interface LongerTimeOptions {
  /** The end of the live link. */
  endsAt: number;
  now: number;
  /** Makes the longer link and goes back to the link. */
  onPick: (validFor: ValidFor) => void;
}

/** "Make the link valid for longer", once a link works: a button per longer time, each makes a link. */
export function longerTimePart(options: LongerTimeOptions): TemplateResult {
  const { endsAt, now, onPick } = options;
  const times = longerTimes(endsAt, { now });
  const end = t("invite.now_valid_until", { end: linkEndText(endsAt, now) });
  const none = times.length === 0 ? t("invite.longest_time") : nothing;
  return html`<p class="text-sm text-muted">${end}</p>
    ${longerTimeButtons(times, { onPick })} ${none}`;
}

interface LongerTimeButtonsOptions {
  onPick: (validFor: ValidFor) => void;
}

function longerTimeButtons(times: ValidFor[], options: LongerTimeButtonsOptions): TemplateResult[] {
  return times.map((time) => longerTimeButton(time, options.onPick));
}

function longerTimeButton(time: ValidFor, onPick: (validFor: ValidFor) => void): TemplateResult {
  function pick() {
    onPick(time);
  }
  return html`<button
    class="ui-btn-ghost flex min-h-11 w-full items-center justify-start gap-2 bg-transparent text-left"
    @click=${pick}
  >
    <span class="inline-block h-5 w-5 shrink-0 rounded-full border border-muted" aria-hidden="true"></span>
    ${t("invite.time_from_now", { time: VALID_FOR_LABEL[time] })}
  </button>`;
}
