import { buildNewPhoneLink, type NewPhoneSummary } from "@justus/core";
import { watch } from "@mantaq/lit";
import { html, type TemplateResult } from "lit-html";
import { copy, t } from "../../copy/copy";
import { newPhoneCode, phonePlaceActor } from "../../machines/own-computer/new-phones";
import { linkEndText } from "../../utils/time";
import { shownCodeBody } from "./computer-code-part";

type Named = NewPhoneSummary["named"];

/** The phone that came last, while the old one can still say no. */
function namedLine(named: Named): TemplateResult | undefined {
  if (named?.state !== "waiting") return undefined;
  const { endsAt } = named;
  const line =
    endsAt === undefined
      ? t("new_phone.waits_for_yes")
      : t("new_phone.replaces_after", { end: linkEndText(endsAt) });
  return html`<span class="text-fg" data-named-phone>${line}</span>`;
}

/** On somebody's computer: a code that gives their new phone the albums of the lost one. */
export function newPhoneCodePart(): TemplateResult {
  function draw(named: Named): TemplateResult {
    const waiting = namedLine(named);
    return shownCodeBody({
      codes: newPhoneCode,
      link: buildNewPhoneLink,
      label: copy("new_phone.qr_code"),
      how: t("new_phone.scan_this"),
      start: {
        // A lost phone is rare: this is not what the page is for.
        isQuiet: true,
        line: waiting ?? t("new_phone.how_to_show"),
        // A new phone has the albums, and it can break as well.
        label: waiting ? t("own_computers.show_new_code") : t("own_computers.show_code"),
      },
    });
  }

  return html`<section class="border-t border-line pt-4" data-new-phone-code>
    <h2 class="text-base font-semibold text-fg">${t("new_phone.lost_your_phone")}</h2>
    ${watch(phonePlaceActor, ({ context }) => draw(context.stand.named))}
  </section>`;
}
