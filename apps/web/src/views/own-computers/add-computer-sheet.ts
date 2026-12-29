import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import { copy, t } from "../../copy/copy";
import type { NotAddedWhy } from "../../machines/own-computer/add-computer-machine";
import { addComputer, addComputerActor } from "../../machines/own-computer/own-computers";
import { parseComputerLink } from "../../utils/computer-link";
import { modalDialog } from "../modal-dialog";
import { closeButton, sheet } from "../titled-sheet";
import { computerNameIn, linkBody, lookingBody } from "./code-sheet-parts";

const modal = modalDialog();

function enterBody(isWrong: boolean): TemplateResult {
  return linkBody({
    how: t("own_computers.how_to_scan"),
    problem: isWrong ? t("own_computers.not_a_link") : undefined,
    isLink: (text) => parseComputerLink(text) !== undefined,
    paste: addComputer.paste,
    close: addComputer.close,
  });
}

interface ConfirmOptions {
  name: string;
  /** The phone asks for its unlock. */
  isUnlocking: boolean;
}

function confirmBody(options: ConfirmOptions): TemplateResult {
  const { name, isUnlocking } = options;
  return html`<p class="mt-3 text-sm text-fg">${t("own_computers.it_can_open_everything")}</p>
    <div class="mt-4 flex justify-end gap-2">
      <button class="ui-btn-ghost" type="button" data-dismiss @click=${addComputer.close}>
        ${t("invite.cancel")}
      </button>
      <button
        class="ui-btn-primary"
        type="button"
        ?disabled=${isUnlocking}
        @click=${addComputer.agree}
      >
        ${t("own_computers.add_name", { name })}
      </button>
    </div>`;
}

function whyNot(why: NotAddedWhy): TemplateResult {
  switch (why) {
    case "tooOld":
      return t("own_computers.code_too_old");
    case "used":
      return t("own_computers.code_used");
    case "full":
      return t("own_computers.too_many");
    case "shutOut":
      return t("own_computers.was_removed");
    case "owned":
      return t("own_computers.is_owned");
    case "failed":
      return t("own_computers.failed");
  }
}

function notAddedBody(why: NotAddedWhy): TemplateResult {
  const { close, agree } = addComputer;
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

/** The sheet that adds a computer. It also opens by itself when a computer answered. */
export function addComputerSheet(): TemplateResult {
  return html`${watch(addComputerActor, ({ path, payload, context }) => {
    const [state] = path;
    const isWrong = state === "linkIsNoComputer";
    if (isWrong || state === "enteringComputerCode") {
      return sheet(copy("own_computers.add"), {
        modal,
        body: enterBody(isWrong),
        startsOnTitle: true,
      });
    }
    if (state === "noAddComputerSheet" || context.asked === undefined) return nothing;
    const name = computerNameIn(context.asked);
    const isUnlocking = state === "unlockingToAdd";
    if (isUnlocking || state === "confirmingComputer") {
      return sheet(copy("own_computers.add_question", { name }), {
        modal,
        body: confirmBody({ name, isUnlocking }),
      });
    }
    if (state === "reachingComputer") {
      const body = lookingBody(t("own_computers.keep_both_open"), addComputer);
      return sheet(copy("own_computers.looking_for", { name }), { modal, body });
    }
    if (state === "computerNotReached") {
      const body = lookingBody(t("own_computers.check_the_computer"), addComputer);
      return sheet(copy("own_computers.not_found_yet", { name }), { modal, body });
    }
    if (state === "computerIsAdded") {
      const body = html`<p class="mt-3 text-sm text-fg">${t("own_computers.saving_now")}</p>
        ${closeButton({ close: addComputer.close })}`;
      return sheet(copy("own_computers.is_added", { name }), { modal, body });
    }
    if (state !== "computerNotAdded") return nothing;
    const { why } = payload as { why: NotAddedWhy };
    return sheet(copy("own_computers.couldn_t_add", { name }), { modal, body: notAddedBody(why) });
  })}`;
}
