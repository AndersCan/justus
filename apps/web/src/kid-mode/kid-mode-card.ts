import type { Snapshot } from "@mantaq/core";
import { html, nothing, type TemplateResult } from "lit-html";
import { copy, t } from "../copy/copy";
import { isKidModeOn, type KidModeContext, pauseAfter } from "../machines/kid-mode-machine";
import { holdSlide } from "./hold-slide";
import { kidMode } from "./kid-mode";

function findTrack(): HTMLElement | undefined {
  return document.querySelector<HTMLElement>("[data-slide-track]") ?? undefined;
}

/** How far the handle goes: the track less the handle and the gap on both its sides. */
function slideLength(): number {
  const track = findTrack();
  const handle = track?.querySelector<HTMLElement>("[data-slide-handle]");
  if (track === undefined || !handle) return 0;
  return track.clientWidth - handle.offsetWidth - 2 * handle.offsetLeft;
}

const slide = holdSlide({
  track: findTrack,
  length: slideLength,
  reachedEnd: kidMode.slidToTheEnd,
  after: (ms, run) => void setTimeout(run, ms),
});

/** Follows the finger over the whole page, so leaving the handle does not lose it. */
function press(event: PointerEvent) {
  document.addEventListener("pointerdown", slide.pagePressed, { capture: true });
  document.addEventListener("pointermove", slide.moved);
  document.addEventListener("pointerup", slide.lifted);
  document.addEventListener("pointercancel", slide.lifted);
  slide.handlePressed(event);
}

const LAST_STEP = 100;

/** The slider that a keyboard and a screen reader move; let go before the end, it starts over. */
function stepSlider(event: Event) {
  const { target } = event;
  if (target instanceof HTMLInputElement && Number(target.value) >= LAST_STEP) {
    kidMode.slidToTheEnd();
  }
}

function resetSlider(event: Event) {
  if (event.target instanceof HTMLInputElement) event.target.value = "0";
}

function slideTrack(): TemplateResult {
  return html`<div class="relative mt-3">
    <input
      id="kid-mode-slider"
      class="peer sr-only"
      type="range"
      min="0"
      max=${LAST_STEP}
      step="10"
      value="0"
      aria-label=${copy("kid_mode.slide_label")}
      @input=${stepSlider}
      @blur=${resetSlider}
    />
    <div
      class="relative h-14 overflow-hidden rounded-full bg-subtle ring-1 ring-line peer-focus-visible:ring-2 peer-focus-visible:ring-accent"
      data-slide-track
      aria-hidden="true"
    >
      <span class="absolute inset-0 flex items-center justify-center pl-12 text-sm font-medium text-fg"
        >${t("kid_mode.hold_then_slide")}</span
      >
      <span class="absolute inset-y-0 left-0 rounded-full bg-accent-soft" data-slide-fill></span>
      <span
        class="absolute left-1 top-1 flex h-12 w-12 cursor-grab items-center justify-center rounded-full bg-accent text-on-fill"
        data-slide-handle
        @pointerdown=${press}
      >
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M5 12h14M13 6l6 6-6 6" />
        </svg>
      </span>
    </div>
  </div>`;
}

/** What the switch stops, or how long the phone's unlock cannot be asked for again. */
function hintFor(snapshot: Snapshot<KidModeContext>) {
  const { context, path } = snapshot;
  if (path[0] === "pausingBeforeNextTry") {
    return t("kid_mode.wait_then_try", { seconds: pauseAfter(context.tries) / 1000 });
  }
  return isKidModeOn(snapshot) ? t("kid_mode.what_stops") : t("kid_mode.what_it_would_stop");
}

/** Kid mode in Settings: the one switch that turns it on and off. While it is on this is all Settings shows. */
export function kidModeCard(snapshot: Snapshot<KidModeContext>): TemplateResult {
  const [step] = snapshot.path;
  const isOn = isKidModeOn(snapshot);
  const look = isOn ? "ui-radio-card-checked" : "ui-radio-card";
  const track = step === "showingSlideToTurnOff" ? slideTrack() : nothing;
  const word = isOn ? t("kid_mode.on") : t("kid_mode.off");
  const isWaiting = step === "savingKidMode" || step === "pausingBeforeNextTry";
  return html`<section class="ui-card p-5" data-kid-mode-card>
    <h2 class="ui-label mb-3">${t("kid_mode.kid_mode")}</h2>
    <button
      class="flex w-full items-center justify-between gap-4 text-left ${look}"
      type="button"
      role="switch"
      aria-checked=${String(isOn)}
      ?disabled=${isWaiting}
      @click=${kidMode.switchTapped}
    >
      <span>${t("kid_mode.only_look")}</span>
      <span aria-hidden="true">${word}</span>
    </button>
    ${track}
    <p class="mt-3 text-sm text-muted" role="status">${hintFor(snapshot)}</p>
  </section>`;
}
