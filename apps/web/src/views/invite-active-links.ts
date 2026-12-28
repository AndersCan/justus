import type { FolderSummary, InviteLinkSummary } from "@justus/core";
import { html, nothing, type TemplateResult } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import { copy, t } from "../copy/copy";
import { inviteLink, type InviteLinkView } from "../machines/sharing/invite-link";
import { linkEndText } from "../utils/time";
import { confirmAction } from "./confirm";

interface TurnOffAllOptions {
  /** Nobody but the Admin is in the album. */
  isAlone: boolean;
}

interface TurnOffOneOptions {
  /** When the link ends; names the link. */
  endsAt: number;
}

/** Turns off one link after a question; the other links keep working. */
export async function turnOffOne(folder: FolderSummary, options: TurnOffOneOptions): Promise<void> {
  const ok = await confirmAction({
    title: copy("invite.end_this_link_title"),
    detail: copy("invite.end_link_detail"),
    confirmLabel: copy("invite.turn_off"),
    cancelLabel: copy("invite.cancel"),
    tone: "danger",
  });
  if (ok) inviteLink.endLink(folder.id, { endsAt: options.endsAt });
}

/** Turns off every link after a question, with a detail that says what else goes. */
export async function turnOffAll(folder: FolderSummary, options: TurnOffAllOptions): Promise<void> {
  if (!folder.invite) return;
  const parts = [copy("invite.turn_off_all_detail", { name: folder.name })];
  if (!options.isAlone) parts.push(copy("invite.take_out_one_person"));
  if (folder.invitedFriends?.length) parts.push(copy("invite.friend_invites_cancelled"));
  const detail = parts.join(" ");
  const ok = await confirmAction({
    title: copy("invite.turn_off_all_title"),
    detail,
    confirmLabel: copy("invite.turn_off"),
    cancelLabel: copy("invite.cancel"),
    tone: "danger",
  });
  if (ok) inviteLink.turnOffLink(folder.id, folder.invite.code);
}

export interface ActiveLinksOptions extends TurnOffAllOptions {
  /** The links that work, already in order. */
  links: InviteLinkSummary[];
  view: InviteLinkView;
  now: number;
}

/** The links that work, with a button per link and one to turn them all off. */
export function activeLinksPart(
  folder: FolderSummary,
  options: ActiveLinksOptions,
): TemplateResult | typeof nothing {
  const { links, isAlone, view, now } = options;
  if (links.length === 0) return nothing;
  const busy = view.state === "turningOff";
  const rows = repeat(
    links,
    ({ endsAt }) => endsAt,
    (link) => activeLinksPartRow(folder, { link, view, now, busy }),
  );
  function turnOffEverything() {
    void turnOffAll(folder, { isAlone });
  }
  const turnOffAllButton =
    links.length >= 2
      ? html`<button
          class="ui-btn-ghost mt-2 w-full text-danger-fg"
          ?disabled=${busy}
          @click=${turnOffEverything}
        >
          ${t("invite.turn_off_all_links")}
        </button>`
      : nothing;
  return html`<section>
    <h4 class="ui-label">${t("invite.active_links")}</h4>
    <ul class="mt-1 divide-y divide-line">
      ${rows}
    </ul>
    ${turnOffAllButton}
  </section>`;
}

interface ActiveLinksPartRowOptions {
  link: InviteLinkSummary;
  view: InviteLinkView;
  now: number;
  /** Every button is disabled while the links are being turned off. */
  busy: boolean;
}

/** One working link: when it stops, when it was made, and a button to turn it off. */
function activeLinksPartRow(folder: FolderSummary, options: ActiveLinksPartRowOptions) {
  const { link, view, now, busy } = options;
  const { endsAt, madeAt } = link;
  const end = linkEndText(endsAt, now);
  const isEnding = view.state === "endingLink" && view.endingEndsAt === endsAt;
  const endDisabled = busy || isEnding;
  function turnOffThisOne() {
    void turnOffOne(folder, { endsAt });
  }
  return html`<li class="flex flex-wrap items-center justify-between gap-2 py-2" data-link-row data-ends-at=${endsAt}>
    <span class="min-w-0 flex-1 text-sm text-fg">
      <span class="block">${t("invite.valid_until", { end })}</span>
      <span class="block text-muted">${t("invite.made_when", { when: linkEndText(madeAt, now) })}</span>
    </span>
    <button
      class="ui-btn-ghost shrink-0 text-danger-fg"
      aria-label=${copy("invite.end_the_link_that_works_until", { end })}
      ?disabled=${endDisabled}
      @click=${turnOffThisOne}
    >
      ${t("invite.turn_off")}
    </button>
  </li>`;
}
