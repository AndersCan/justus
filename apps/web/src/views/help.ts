import { html, nothing } from "lit-html";

import { copy, t } from "../copy/copy";
import { BUNDLED_SOFTWARE, type BundledSoftware } from "../software/bundled-software";
import { pathFor } from "../machines/router-machine";
import { support } from "../machines/support/support";
import { settingsLink } from "./back-links";
import { supportButton } from "./support/support-sheet";

interface HelpItem {
  q: string;
  a: string[];
  /** Leads to Peers, which says whom this phone reaches and what helps. */
  hasPeersLink?: true;
}

export const HELP_QA: HelpItem[] = [
  {
    q: copy("help.what_is_justus"),
    a: [
      copy("help.justus_is_a_photo_sharing"),
      copy("help.what_is_peer_to_peer"),
      copy("help.that_means_no_company_including"),
    ],
  },
  {
    q: copy("help.are_the_photos_in"),
    a: [
      copy("help.originals_album"),
      copy("help.no_when_you_add_a"),
      copy("help.your_original_stays_on"),
    ],
  },
  {
    q: copy("help.are_videos_full_size"),
    a: [copy("help.are_videos_full_size_answer")],
  },
  {
    q: copy("help.why_don_t_i_see"),
    a: [copy("help.photos_only_travel_while_both")],
    hasPeersLink: true,
  },
  {
    q: copy("help.when_does_a_video_come"),
    a: [copy("help.when_does_a_video_come_answer")],
  },
  {
    q: copy("help.do_i_need_wifi"),
    a: [copy("help.no_but_it_helps_two"), copy("help.justus_suggests_this_after_about")],
  },
  {
    q: copy("help.what_if_i_lose_my"),
    a: [
      copy("help.on_a_new_phone_join"),
      copy("help.if_the_lost_phone_belonged"),
      copy("help.your_photos_are_stored_on"),
    ],
  },
  {
    q: copy("help.is_justus_a_backup"),
    a: [copy("help.no_justus_shares_photos_between")],
  },
  {
    q: copy("help.is_my_video_safe"),
    a: [copy("help.is_my_video_safe_answer")],
  },
  {
    q: copy("help.can_i_save_out"),
    a: [copy("help.can_i_save_out_originals"), copy("help.can_i_save_out_answer")],
  },
  {
    q: copy("help.who_can_see_an_album"),
    a: [copy("help.only_the_people_in_the"), copy("help.removing_someone_moves_the_album")],
  },
  {
    q: copy("help.what_can_the_admin_see"),
    a: [copy("help.the_admin_is_the_person"), copy("help.they_can_t_see_anything")],
  },
  {
    q: copy("help.who_can_add_photos"),
    a: [copy("help.the_admin_chooses_when_they")],
  },
  {
    q: copy("help.how_do_i_get_rid"),
    a: [copy("help.archive_hides_it_on_this")],
  },
  {
    q: copy("help.who_can_delete_a_photo"),
    a: [copy("help.whoever_added_a_photo_can"), copy("help.deleting_a_photo_takes_it")],
  },
];

function peersLink() {
  return html`<a class="ui-btn-primary inline-flex items-center" href=${pathFor("peers")} data-help-peers>
    ${t("help.see_whose_phone")}
  </a>`;
}

function answerLine(text: string) {
  return html`<p>${text}</p>`;
}

function questionRow(item: HelpItem) {
  const lines = item.a.map(answerLine);
  const way = item.hasPeersLink === true ? peersLink() : nothing;
  return html`<details class="ui-card px-4 py-1">
    <summary class="ui-focus ui-fold text-sm font-medium text-fg">
      ${item.q}
    </summary>
    <div class="mb-3 space-y-2 text-sm text-fg">
      ${lines} ${way}
    </div>
  </details>`;
}

/** The Help destination: a short FAQ, starting with what peer to peer means. Under it the way to support. */
export function helpView() {
  const questions = HELP_QA.map(questionRow);
  return html`
    <div class="mx-auto max-w-2xl space-y-6">
      ${settingsLink()}
      <h1 class="text-2xl font-semibold tracking-tight text-fg">${t("help.help")}</h1>

      <section class="space-y-2" aria-label=${copy("help.frequently_asked_questions")}>
        ${questions}
      </section>

      ${supportButton({ open: () => support.open() })} ${softwareList()}
    </div>
  `;
}

function softwareList() {
  const rows = BUNDLED_SOFTWARE.map(softwareRow);
  return html`<div data-software>${rows}</div>`;
}

function softwareRow(software: BundledSoftware) {
  return html`<details class="text-xs text-muted">
    <summary class="ui-focus ui-fold">
      ${software.name} · ${software.license}
    </summary>
    <pre
      class="mb-3 whitespace-pre-wrap font-sans text-fg [overflow-wrap:anywhere]"
    >${software.text}</pre>
  </details>`;
}
