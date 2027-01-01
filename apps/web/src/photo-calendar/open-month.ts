import { prefs } from "../machines/prefs-machine";
import { arePhotosMoving, movePhotos } from "../photo-grid/move-photos";
import { revealGroup } from "../views/taken-month";

/** Goes from a month of the year calendar to that month of days, at the top of the screen and focused. */
export function openMonth(label: string, pressed: HTMLElement): void {
  if (arePhotosMoving()) return;
  const root = pressed.closest<HTMLElement>("[data-album-photos]");
  if (root === null) return;
  movePhotos({
    root,
    range: { top: 0, bottom: window.innerHeight },
    apply: () => {
      prefs.setZoom("month");
      revealGroup(label);
    },
  });
}
