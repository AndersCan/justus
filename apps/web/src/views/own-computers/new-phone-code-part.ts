import { buildNewPhoneLink, type ComputerCode, type NewPhoneSummary } from "@justus/core";
import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import { copy, t } from "../../copy/copy";
import { newPhoneCode, newPhoneCodeActor } from "../../machines/own-computer/new-phones";
import { linkEndText } from "../../utils/time";
import { askBody, codeBody } from "./computer-code-part";

type Named = NewPhoneSummary["named"];

/** The phone that came last, while the old one can still say no. */
function namedLine(named: Named): TemplateResult | typeof nothing {
  if (named?.state !== "waiting") return nothing;
  const { endsAt } = named;
  const line =
    endsAt === undefined
      ? t("new_phone.waits_for_yes")
      : t("new_phone.replaces_after", { end: linkEndText(endsAt) });
  return html`<p class="mt-1 text-sm text-fg" role="status" data-named-phone>${line}</p>`;
}

function shownCode(code: ComputerCode | undefined): TemplateResult {
  return codeBody(code === undefined ? undefined : buildNewPhoneLink(code), {
    label: copy("new_phone.qr_code"),
    how: t("new_phone.scan_this"),
    hide: newPhoneCode.hide,
  });
}

/** On somebody's computer: a code that gives their new phone the albums of the lost one. */
export function newPhoneCodePart(): TemplateResult {
  const { show } = newPhoneCode;
  return html`${watch(newPhoneCodeActor, ({ path: [state], payload, context }) => {
    const { named } = context;
    let body = askBody({
      show,
      line: t("new_phone.how_to_show"),
      label: t("own_computers.show_code"),
    });
    if (state === "makingNewPhoneCode") body = shownCode(undefined);
    if (state === "showingNewPhoneCode") body = shownCode((payload as { code: ComputerCode }).code);
    if (state === "newPhoneCodeRanOut") {
      const line = t("own_computers.code_ran_out");
      body = askBody({ show, line, label: t("own_computers.show_new_code") });
    }
    if (state === "newPhoneCodeNotMade") {
      const line = t("own_computers.no_code");
      body = askBody({ show, line, label: t("own_computers.show_code") });
    }
    return html`<section class="border-t border-line pt-4" data-new-phone-code>
      <h2 class="text-base font-semibold text-fg">${t("new_phone.lost_your_phone")}</h2>
      ${namedLine(named)} ${body}
    </section>`;
  })}`;
}
