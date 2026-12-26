import { addTargets } from "../../utils/photo-scope";
import type { foldersMachine } from "../folders-machine";
import { isAdding as isPhotoAdding, type PhotoAddActor } from "../photo-add-machine";
import type { addVideoMachine } from "./add-video-machine";

type AddVideoActor = ReturnType<typeof addVideoMachine.create>;
type FoldersActor = ReturnType<typeof foldersMachine.create>;

/** No video starts while photos are added. Answers a function that stops listening. */
export function wireAddVideoToPhotoAdd(
  addVideo: AddVideoActor,
  photoAdd: PhotoAddActor,
): () => void {
  let wasAdding = false;
  function act() {
    const isAdding = isPhotoAdding(photoAdd.snapshot());
    if (isAdding === wasAdding) {
      return;
    }
    wasAdding = isAdding;
    addVideo.send({ type: isAdding ? "PHOTOS_STARTED" : "PHOTOS_ENDED" });
  }
  act();
  return photoAdd.on("change", { fn: act });
}

/** Leaving an album, being removed from it, becoming a Viewer, or its deletion ends the videos picked for it. */
export function wireAddVideoToFolders(addVideo: AddVideoActor, folders: FoldersActor): () => void {
  let open = new Set<string>();
  function act() {
    const targets = addTargets(folders.snapshot().context.folders);
    const stillOpen = new Set(targets.map((folder) => folder.id));
    const lost = [...open].filter((id) => !stillOpen.has(id));
    open = stillOpen;
    for (const folderId of lost) {
      addVideo.send({ type: "ADD_RIGHT_LOST", payload: { folderId } });
    }
  }
  act();
  return folders.on("change", { fn: act });
}
