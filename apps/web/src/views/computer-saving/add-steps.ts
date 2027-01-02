import { thisMachine } from "../this-device";
import { html, nothing, type TemplateResult } from "lit-html";
import { t } from "../../copy/copy";
import { spinner } from "../download-card";
import { CHECK_ICON } from "../own-computers/album-on-computers";

/** One step of adding a computer. "now": it goes on. "next": its turn has not come. */
export interface AddStep {
  state: "done" | "now" | "next";
  label: TemplateResult;
}

/** The steps under each other, in order. */
export function stepList(steps: readonly AddStep[]): TemplateResult {
  return html`<ol
    class="mt-3 flex list-none flex-col gap-2 text-sm"
    data-add-steps
    role="list"
    aria-live="polite"
  >
    ${stepListRows(steps)}
  </ol>`;
}

function stepListRows(steps: readonly AddStep[]): TemplateResult[] {
  return steps.map(stepListRow);
}

function stepListRow(step: AddStep): TemplateResult {
  const current = step.state === "now" ? "step" : nothing;
  return html`<li class="flex items-start gap-2" data-step=${step.state} aria-current=${current}>
    <span class="flex size-5 shrink-0 items-center justify-center" aria-hidden="true"
      >${stepListIcons[step.state]()}</span
    >
    <span class="min-w-0 [overflow-wrap:anywhere] ${stepListLabelClasses[step.state]}"
      >${step.label}</span
    >
  </li>`;
}

const stepListIcons: Record<AddStep["state"], () => TemplateResult> = {
  done: () => html`<span class="text-ok-fg">${CHECK_ICON}</span>`,
  now: () => spinner(),
  next: () => html`<span class="size-3 rounded-full border-2 border-solid border-line"></span>`,
};

const stepListLabelClasses: Record<AddStep["state"], string> = {
  done: "text-fg",
  now: "font-medium text-fg",
  next: "text-muted",
};

/** How far adding a computer is, once the two found each other. "added": what it has can't be said. */
export type AddStage = "adding" | "getting" | "added" | "done";

interface StepWords {
  found: () => TemplateResult;
  adding: () => TemplateResult;
  added: () => TemplateResult;
}

/** The steps: `found` is done by then. */
function stepsOf(stage: AddStage, words: StepWords): TemplateResult {
  const isAdded = stage !== "adding";
  const isDone = stage === "done";
  const first: AddStep[] = [
    { state: "done", label: words.found() },
    { state: isAdded ? "done" : "now", label: isAdded ? words.added() : words.adding() },
  ];
  if (stage === "added") return stepList(first);
  const last = { adding: "next", getting: "now", done: "done" } as const;
  const label = isDone ? t("own_computers.has_everything_here") : t("own_computers.saving_albums");
  return stepList([...first, { state: last[stage], label }]);
}

/** The steps as the computer says them. */
export function stepsOnComputer(stage: AddStage): TemplateResult {
  return stepsOf(stage, {
    found: () => t("own_computers.found_phone"),
    adding: () => t("own_computers.adding_this", { here: thisMachine() }),
    added: () => t("own_computers.added_this", { here: thisMachine() }),
  });
}

interface StepsOnPhoneOptions {
  stage: AddStage;
}

/** The steps as the phone says them, with the computer's `name`. */
export function stepsOnPhone(name: string, options: StepsOnPhoneOptions): TemplateResult {
  return stepsOf(options.stage, {
    found: () => t("own_computers.found_name", { name }),
    adding: () => t("own_computers.adding_name", { name }),
    added: () => t("own_computers.is_added", { name }),
  });
}
