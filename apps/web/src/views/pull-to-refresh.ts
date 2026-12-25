import { html, nothing } from "lit-html";
import { onOutput } from "@mantaq/sugar";
import { watch } from "@mantaq/lit";
import { copy } from "../copy/copy";
import { refresh, refreshActor, refreshEnded } from "../machines/refresh-machine";
import { type AppPage, currentPage, onPageChange } from "../machines/router-machine";
import { reconnect } from "../transport";
import { announce } from "./announce";
import { followPulls } from "./pull-gesture";
import { toast } from "./toast";
import "./pull-to-refresh.css";

/** The pages a pull refreshes: the lists that change when other people do something. */
const PULLED_PAGES: ReadonlySet<AppPage["route"]> = new Set<AppPage["route"]>([
  "gallery",
  "mine",
  "photoAlbums",
  "photoAlbum",
  "sharing",
]);

/** A zoomed page moves under the finger; a pull there would fight it. */
const ZOOMED_FROM = 1.01;

/** A pull starts on a list page, not zoomed, with no sheet open; pull-gesture.ts sees to it that the page is at its top. */
function mayPull(target: EventTarget | null): boolean {
  const page = currentPage();
  if (page === undefined || !PULLED_PAGES.has(page.route)) return false;
  if ((window.visualViewport?.scale ?? 1) > ZOOMED_FROM) return false;
  if (document.querySelector("dialog[open]") !== null) return false;
  return target instanceof Element;
}

/** Says "Refreshing" once: a press during a refresh is not news. */
function askForRefresh() {
  if (refresh.isRunning()) return;
  announce(copy("refresh.refreshing"));
  reconnect();
  refresh.ask();
}

/** Lets a finger pull `page` down to refresh, and says how every refresh ended, also one from the button. */
export function startPullToRefresh(page: HTMLElement): void {
  const pulls = followPulls(page, {
    mayPull,
    isRefreshing: refresh.isRunning,
    refresh: askForRefresh,
  });
  onPageChange(pulls.release);
  onOutput(refreshActor, (output) => {
    if (!refreshEnded.is(output)) return;
    pulls.release();
    if (output.payload.failed) toast(copy("refresh.could_not_refresh"));
    else announce(copy("refresh.refreshed"));
  });
}

/** The spinner above the top of the page, out of sight until the page is pulled down. */
export function pullSpinner() {
  return html`<div data-pull-spinner aria-hidden="true">
    <span class="h-6 w-6 animate-spin rounded-full border-3 border-solid border-line border-t-accent motion-reduce:animate-none"></span>
  </div>`;
}

interface RefreshButtonOptions {
  disabled: boolean;
}

/** Refresh for a mouse. Where fingers are the way in, it is out of sight until a screen reader or a keyboard reaches it. */
export function refreshButton(options: RefreshButtonOptions) {
  return watch(refreshActor, () => {
    const running = refresh.isRunning();
    const turning = running
      ? "animate-spin motion-reduce:animate-none motion-reduce:opacity-50"
      : "";
    const busy = running ? "true" : nothing;
    return html`<button
      class="ui-icon-btn"
      data-refresh-button
      aria-label=${copy("gallery.refresh")}
      aria-busy=${busy}
      title=${copy("gallery.refresh")}
      ?disabled=${options.disabled}
      @click=${askForRefresh}
    >
      <svg
        class=${turning}
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M20 11a8 8 0 1 0-2.3 6.3" />
        <path d="M20 5v6h-6" />
      </svg>
    </button>`;
  });
}
