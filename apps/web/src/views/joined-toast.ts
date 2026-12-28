import { onOutput } from "@mantaq/sugar";
import { foldersActor } from "../machines/folders-machine";
import { currentPage, onPageChange } from "../machines/router-machine";
import { joinActor } from "../machines/sharing/join-request";
import { openAlbum } from "../machines/sharing/join-request-machine";
import { joinedText } from "./notices";
import { toast } from "./toast";

/** The album this phone was just let into, until the toast that says so. */
let justIn: string | undefined;

/** Says "You're now in" on the album's page, once the album list has its name. */
function tellJoined(): void {
  const page = currentPage();
  if (justIn === undefined || page?.route !== "photoAlbum" || page.params.id !== justIn) return;
  const album = foldersActor.snapshot().context.folders.find((folder) => folder.id === justIn);
  if (album === undefined) return;
  justIn = undefined;
  if (album.notice === undefined) toast(joinedText(album.name));
}

// The join screens open the album first, so the toast belongs to its page.
onOutput(joinActor, (output) => {
  if (output.type !== openAlbum.type) return;
  const { folderId, isJustIn } = output.payload as ReturnType<typeof openAlbum.create>["payload"];
  if (isJustIn !== true) return;
  justIn = folderId;
  tellJoined();
});

foldersActor.on("change", { fn: tellJoined });

onPageChange((_page, left) => {
  // Whoever left before the name came has seen the album.
  if (left?.route === "photoAlbum" && left.params.id === justIn) justIn = undefined;
  tellJoined();
});
