import type { FolderSummary } from "@justus/core";
import type { TemplateResult } from "lit-html";

type SavedAlbum = Pick<FolderSummary, "id" | "name" | "keepAll" | "keptForPerson" | "notice">;

/**
 * The albums whose saving somebody can switch on this computer, in the order given:
 * - `notice.kind` is "removed" -> left out: the person is out of it, and nothing more comes
 * - `keptForPerson.endsAt` is set -> left out: it stays as it is until that day
 * - any other -> kept, also one without `keptForPerson`, which this computer joined by a link
 */
export function albumsToSave<Album extends SavedAlbum>(albums: readonly Album[]): Album[] {
  void albums;
  throw new Error("skeleton-notimplemented");
}

/**
 * On somebody's computer: which albums it saves, each with a switch. It watches `foldersActor`.
 * - `albumsToSave` of `folders` and then `archived` is empty -> nothing at all, also no title
 * - otherwise -> a `<section data-albums-to-save>` with an h2 `own_computers.albums_here`, looking as the h2 of
 *   `computerCodePart`, and one `<button type="button" role="switch">` per album in a `ul role="list"`: class
 *   `SWITCH_ROW`, the album's name in a span, then `switchTrack`; `data-album-switch` is the album's id
 * - `aria-checked` -> "true" when the album has `keepAll`, "false" without it
 * - a tap on one that is on -> `folders.setKeepAll({ folderId, isOn: false, mobileData: false }, name)`
 * - a tap on one that is off -> the same with `isOn: true`, and `mobileData` false in a phone's app (`inNativeShell()`), true elsewhere
 * - `foldersViewModel(snapshot).busy` -> every switch is `disabled`
 * Failures need nothing here: the machine of the albums shows its own toast.
 */
export function albumsToSavePart(): TemplateResult {
  throw new Error("skeleton-notimplemented");
}
