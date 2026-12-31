import { html, type TemplateResult } from "lit-html";
import { copy, t } from "../../copy/copy";
import { bringBack } from "../../machines/own-computer/new-phones";
import { parseNewPhoneLink } from "../../utils/computer-link";
import { drawCodeSheet } from "./code-sheet";

/** The sheet on a new phone that brings the albums of the lost one back. */
export const newPhoneSheet = drawCodeSheet({
  codes: bringBack,
  title: () => copy("new_phone.get_back"),
  how: () => html`${t("new_phone.only_your_computer")} ${t("own_computers.how_to_scan")}`,
  notALink: () => t("new_phone.not_a_link"),
  isLink: (text) => parseNewPhoneLink(text) !== undefined,
  question: (name) => copy("new_phone.get_from", { name }),
  effect: () => t("new_phone.old_phone_loses"),
  agree: () => html`<span data-get-albums>${t("new_phone.get_albums")}</span>`,
  worked: () => copy("new_phone.coming_back"),
  next: () => html`<p class="mt-3 text-sm text-fg">${t("own_computers.keep_both_open")}</p>`,
  couldNot: () => copy("new_phone.couldn_t_get"),
  used: () => t("new_phone.code_used"),
});

/** For who had Justus on another phone: before this one has any album. */
export function hadJustusButton(): TemplateResult {
  return html`<div class="mt-6 text-center">
    <button class="ui-btn-ghost" type="button" data-had-justus @click=${bringBack.open}>
      ${t("new_phone.had_justus")}
    </button>
  </div>`;
}
