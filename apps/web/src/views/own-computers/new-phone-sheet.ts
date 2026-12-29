import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import { copy, t } from "../../copy/copy";
import type { NotBackWhy } from "../../machines/own-computer/new-phone-machine";
import { bringBack, newPhoneActor } from "../../machines/own-computer/new-phones";
import { parseNewPhoneLink } from "../../utils/computer-link";
import { modalDialog } from "../modal-dialog";
import { closeButton, sheet } from "../titled-sheet";
import { computerNameIn, linkBody, lookingBody } from "./code-sheet-parts";

const modal = modalDialog();

function enterBody(isWrong: boolean): TemplateResult {
  return linkBody({
    how: html`${t("new_phone.only_your_computer")} ${t("own_computers.how_to_scan")}`,
    problem: isWrong ? t("new_phone.not_a_link") : undefined,
    isLink: (text) => parseNewPhoneLink(text) !== undefined,
    paste: bringBack.paste,
    close: bringBack.close,
  });
}

function confirmBody(): TemplateResult {
  return html`<p class="mt-3 text-sm text-fg">${t("new_phone.old_phone_loses")}</p>
    <div class="mt-4 flex justify-end gap-2">
      <button class="ui-btn-ghost" type="button" data-dismiss @click=${bringBack.close}>
        ${t("invite.cancel")}
      </button>
      <button class="ui-btn-primary" type="button" data-get-albums @click=${bringBack.agree}>
        ${t("new_phone.get_albums")}
      </button>
    </div>`;
}

function whyNot(why: NotBackWhy): TemplateResult {
  switch (why) {
    case "tooOld":
      return t("own_computers.code_too_old");
    case "used":
      return t("new_phone.code_used");
    case "notNew":
      return t("new_phone.not_new");
    case "failed":
      return t("own_computers.failed");
  }
}

function notBackBody(why: NotBackWhy): TemplateResult {
  const { close, agree } = bringBack;
  const line = html`<p class="mt-3 text-sm text-fg" role="alert">${whyNot(why)}</p>`;
  if (why !== "failed") return html`${line} ${closeButton({ close })}`;
  return html`${line}
    <div class="mt-4 flex justify-end gap-2">
      <button class="ui-btn-ghost" type="button" data-dismiss @click=${close}>
        ${t("invite.close")}
      </button>
      <button class="ui-btn-primary" type="button" @click=${agree}>
        ${t("friend_link.try_again")}
      </button>
    </div>`;
}

/** The sheet on a new phone that brings the albums of the lost one back. It also opens by itself when the computer answered. */
export function newPhoneSheet(): TemplateResult {
  return html`${watch(newPhoneActor, ({ path, payload, context }) => {
    const [state] = path;
    const isWrong = state === "linkIsNotForNewPhone";
    if (isWrong || state === "enteringNewPhoneCode") {
      return sheet(copy("new_phone.get_back"), {
        modal,
        body: enterBody(isWrong),
        startsOnTitle: true,
      });
    }
    if (state === "noNewPhoneSheet" || context.asked === undefined) return nothing;
    const name = computerNameIn(context.asked);
    if (state === "confirmingNewPhone") {
      return sheet(copy("new_phone.get_from", { name }), { modal, body: confirmBody() });
    }
    if (state === "reachingOwnComputer") {
      const body = lookingBody(t("own_computers.keep_both_open"), bringBack);
      return sheet(copy("own_computers.looking_for", { name }), { modal, body });
    }
    if (state === "ownComputerNotReached") {
      const body = lookingBody(t("own_computers.check_the_computer"), bringBack);
      return sheet(copy("own_computers.not_found_yet", { name }), { modal, body });
    }
    if (state === "albumsAreBack") {
      const body = html`<p class="mt-3 text-sm text-fg">${t("own_computers.keep_both_open")}</p>
        ${closeButton({ close: bringBack.close })}`;
      return sheet(copy("new_phone.coming_back"), { modal, body });
    }
    if (state !== "albumsNotBack") return nothing;
    const { why } = payload as { why: NotBackWhy };
    return sheet(copy("new_phone.couldn_t_get"), { modal, body: notBackBody(why) });
  })}`;
}

/** For who had Justus on another phone: before this one has any album. */
export function hadJustusButton(): TemplateResult {
  return html`<div class="mt-6 text-center">
    <button class="ui-btn-ghost" type="button" data-had-justus @click=${bringBack.open}>
      ${t("new_phone.had_justus")}
    </button>
  </div>`;
}
