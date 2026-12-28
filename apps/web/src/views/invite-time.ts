import { html, type TemplateResult } from "lit-html";
import { copy } from "../copy/copy";
import { people } from "../machines/people-machine";
import { inviteLink } from "../machines/sharing/invite-link";
import { VALID_FOR_LABEL, type ValidFor } from "../machines/sharing/invite-link-machine";

interface NewLinkTimeOptions {
  /** The album whose next link gets the time. */
  folderId: string;
  validFor: ValidFor;
}

/** "Link valid for" before a link is sent: one card per time. A tap chooses that time for the next link and goes back to the link. */
export function newLinkTimePart(options: NewLinkTimeOptions): TemplateResult {
  const times: ValidFor[] = ["10m", "1h", "1d", "7d"];
  const cards = times.map((time) => newLinkTimeCard(time, options));
  return html`<div
    class="grid grid-cols-2 gap-2"
    role="radiogroup"
    aria-label=${copy("invite.link_works_for")}
  >
    ${cards}
  </div>`;
}

function newLinkTimeCard(time: ValidFor, options: NewLinkTimeOptions): TemplateResult {
  const { folderId, validFor } = options;
  const isChosen = time === validFor;
  const look = isChosen ? "ui-radio-card-checked" : "ui-radio-card";
  function pick() {
    inviteLink.chooseLinkTime(folderId, time);
    people.showInvitePart("link");
  }
  return html`<button
    class="min-h-11 ${look}"
    type="button"
    role="radio"
    aria-checked=${String(isChosen)}
    @click=${pick}
  >
    ${VALID_FOR_LABEL[time]}
  </button>`;
}
