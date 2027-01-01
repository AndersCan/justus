import { prefs } from "../machines/prefs-machine";
import { arePhotosMoving, movePhotos } from "../photo-grid/move-photos";
import { formatFullDate } from "../utils/time";
import { toast } from "../views/toast";
import type { DayKey } from "./photo-days";

/**
 * Goes from a day of the calendar to that day's photos in the grid. The photos move, then the day's newest
 * photo is held in the middle of the screen and focused, and a toast says the date: the grid names only months. Nothing happens while photos move.
 */
export function openDay(day: DayKey, square: HTMLElement): void {
  if (arePhotosMoving()) return;
  const root = square.closest<HTMLElement>("[data-album-photos]");
  if (root === null) return;
  movePhotos({
    root,
    range: { top: 0, bottom: window.innerHeight },
    apply: () => openDayApply(root, day),
  });
}

/** Shows the day's photos by date taken, then holds its newest one; no such photo, no scroll. */
function openDayApply(root: HTMLElement, day: DayKey): void {
  prefs.showSortForNow("taken");
  prefs.leaveCalendar();
  const tile = openDayTile(root, day);
  if (tile === undefined) return;
  tile.scrollIntoView({ block: "center" });
  tile.focus({ preventScroll: true });
  toast(openDayDate(day));
}

/** "May 1, 2026". */
function openDayDate(day: DayKey): string {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  return formatFullDate(new Date(year, month - 1, date).getTime());
}

/** The first photo tile in `root`, in page order, whose `data-day` is `day`. */
function openDayTile(root: HTMLElement, day: DayKey): HTMLElement | undefined {
  for (const tile of root.querySelectorAll<HTMLElement>("[data-photo-tile]")) {
    if (tile.getAttribute("data-day") === day) return tile;
  }
  return undefined;
}
