import { onOutput } from "@mantaq/sugar";
import { copy } from "../../copy/copy";
import { gateway } from "../../gateway";
import { toast } from "../../views/toast";
import {
  deletedPhotosMachine,
  deletedPhotosRead,
  deletedPhotosSaved,
  saveDeletedPhotos,
} from "./deleted-photos-machine";

export const deletedPhotosActor = deletedPhotosMachine.create({});

export const deletedPhotos = {
  save: (id: string) => deletedPhotosActor.send(saveDeletedPhotos.create({ id })),
  saveAll: () => deletedPhotosActor.send(saveDeletedPhotos.create({})),
};

/** Only the answer to the last question counts. */
let lastAsked = 0;

/** The backend said how many deleted photos this computer keeps: the same number can be other photos. */
export async function deletedPhotosTold(count: number): Promise<void> {
  lastAsked += 1;
  const asked = lastAsked;
  if (count === 0) {
    deletedPhotosActor.send(deletedPhotosRead.create({ photos: [] }));
    return;
  }
  const answer = await gateway.computers.deletedPhotos().catch((error: unknown) => {
    console.error("deleted photos: could not ask", error);
  });
  const photos = answer?.[1]?.photos;
  if (photos !== undefined && asked === lastAsked) {
    deletedPhotosActor.send(deletedPhotosRead.create({ photos }));
  }
}

/** Says how each copying to the Downloads folder went. */
export function startDeletedPhotos(): void {
  onOutput(deletedPhotosActor, (output) => {
    if (!deletedPhotosSaved.is(output)) return;
    const { id, isAllSaved } = output.payload;
    if (isAllSaved) toast(copy("deleted_photos.saved"));
    else if (id === undefined) toast(copy("deleted_photos.couldn_t_save_all"));
    else toast(copy("deleted_photos.couldn_t_save_one"));
  });
}
