import { html } from "lit-html";
import { createRef, ref } from "lit-html/directives/ref.js";
import { gateway } from "../gateway";
import { foldersActor } from "../machines/folders-machine";
import { gallery, galleryActor, type AddSource } from "../machines/gallery-machine";
import type { HeldVideos } from "../machines/picked-photos-machine";
import { syncActor } from "../machines/sync-machine";
import type { PickOptions } from "../add-video/create-add-video";
import { currentAddVideo } from "../add-video/current-add-video";
import { imageFiles, planAdd, videoFiles } from "../utils/add-photos";
import { ownerShown } from "../utils/invite-link";
import { knownAdminName } from "./invite";
import { copy } from "../copy/copy";
import { toast } from "./toast";

// Adding photos: check the album can take them (before any picker opens, so a
// dead end never costs a pick), pick one or many, then hand the batch to the
// gallery actor, which adds them one by one with progress.
//
// In the native shell (Android/iOS WebView) the file input is dead (those
// hosts have no onShowFileChooser), so the host picks (`justus.media`) and
// stages the files where the worklet can import them. In a browser the
// chosen files are posted to the worklet's `POST /photos` route.
const fileInputRef = createRef<HTMLInputElement>();
/** A second input for picks made before an album is chosen: route views are cached, so it never shares `fileInputRef`. */
const pickedInputRef = createRef<HTMLInputElement>();
export function inNativeShell(): boolean {
  return typeof window !== "undefined" && (window as { BareShell?: boolean }).BareShell === true;
}
/** How the running batch was picked, for the "Take another" follow-up. */
let batchVia: "library" | "camera" | "shared" = "library";

export const pickedVia = () => batchVia;

const foldersNow = () => foldersActor.snapshot().context.folders;

/** The album, if photos can go into it; otherwise tells the user why not. */
export function addableAlbum(folderId: string): string | null {
  const plan = planAdd(folderId, foldersNow(), syncActor.snapshot().context.status);
  if (plan.kind === "unknown") {
    toast(copy("gallery.getting_your_access"));
    return null;
  }
  if (plan.kind === "viewer") {
    toast(copy("gallery.you_can_view_but_not", { name: plan.album.name }));
    return null;
  }
  if (plan.kind === "pending") {
    const status = syncActor.snapshot().context.status;
    const admin = status?.folder.id === folderId ? knownAdminName(status) : "";
    toast(
      copy("gallery.you_can_add_photos_to", {
        name: plan.album.name,
        owner: ownerShown(admin, "mid"),
      }),
    );
    return null;
  }
  return plan.folderId;
}

/** How many videos one pick on a phone can take. */
const VIDEO_PICK_LIMIT = 10;

/** The album sheet may open at the same time, so this toast stays long enough to be read after it. */
const REFUSAL_TOAST_MS = 10_000;

/** The videos among these files. Where videos cannot be added there are none, and a toast says why. */
export function addableVideos(files: Parameters<typeof videoFiles>[0]): File[] {
  const videos = videoFiles(files);
  if (currentAddVideo() || videos.length === 0) {
    return videos;
  }
  toast(copy("video_add.not_on_this_computer"), { duration: REFUSAL_TOAST_MS });
  return [];
}

/** Says that these files are neither photos nor videos. A refused video was already explained. */
export function refuseOtherFiles(files: Parameters<typeof videoFiles>[0]): void {
  if (videoFiles(files).length === 0) {
    toast(copy("gallery.only_photos_can_be_added"));
  }
}

async function readAndAdd(request: PickOptions) {
  const outcome = await currentAddVideo()?.pick(request);
  if (outcome === "pickFailed") {
    toast(copy("video_add.could_not_open"));
  }
  return outcome;
}

/** Adds these videos to the album, and answers whether there were any. Without files the phone opens its own picker. */
export async function addVideos(folderId: string, files?: File[]): Promise<boolean> {
  const limit = files?.length ?? VIDEO_PICK_LIMIT;
  return (await readAndAdd({ folderId, limit, files })) === "picked";
}

interface SharedVideos {
  batchIds: string[];
  /** How many videos wait in these batches. */
  count: number;
}

/** Adds every video of these shared batches. Answers false when the phone could not take them out of the inbox. */
export async function addSharedVideos(folderId: string, videos: SharedVideos): Promise<boolean> {
  const { batchIds: shared, count: limit } = videos;
  return (await readAndAdd({ folderId, limit, shared })) !== "pickFailed";
}

type PickedListener = (photos: AddSource[], options?: { videos: HeldVideos }) => void;

/** A phone's videos picked on Photos before an album is chosen; `onPicked` gets them once they are read. */
export async function pickVideosAhead(onPicked: PickedListener): Promise<void> {
  const videos = await currentAddVideo()?.readAhead({ limit: VIDEO_PICK_LIMIT });
  if (videos === "pickFailed") {
    toast(copy("video_add.could_not_open"));
  } else if (videos && videos !== "nothingPicked") {
    onPicked([], { videos });
  }
}

/** Puts the videos held for the album sheet into the album. */
export function placeVideos(folderId: string, videos: HeldVideos): void {
  if ("files" in videos) {
    void addVideos(folderId, videos.files);
  } else {
    currentAddVideo()?.place({ folderId, items: videos.items });
  }
}

/** The album sheet was closed without an album. A browser's files need no cleaning up. */
export function dropVideos(videos: HeldVideos | undefined): void {
  if (videos && "items" in videos) {
    currentAddVideo()?.drop(videos);
  }
}

/** The photos go in first; the videos then wait for them. Answers whether anything is being added. */
export function addFiles(folderId: string, files: { images: File[]; videos: File[] }): boolean {
  const sources = files.images.map((file): AddSource => ({ kind: "file", file }));
  const isAddingPhotos = addPicked(folderId, sources, "library");
  if (files.videos.length === 0) return isAddingPhotos;
  void addVideos(folderId, files.videos);
  return true;
}

/** Picked photos → the gallery actor's batch for the album on screen. */
export function addPicked(
  folderId: string,
  sources: AddSource[],
  via: "library" | "camera" | "shared",
): boolean {
  if (sources.length === 0) return false;
  if (galleryActor.snapshot().context.batch?.running) {
    toast(copy("gallery.still_adding_the_last_photos"));
    return false;
  }
  batchVia = via;
  gallery.addMany(sources, folderId);
  return true;
}

/** The toast for photos a pick or a shared batch left out. */
export function skippedText(skipped: number): string {
  return skipped === 1
    ? copy("add_photos.1_photo_couldn_t_be")
    : copy("add_photos.photos_couldn_t_be_added", { failed: skipped });
}

const cancelled = (err: unknown) =>
  err instanceof Error && err.message.toLowerCase().includes("cancelled");

/** The native picker (many at once) or camera; null when cancelled. */
async function pickNative(via: "library" | "camera"): Promise<AddSource[] | null> {
  if (via === "camera") {
    const [err, shot] = await gateway.media.capture();
    if (err || !shot?.path) {
      if (err instanceof Error && err.message === "Could not prepare the photo") {
        toast(copy("add_photos.1_photo_couldn_t_be"));
      } else if (!cancelled(err)) toast(copy("gallery.couldn_t_use_the_camera"));
      return null;
    }
    return [{ kind: "path", ...shot }];
  }
  const [err, result] = await gateway.media.pickMany();
  if (err || !result?.items?.length) {
    if (!cancelled(err)) toast(copy("gallery.couldn_t_open_your_photos"));
    return null;
  }
  if (result.skipped && result.skipped > 0) toast(skippedText(result.skipped));
  return result.items.map((item) => ({ kind: "path", ...item }));
}

/** Opens the picker for the album; `onAdding` runs once a batch started. */
export async function startAdd(
  albumId: string,
  via: "library" | "camera" = "library",
  onAdding?: () => void,
) {
  const folderId = addableAlbum(albumId);
  if (!folderId) return;
  if (inNativeShell()) {
    const sources = await pickNative(via);
    if (sources && addPicked(folderId, sources, via)) onAdding?.();
    return;
  }
  fileInputRef.value?.click();
}

/** Outside the phone apps one button takes both kinds; there videos have their own button. */
export function picksVideosWithPhotos(): boolean {
  return !inNativeShell() && currentAddVideo() !== undefined;
}

function acceptedFiles(): string {
  return currentAddVideo() ? "image/*,video/*" : "image/*";
}

/** The hidden file input the page renders; `onAdding` runs once a batch started. */
export function pickerInput(albumId: string, onAdding?: () => void) {
  return html`<input
    ${ref(fileInputRef)}
    type="file"
    accept=${acceptedFiles()}
    multiple
    class="hidden"
    @change=${(e: Event) => {
      const input = e.target as HTMLInputElement;
      const files = { images: imageFiles(input.files), videos: addableVideos(input.files) };
      if (addFiles(albumId, files)) onAdding?.();
      input.value = "";
    }}
  />`;
}

/** Picks photos on Photos before an album is chosen; `onPicked` gets a non-empty set in picked order. */
export async function pickPhotos(onPicked: (photos: AddSource[]) => void): Promise<void> {
  if (inNativeShell()) {
    const photos = await pickNative("library");
    if (photos) onPicked(photos);
    return;
  }
  pickedInputRef.value?.click();
}

/** The hidden file input behind `pickPhotos` in a browser. */
export function pickedPhotosInput(onPicked: PickedListener) {
  return html`<input
    ${ref(pickedInputRef)}
    type="file"
    accept=${acceptedFiles()}
    multiple
    class="hidden"
    @change=${(e: Event) => {
      const input = e.target as HTMLInputElement;
      const images = imageFiles(input.files);
      const videos = addableVideos(input.files);
      if (images.length + videos.length === 0) {
        refuseOtherFiles(input.files);
        input.value = "";
        return;
      }
      input.value = "";
      const photos = images.map((file): AddSource => ({ kind: "file", file }));
      if (videos.length === 0) onPicked(photos);
      else onPicked(photos, { videos: { files: videos } });
    }}
  />`;
}
