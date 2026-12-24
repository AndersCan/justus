import type { AddVideo } from "../add-video/create-add-video";
import { type VideoRow, videoRowsOf } from "../add-video/video-rows";
import { copy } from "../copy/copy";
import { announce } from "./announce";
import { isWorthShowing } from "./video-add-rows";
import { videoStateText } from "./video-add-words";

/** Says when a video starts and ends, and keeps the focus on the rows. Call before the first render: it must see the page as it was. */
export function followVideoRows(addVideo: AddVideo): void {
  let before = rowsById(addVideo);
  addVideo.actor.on("change", {
    fn() {
      const after = rowsById(addVideo);
      const lines = [...after.values()].flatMap((row) => spokenLine(before.get(row.id), row));
      before = after;
      if (lines.length > 0) {
        announce(lines.join(" "));
      }
      keepRowFocus();
    },
  });
}

const ROW = "[data-add-row]";

function rowsById(addVideo: AddVideo): Map<string, VideoRow> {
  const rows = videoRowsOf(addVideo.actor.snapshot()).filter(isWorthShowing);
  return new Map(rows.map((row) => [row.id, row]));
}

/** Start, end and failure only; never the percent. */
export function spokenLine(before: VideoRow | undefined, row: VideoRow): string[] {
  if (before?.state === row.state) {
    return [];
  }
  if (row.state === "checking") {
    return [copy("video_add.adding_name", { name: row.name })];
  }
  if (row.state === "added" || row.state === "notAdded") {
    return [copy("video_add.name_state", { name: row.name, state: videoStateText(row) })];
  }
  return [];
}

/** When the focused button goes away, the focus moves to the row now in its place, or to the add button. */
export function keepRowFocus(): void {
  const row = document.activeElement?.closest(ROW);
  if (!row) {
    return;
  }
  const index = allRows().indexOf(row);
  requestAnimationFrame(() => {
    const active = document.activeElement;
    if (active !== null && active !== document.body) {
      return;
    }
    const rows = allRows();
    const next = rows[Math.min(index, rows.length - 1)]?.querySelector("button");
    const fallback = document.querySelector("[data-add-photos]");
    const target = next ?? fallback;
    if (target instanceof HTMLElement) {
      target.focus();
    }
  });
}

function allRows(): Element[] {
  return [...document.querySelectorAll(ROW)];
}
