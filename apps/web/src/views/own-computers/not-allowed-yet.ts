import { copy } from "../../copy/copy";

/** The backend's code when a new phone deletes or leaves too soon: the lost one can still say no. */
export const NEW_PHONE_CANNOT_DELETE_YET_CODE = "justus.photos/new-phone-cannot-delete-yet";

interface NotDone {
  /** "delete" or "leave". */
  action: string;
  name: string;
}

interface NotDeleted {
  name: string;
  /** The backend's code for why, when it gave one. */
  code?: string;
}

/** What a new phone says when it can't do that yet. */
export function notAllowedYetText(options: NotDone): string {
  const { action, name } = options;
  return copy("new_phone.cannot_yet", { action, name });
}

/** What the person reads when a photo or video was not deleted. */
export function notDeletedText(options: NotDeleted): string {
  const { name, code } = options;
  return code === NEW_PHONE_CANNOT_DELETE_YET_CODE
    ? notAllowedYetText({ action: "delete", name })
    : copy("lightbox.couldn_t_delete_try_again", { name });
}
