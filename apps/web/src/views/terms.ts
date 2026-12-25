import { html, nothing } from "lit-html";
import { watch } from "@mantaq/lit";
import { prefs, prefsActor } from "../machines/prefs-machine";
import { copy, t } from "../copy/copy";

/** The public terms page on the Justus site. */
export const TERMS_URL = "https://anderscan.github.io/justus/terms/";

/** The app nav stays hidden on the full-screen terms screen until the phone agrees. */
interface NavAllowedByTermsOptions {
  termsAccepted: 1 | undefined;
  shows: boolean;
}

export function navAllowedByTerms(options: NavAllowedByTermsOptions): boolean {
  return options.termsAccepted === 1 && options.shows;
}

/** Sheets the app opens by itself (an invite link, photos shared from another app). They keep what they hold and show once the phone agrees. */
export function afterTerms(sheets: () => unknown) {
  return watch(prefsActor, (p) => (p.context.termsAccepted === 1 ? sheets() : nothing));
}

/** Shown full-screen once per phone, before welcome and before any album, until the person agrees. */
export function termsView() {
  return html`
    <section class="mx-auto flex max-w-md flex-col gap-6 py-10" data-terms aria-labelledby="terms-title">
      <h1 id="terms-title" class="ui-label text-center">${t("terms.before_you_start")}</h1>
      <ul class="ui-card space-y-3 p-5 text-sm">
        <li>${t("terms.line_no_sexual")}</li>
        <li>${t("terms.line_report_block")}</li>
        <li>${t("terms.line_removed")}</li>
      </ul>
      <p class="text-center text-sm">
        <a class="underline" href=${TERMS_URL} target="_blank" rel="noopener">${t("terms.read_the_terms")}</a>
      </p>
      <button
        class="ui-btn-primary w-full"
        data-agree-terms
        @click=${() => {
          prefs.acceptTerms();
        }}
      >
        ${copy("terms.agree")}
      </button>
    </section>
  `;
}
