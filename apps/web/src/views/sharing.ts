import { html, nothing } from "lit-html";
import { watch } from "@mantaq/lit";
import { foldersActor } from "../machines/folders-machine";
import { requestsActor } from "../machines/requests-machine";
import { albumsPanel, joinPanel, pendingAsks } from "./albums";
import { refreshButton } from "./pull-to-refresh";
import { tabs } from "./tabs";

import { copy, t } from "../copy/copy";

/** Renders `view` with the number of things waiting for this person: join requests to answer plus friends' invites to join. */
export function waitingForYou<T>(view: (waiting: number) => T) {
  return watch(requestsActor, (q) =>
    watch(foldersActor, (f) => view(q.context.requests.length + f.context.offers.length)),
  );
}

export type SharingTab = "albums" | "join";

/** Sharing: your albums' people and invites, and joining with an invite link. */
export function sharingView(tab: SharingTab) {
  // No taller than the title, so the tabs stay where they are between the two.
  const refresh =
    tab === "albums"
      ? html`<div class="-my-1.5">${refreshButton({ disabled: false })}</div>`
      : nothing;
  return html`
    <div class="max-w-2xl space-y-5">
      <div class="flex items-center justify-between gap-3">
        <h1 class="text-2xl font-semibold tracking-tight text-fg">${t("sharing.sharing_2")}</h1>
        ${refresh}
      </div>
      ${waitingForYou((waiting) =>
        tabs(
          copy("sharing.sharing_2"),
          [
            {
              id: "albums",
              label: copy("sharing.your_albums"),
              href: "/sharing",
              badge: waiting,
            },
            { id: "join", label: copy("sharing.join_an_album"), href: "/join" },
          ],
          tab,
        ),
      )}
      ${tab === "albums" ? albumsPanel() : html`${pendingAsks()} ${joinPanel()}`}
    </div>
  `;
}
