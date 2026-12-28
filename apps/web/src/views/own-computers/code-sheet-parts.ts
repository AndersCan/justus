import type { ComputerCode } from "@justus/core";
import { html, nothing, type TemplateResult } from "lit-html";
import { copy, t } from "../../copy/copy";
import { closeButton } from "../titled-sheet";
import { toast } from "../toast";

/** What the computer calls itself, which can be empty in a link. */
export function computerNameIn(code: Pick<ComputerCode, "name">): string {
  return code.name === "" ? copy("own_computers.the_computer") : code.name;
}

interface LinkBodyOptions {
  how: TemplateResult;
  /** Why what was pasted does not work. */
  problem?: TemplateResult;
  isLink: (text: string) => boolean;
  paste: (text: string) => void;
  close: () => void;
}

/** How to scan the code a computer shows, and a box for the link under it. */
export function linkBody(options: LinkBodyOptions): TemplateResult {
  const { how, problem, isLink, paste, close } = options;

  async function pasteLink(): Promise<void> {
    const text = await navigator.clipboard.readText().catch(() => undefined);
    if (text === undefined) toast(copy("albums.couldn_t_read_the_clipboard"));
    else paste(text);
  }

  /** A whole link in the box needs no other tap. */
  function linkTyped(event: Event): void {
    const input = event.currentTarget;
    if (input instanceof HTMLInputElement && isLink(input.value)) paste(input.value);
  }

  /** What was typed or pasted into the box itself, once the person is done with it. */
  function linkEntered(event: Event): void {
    const input = event.currentTarget;
    if (!(input instanceof HTMLInputElement) || input.value.trim() === "") return;
    paste(input.value);
  }

  const line =
    problem === undefined
      ? nothing
      : html`<p class="mt-1 text-xs text-danger-fg" role="alert">${problem}</p>`;
  return html`<p class="mt-3 text-sm text-fg">${how}</p>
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
    ${line} ${closeButton({ close })}`;
}

interface LookingOptions {
  stop: () => void;
  close: () => void;
}

/** The phone looks for the computer, and goes on once the sheet is closed. */
export function lookingBody(line: TemplateResult, options: LookingOptions): TemplateResult {
  return html`<p class="mt-3 text-sm text-fg">${line}</p>
    <div class="mt-4 flex justify-end gap-2">
      <button class="ui-btn-ghost" type="button" @click=${options.stop}>
        ${t("own_computers.stop")}
      </button>
      <button class="ui-btn-primary" type="button" data-dismiss @click=${options.close}>
        ${t("own_computers.keep_looking")}
      </button>
    </div>`;
}
