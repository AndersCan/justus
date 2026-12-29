import { html } from "lit-html";
import { createRef, ref } from "lit-html/directives/ref.js";
import { foldersActor } from "../machines/folders-machine";
import { type AddSource, photoAdd } from "../machines/photo-add-machine";
import { syncActor } from "../machines/sync-machine";
import type { PickOptions } from "../add-video/create-add-video";
import { currentAddVideo } from "../add-video/current-add-video";
import { imageFiles, otherFiles, planAdd, videoFiles } from "../utils/add-photos";
import { isRefusingChanges } from "../kid-mode/refusing";
import { ownerShown } from "../utils/invite-link";
import { knownAdminName } from "./invite";
import { copy, t } from "../copy/copy";
import { agreeToAddOriginals, holdsOriginals, isTooLarge, leftOutLines } from "./originals";
import { pickOnPhone, READ_AFTER_SHEET_MS, takePhoto } from "./phone-picker";
import { toast } from "./toast";

// Adding photos: check the album can take them (before any picker opens, so a
// dead end never costs a pick), pick one or many, then hand the batch to the
// photo-add machine, which adds them one by one with progress.
//
// In the native shell (Android/iOS WebView) the file input is dead (those
// hosts have no onShowFileChooser), so the host picks (`justus.media`) and
// stages the files where the worklet can import them. In a browser the
// chosen files are posted to the worklet's `POST /photos` route.
const fileInputRef = createRef<HTMLInputElement>();
export function inNativeShell(): boolean {
  return typeof window !== "undefined" && (window as { BareShell?: boolean }).BareShell === true;
}
const foldersNow = () => foldersActor.snapshot().context.folders;

/** The album, if photos can go into it; otherwise tells the user why not. */
export function addableAlbum(folderId: string): string | null {
  if (isRefusingChanges()) return null;
  const plan = planAdd(folderId, foldersNow(), syncActor.snapshot().context.status);
  if (plan.kind === "unknown") {
    toast(copy("gallery.getting_your_access"));
    return null;
  }
  if (plan.kind === "viewer") {
    toast(copy("gallery.you_can_view_but_not", { name: plan.album.name }));
    return null;
  }
  if (plan.kind === "newer") {
    toast(copy("originals.update_to_add", { album: plan.album.name }));
    return null;
  }
  if (plan.kind === "unread") {
    toast(copy("originals.not_arrived", { album: plan.album.name }));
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

/** The videos among these files. Where videos cannot be added there are none, and a toast says why. */
export function addableVideos(files: Parameters<typeof videoFiles>[0]): File[] {
  const videos = videoFiles(files);
  if (currentAddVideo() || videos.length === 0) {
    return videos;
  }
  toast(copy("video_add.not_on_this_computer"), { duration: READ_AFTER_SHEET_MS });
  return [];
}

/** Says how many of these files are neither photos nor videos. A refused video was already explained. */
export function refuseOtherFiles(files: Parameters<typeof otherFiles>[0]): void {
  const n = otherFiles(files).length;
  if (n === 0) return;
  const isAll = n === Array.from(files ?? []).length;
  const text = isAll
    ? copy("gallery.only_photos_can_be_added")
    : copy("gallery.other_files_left_out", { n });
  toast(text, { duration: READ_AFTER_SHEET_MS });
}

async function readAndAdd(request: PickOptions) {
  if (isRefusingChanges()) return "nothingPicked";
  const outcome = await currentAddVideo()?.pick(request);
  if (outcome === "pickFailed") {
    toast(copy("video_add.could_not_open"));
  }
  return outcome;
}

/** Adds these videos to the album. */
async function addVideoFiles(folderId: string, files: File[]): Promise<void> {
  await readAndAdd({ folderId, limit: files.length, files });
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

/** The photos go in first; the videos then wait for them. Answers whether anything is being added. */
export function addFiles(folderId: string, files: { images: File[]; videos: File[] }): boolean {
  const isOriginal = holdsOriginals(folderId);
  const images = isOriginal ? withoutTooLarge(files.images) : files.images;
  const sources = images.map(
    (file): AddSource => (isOriginal ? { kind: "file", file, isOriginal } : { kind: "file", file }),
  );
  const isAddingPhotos = addPicked(folderId, sources, "library");
  if (files.videos.length === 0) return isAddingPhotos;
  void addVideoFiles(folderId, files.videos);
  return true;
}

function withoutTooLarge(images: File[]): File[] {
  const fitting = images.filter((file) => !isTooLarge(file));
  const lines = leftOutLines({ tooLarge: images.length - fitting.length });
  if (lines.length > 0) toast(lines.join(" "), { duration: READ_AFTER_SHEET_MS });
  return fitting;
}

/** Files dropped or pasted, which no picker asked for: an Originals album first says who gets the photos. Videos are never originals. */
export async function addDroppedFiles(
  folderId: string,
  files: { images: File[]; videos: File[] },
): Promise<void> {
  if (files.images.length > 0 && !(await agreeToAddOriginals(folderId))) return;
  addFiles(folderId, files);
}

/** Picked photos → the photo-add machine's batch for the album. Answers false when there are none. */
export function addPicked(
  folderId: string,
  sources: AddSource[],
  via: "library" | "camera" | "shared",
): boolean {
  if (sources.length === 0) return false;
  photoAdd.addMany(sources, folderId, via);
  return true;
}

/** Opens the picker for the album; `onAdding` runs once a batch started. */
export async function startAdd(
  albumId: string,
  via: "library" | "camera" = "library",
  onAdding?: () => void,
) {
  const folderId = addableAlbum(albumId);
  if (!folderId) return;
  const originals = holdsOriginals(folderId);
  if (via === "camera") {
    // The camera in the app makes the smaller copy only.
    if (originals) return;
    const shot = await takePhoto();
    if (shot && addPicked(folderId, [shot], via)) onAdding?.();
    return;
  }
  if (originals && !(await agreeToAddOriginals(folderId))) return;
  if (inNativeShell()) {
    const { photos, videos } = await pickOnPhone(folderId, { originals });
    const isAdding = addPicked(folderId, photos, via);
    if (videos.length > 0) currentAddVideo()?.place({ folderId, items: videos });
    if (isAdding || videos.length > 0) onAdding?.();
    return;
  }
  fileInputRef.value?.click();
}

/** The one label of every add button: a picture and "Add" to see, what it adds for a screen reader. */
export function addLabel() {
  const spoken = currentAddVideo() ? t("gallery.add_photos_or_videos") : t("gallery.add_photos");
  return html`<span class="relative flex items-center gap-2">
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M16 5h6M19 2v6M21 11.5V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7.5" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21" />
    </svg>
    <span aria-hidden="true">${t("gallery.add")}</span>
    <span class="sr-only">${spoken}</span>
  </span>`;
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
      refuseOtherFiles(input.files);
      if (addFiles(albumId, files)) onAdding?.();
      input.value = "";
    }}
  />`;
}
