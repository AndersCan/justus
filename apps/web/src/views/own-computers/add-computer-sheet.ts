import type { ComputerCode } from "@justus/core";
import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import { copy, t } from "../../copy/copy";
import type { NotAddedWhy } from "../../machines/own-computer/add-computer-machine";
import { addComputer, addComputerActor } from "../../machines/own-computer/own-computers";
import { parseComputerLink } from "../../utils/computer-link";
import { modalDialog } from "../modal-dialog";
import { closeButton, sheet } from "../titled-sheet";
import { toast } from "../toast";

const modal = modalDialog();

/** What the computer calls itself, which can be empty in a link. */
function nameOf(code: ComputerCode): string {
  return code.name === "" ? copy("own_computers.the_computer") : code.name;
}

async function pasteLink(): Promise<void> {
  const text = await navigator.clipboard.readText().catch(() => undefined);
  if (text === undefined) toast(copy("albums.couldn_t_read_the_clipboard"));
  else addComputer.paste(text);
}

/** A whole link in the box needs no other tap. */
function linkTyped(event: Event): void {
  const input = event.currentTarget;
  if (!(input instanceof HTMLInputElement)) return;
  if (parseComputerLink(input.value) !== undefined) addComputer.paste(input.value);
}

/** What was typed or pasted into the box itself, once the person is done with it. */
function linkEntered(event: Event): void {
  const input = event.currentTarget;
  if (!(input instanceof HTMLInputElement) || input.value.trim() === "") return;
  addComputer.paste(input.value);
}

interface EnterOptions {
  isWrong: boolean;
}

function enterBody(options: EnterOptions): TemplateResult {
  const problem = options.isWrong
    ? html`<p class="mt-1 text-xs text-danger-fg" role="alert">${t("own_computers.not_a_link")}</p>`
    : nothing;
  return html`<p class="mt-3 text-sm text-fg">${t("own_computers.how_to_scan")}</p>
    <label class="mt-4 block text-sm font-medium text-fg" for="computer-link">
      ${t("own_computers.or_paste")}
    </label>
    <div class="mt-1 flex gap-2">
      <input
        id="computer-link"
        class="ui-input min-w-0 flex-1"
        spellcheck="false"
        autocapitalize="none"
        autocomplete="off"
        autocorrect="off"
        @input=${linkTyped}
        @change=${linkEntered}
      />
      <button class="ui-btn-primary" type="button" data-paste-computer @click=${pasteLink}>
        ${t("albums.paste")}
      </button>
    </div>
    ${problem} ${closeButton({ close: addComputer.close })}`;
}

function confirmBody(name: string): TemplateResult {
  return html`<p class="mt-3 text-sm text-fg">${t("own_computers.it_can_open_everything")}</p>
    <div class="mt-4 flex justify-end gap-2">
      <button class="ui-btn-ghost" type="button" data-dismiss @click=${addComputer.close}>
        ${t("invite.cancel")}
      </button>
      <button class="ui-btn-primary" type="button" @click=${addComputer.agree}>
        ${t("own_computers.add_name", { name })}
      </button>
    </div>`;
}

function lookingBody(line: TemplateResult): TemplateResult {
  return html`<p class="mt-3 text-sm text-fg">${line}</p>
    <div class="mt-4 flex justify-end gap-2">
      <button class="ui-btn-ghost" type="button" @click=${addComputer.stop}>
        ${t("own_computers.stop")}
      </button>
      <button class="ui-btn-primary" type="button" data-dismiss @click=${addComputer.close}>
        ${t("own_computers.keep_looking")}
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
  if (why !== "failed") return html`${line} ${closeButton({ close, isMain: true })}`;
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
      return sheet(copy("own_computers.add"), { modal, body: enterBody({ isWrong }) });
    }
    if (state === "noAddComputerSheet" || context.asked === undefined) return nothing;
    const name = nameOf(context.asked);
    if (state === "confirmingComputer") {
      return sheet(copy("own_computers.add_question", { name }), {
        modal,
        body: confirmBody(name),
      });
    }
    if (state === "reachingComputer") {
      const body = lookingBody(t("own_computers.keep_both_open"));
      return sheet(copy("own_computers.looking_for", { name }), { modal, body });
    }
    if (state === "computerNotReached") {
      const body = lookingBody(t("own_computers.check_the_computer"));
      return sheet(copy("own_computers.not_found_yet", { name }), { modal, body });
    }
    if (state === "computerIsAdded") {
      const body = html`<p class="mt-3 text-sm text-fg">${t("own_computers.saving_now")}</p>
        ${closeButton({ close: addComputer.close, isMain: true })}`;
      return sheet(copy("own_computers.is_added", { name }), { modal, body });
    }
    if (state !== "computerNotAdded") return nothing;
    const { why } = payload as { why: NotAddedWhy };
    return sheet(copy("own_computers.couldn_t_add", { name }), { modal, body: notAddedBody(why) });
  })}`;
}
