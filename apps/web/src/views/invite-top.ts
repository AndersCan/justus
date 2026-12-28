import { html, nothing, type TemplateResult } from "lit-html";
import { t } from "../copy/copy";
import type { InviteTop } from "../utils/invite-state";
import { linkEndText } from "../utils/time";

interface InviteTopOptions {
  now: number;
}

/** The lines above the main button, saying what the one link it sends is doing. */
export function inviteTopPart(top: InviteTop, options: InviteTopOptions): TemplateResult {
  const { now } = options;
  if (top.kind === "nothingSent") return inviteTopPartSteps();
  if (top.kind === "live") {
    const end = linkEndText(top.endsAt, now);
    const sentBeforeEnd = top.sentBefore === undefined ? "" : linkEndText(top.sentBefore, now);
    const sentBefore =
      top.sentBefore === undefined
        ? nothing
        : html`<p class="mt-1 text-sm text-fg" role="status">
            ${t("invite.sent_before_stops", { end: sentBeforeEnd })}
          </p>`;
    return html`<div data-invite-top="live">
      <p class="flex items-center gap-2 font-semibold text-fg">
        <span class="h-2.5 w-2.5 shrink-0 rounded-full bg-trust-green" aria-hidden="true"></span>
        ${t("invite.works_until", { end })}
      </p>
      <p class="mt-1 text-sm text-muted">${t("invite.nobody_sees_until")}</p>
      ${sentBefore}
    </div>`;
  }
  if (top.kind === "turnedOff") {
    return html`<div data-invite-top="turnedOff">
      ${linkIsOff()}
      <p class="mt-1 text-sm text-muted">${t("invite.you_turned_off_the_link")}</p>
    </div>`;
  }
  const end = linkEndText(top.endsAt, now);
  return html`<div data-invite-top="ranOut">
    ${linkIsOff()}
    <p class="mt-1 text-sm text-muted">${t("invite.link_ran_out", { end })}</p>
  </div>`;
}

function linkIsOff(): TemplateResult {
  return html`<p class="flex items-center gap-2 font-semibold text-fg" role="status">
    <span class="h-2.5 w-2.5 shrink-0 rounded-full bg-muted" aria-hidden="true"></span>
    ${t("invite.link_is_off")}
  </p>`;
}

/** The three steps shown before any link has been sent. */
function inviteTopPartSteps(): TemplateResult {
  const steps = [t("invite.step_send"), t("invite.step_join"), t("invite.step_accept")];
  const stepItems = steps.map((step, index) => inviteTopStepItem(step, { index }));
  return html`<ol class="space-y-3" data-invite-top="nothingSent">${stepItems}</ol>`;
}

interface InviteTopStepItemOptions {
  /** Zero-based position of the step; the number shown starts at 1. */
  index: number;
}

/** One numbered step. */
function inviteTopStepItem(
  step: ReturnType<typeof t>,
  options: InviteTopStepItemOptions,
): TemplateResult {
  const number = options.index + 1;
  return html`<li class="flex items-start gap-3 text-sm text-fg">
    <span
      class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-line font-semibold"
      aria-hidden="true"
      >${number}</span
    >
    <span>${step}</span>
  </li>`;
}
