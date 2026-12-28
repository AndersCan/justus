import { html, type TemplateResult } from "lit-html";
import { live } from "lit-html/directives/live.js";
import { t } from "../copy/copy";
import { inviteLink } from "../machines/sharing/invite-link";
import { VALID_FOR_LABEL, type ValidFor } from "../machines/sharing/invite-link-machine";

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
