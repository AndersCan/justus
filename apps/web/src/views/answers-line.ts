import type { FolderSummary } from "@justus/core";
import { html, nothing } from "lit-html";
import { copy, t } from "../copy/copy";

interface AnswersLineOptions {
  /** The people this phone saved as friends: identity to name. */
  friends: Readonly<Record<string, string>>;
}

/** The Admin's line while an answer is still on this phone only: with Justus closed now, the person who asked would go on waiting. One computer takes the requests of all albums, so one line is enough for them all. */
export function answersLine(albums: readonly FolderSummary[], options: AnswersLineOptions) {
  const owing = albums.find(
    ({ role, helper }) => role === "creator" && (helper?.answersOnTheWay ?? 0) > 0,
  );
  const computer = owing?.helper;
  if (!computer) return nothing;
  const saved = options.friends[computer.identity];
  const name = saved ?? (computer.name || copy("people.unknown_device"));
  return html`<p
    class="rounded-lg bg-subtle px-3 py-2 text-sm text-fg ring-1 ring-trust-amber/40 [overflow-wrap:anywhere]"
    role="status"
    data-answers-on-the-way
  >
    ${t("computer.keep_open", { name })}
  </p>`;
}
