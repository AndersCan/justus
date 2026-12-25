import { gateway } from "../gateway";
import { folders, foldersActor } from "../machines/folders-machine";
import { type AppPage, currentPage, onPageChange } from "../machines/router-machine";

/** The person is done looking at `page`. On an album's page they read who joined it, so that line goes from every page. A failure is logged: the line is still there next time, with its Dismiss. */
async function finishReading(page: AppPage | undefined): Promise<void> {
  if (page?.route !== "photoAlbum") return;
  const { id } = page.params;
  const album = foldersActor.snapshot().context.folders.find((folder) => folder.id === id);
  if (album?.whoJoined === undefined) return;
  const [failure] = await gateway.dismissWhoJoined(id);
  if (failure) {
    console.error("joined line: could not clear", failure);
    return;
  }
  folders.refresh();
}

onPageChange((_page, left) => void finishReading(left));

// Most visits end by putting the app away, often for good.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") void finishReading(currentPage());
});
