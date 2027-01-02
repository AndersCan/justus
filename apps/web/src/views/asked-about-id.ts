import { watch } from "@mantaq/lit";
import { html, type TemplateResult } from "lit-html";
import { t } from "../copy/copy";
import { deviceIdsActor } from "../machines/device-ids/device-ids";
import { idIn, isUnread } from "../machines/device-ids/device-ids-machine";
import type { AskedAbout } from "./confirm";
import { idLines, idWait } from "./own-computers/device-id";

function unreadBlock(label: TemplateResult): TemplateResult {
  return html`<div class="mt-4" data-id-unread>
    <p class="text-sm font-medium text-fg">${label}</p>
    <p class="mt-1 text-sm text-muted">${t("confirm.id_not_read")}</p>
  </div>`;
}

export interface AskedAboutIdOptions {
  /** The person the question is about. */
  about: AskedAbout;
  /** The element's id, so Keep can describe it. */
  id: string;
}

/** The ID of the person a question is about, under its title. */
export function askedAboutId(options: AskedAboutIdOptions): TemplateResult {
  const { about, id } = options;
  const { identity, name } = about;
  const label =
    name.trim() === "" ? t("friend_sheet.their_words") : t("friend_sheet.words_of", { name });
  const words =
    identity === undefined
      ? unreadBlock(label)
      : watch(deviceIdsActor, ({ context }) => {
          const found = idIn(context, { identity });
          if (found !== undefined) return idLines(found, { label });
          if (isUnread(context, { identity })) return unreadBlock(label);
          return idWait({ label });
        });
  return html`<div id=${id} data-asked-about>${words}</div>`;
}
