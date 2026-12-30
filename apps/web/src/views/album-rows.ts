import { listRow } from "#design/components/list-row.ts";
import { html } from "lit-html";
import type { FolderSummary } from "@justus/core";
import { watch } from "@mantaq/lit";
import { repeat } from "lit-html/directives/repeat.js";
import { copy, t } from "../copy/copy";
import { folders } from "../machines/folders-machine";
import { requestsActor } from "../machines/requests-machine";
import { gridMotion } from "./grid-motion";

/** Shared by the Sharing tab and Photos > Albums: album labels and the Archived list. */
export function roleLabel(role: FolderSummary["role"], pending = false): string {
  if (pending) return copy("member.waiting_for_admin");
  if (role === "creator") return copy("albums.admin");
  if (role === "member") return copy("member.role_collaborator");
  return copy("albums.viewer");
}

/** "Yours · 3 people" or "Yours · Only you", one text node so it reads (and matches) as one line. */
export function roleAndCount(folder: FolderSummary): string {
  if (folder.notice?.kind === "removed") return copy("photo_holders.no_longer_in_this_album");
  if (folder.notice?.kind === "oldVersion") return copy("albums.old_version");
  const count =
    folder.members === 1
      ? copy("albums.only_you")
      : copy("albums.member", { members: folder.members });
  // "Only you" would be the computer.
  if (folder.keptForPerson) return folder.members === 1 ? "" : count;
  return `${roleLabel(folder.role, folder.pending)} · ${count}`;
}

/** The Archived section: only when something is archived; the count adds the Admin's waiting requests. */
export function archivedSection(archived: FolderSummary[], canChange: boolean) {
  const unavailable = !canChange;
  if (archived.length === 0) return null;
  return watch(requestsActor, (q) => {
    const ids = new Set(archived.map((f) => f.id));
    const waiting = q.context.requests.filter((r) => ids.has(r.folderId)).length;
    return html`<details class="ui-card px-4 py-1" data-motion-key="section:archived">
      <summary class="ui-label ui-fold">
        ${archivedSummary(archived.length, waiting)}
      </summary>
      <ul
        class="mb-3 space-y-3"
        aria-label=${copy("albums.archived_albums")}
        ${gridMotion({ keys: archived.map((f) => "archived:" + f.id), settle: "archived" })}
      >
        ${repeat(
          archived,
          (f) => f.id,
          (f) =>
            html`<li data-motion-key=${"archived:" + f.id}>
              ${listRow({
                title: f.name,
                subtitle: roleAndCount(f),
                href: "/sharing/" + f.id,
                trailing: html`${waitingChip(f, q.context.requests)}
                  <button
                    class="ui-btn-ghost shrink-0"
                    aria-label=${copy("albums.restore", { name: f.name })}
                    ?disabled=${unavailable}
                    @click=${() => folders.restore(f.id, f.name)}
                  >
                    ${t("albums.restore_2")}
                  </button>`,
              })}
            </li>`,
        )}
      </ul>
    </details>`;
  });
}

function waitingChip(f: FolderSummary, list: readonly { folderId: string }[]) {
  const waiting = f.role === "creator" ? list.filter((r) => r.folderId === f.id).length : 0;
  if (waiting === 0) return null;
  return html`<span
    class="shrink-0 rounded-full bg-accent px-2 py-0.5 text-xs font-semibold text-on-fill"
    >${copy("albums.n_waiting", { waiting })}</span
  >`;
}

/** "Archived (2)", with " · 1 waiting" when the Admin has requests on archived albums. */
export function archivedSummary(count: number, waiting: number): string {
  return copy("albums.archived_2", {
    count,
    note: waiting > 0 ? copy("albums.waiting", { waiting }) : "",
  });
}
