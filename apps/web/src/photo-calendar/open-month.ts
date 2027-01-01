import { prefs } from "../machines/prefs-machine";
import { arePhotosMoving, movePhotos } from "../photo-grid/move-photos";
import type { CalendarLook } from "../utils/gallery-density";
import { revealGroup } from "../views/taken-month";

/** Goes from a month of the year calendar to that month of days, at the top of the screen and focused. */
export function openMonth(label: string, pressed: HTMLElement): void {
  openGroup(label, { pressed, look: "month" });
}

/** Goes from a year among all years to its months, at the top of the screen and focused. */
export function openYear(year: string, pressed: HTMLElement): void {
  openGroup(year, { pressed, look: "year" });
}

interface OpenGroupOptions {
  pressed: HTMLElement;
  look: CalendarLook;
}

function openGroup(label: string, options: OpenGroupOptions): void {
  if (arePhotosMoving()) return;
  const root = options.pressed.closest<HTMLElement>("[data-album-photos]");
  if (root === null) return;
  movePhotos({
    root,
    range: { top: 0, bottom: window.innerHeight },
    apply: () => {
      prefs.setZoom(options.look);
      revealGroup(label);
    },
  });
}
