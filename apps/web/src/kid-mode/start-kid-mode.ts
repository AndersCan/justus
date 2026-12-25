import { onOutput } from "@mantaq/sugar";
import { kidModeTurnedOff } from "../machines/kid-mode-machine";
import { type AppPage, currentPage, onPageChange, open } from "../machines/router-machine";
import { holdInvite, takeHeldInvite } from "../utils/kid-mode-choices";
import { isKidMode, kidModeActor } from "./kid-mode";
import "./kid-mode.css";

const PAGES: ReadonlySet<string> = new Set<AppPage["route"]>([
  "gallery",
  "mine",
  "photoAlbums",
  "photoAlbum",
  "settings",
]);

/** Any page with something to change on it gives way to Photos, also when Back leads to it. */
function stayOnKidPages() {
  const page = currentPage();
  const isForKids = page !== undefined && PAGES.has(page.route);
  if (!isKidMode() || isForKids) return;
  queueMicrotask(() => open("/albums", { replace: true }));
}

interface KidModeStart {
  /** Opens an invite link that waited for Kid mode to end. */
  openInvite: (link: string) => void;
}

function markPage() {
  document.documentElement.toggleAttribute("data-kid-mode", isKidMode());
}

function openHeldInvite(start: KidModeStart) {
  const link = takeHeldInvite();
  if (link !== undefined) start.openInvite(link);
}

/** An invite link the phone hands over waits, so no question comes up under a child's fingers. */
function holdHostInvite(event: Event) {
  const isInvite = event instanceof CustomEvent && typeof event.detail === "string";
  if (!isKidMode() || !isInvite) return;
  event.stopImmediatePropagation();
  holdInvite(event.detail);
}

/** A link out of the app, to a file or to another window does nothing. */
function stopLinksOut(event: Event) {
  if (!isKidMode() || !(event.target instanceof Element)) return;
  const link = event.target.closest("a");
  if (link === null) return;
  const leaves =
    link.origin !== location.origin || link.target !== "" || link.hasAttribute("download");
  if (!leaves) return;
  event.preventDefault();
  event.stopPropagation();
}

/** A long press must not offer to save, share or copy the picture under it. */
function stopPressMenu(event: Event) {
  if (isKidMode()) event.preventDefault();
}

/** What Kid mode needs of the page around the views. Call before anything listens for invites. */
export function startKidMode(start: KidModeStart): void {
  kidModeActor.on("change", { fn: markPage });
  markPage();
  kidModeActor.on("change", { fn: stayOnKidPages });
  onPageChange(stayOnKidPages);
  stayOnKidPages();
  onOutput(kidModeActor, (output) => {
    if (kidModeTurnedOff.is(output)) openHeldInvite(start);
  });
  window.addEventListener("justus:invite", holdHostInvite);
  document.addEventListener("click", stopLinksOut, { capture: true });
  document.addEventListener("contextmenu", stopPressMenu);
  document.addEventListener("dragstart", stopPressMenu);
  if (!isKidMode()) openHeldInvite(start);
}

/** The invite links this start came with; while Kid mode is on they are kept for later and none is answered. */
export function invitesNow(addressInvite: string | undefined): string | undefined {
  if (!isKidMode()) return addressInvite;
  const page: Window & { __justusInvite?: string } = window;
  const link = page.__justusInvite ?? addressInvite;
  delete page.__justusInvite;
  if (link !== undefined) holdInvite(link);
  return undefined;
}
