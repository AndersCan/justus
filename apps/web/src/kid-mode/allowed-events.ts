import type {
  blockSpecs,
  computerSpecs,
  newPhoneSpecs,
  convertSpecs,
  friendSpecs,
  lockSpecs,
  logSpecs,
  mediaSpecs,
  networkSpecs,
  peerSpecs,
  photoSpecs,
  prefsSpecs,
  seenSpecs,
  sharedInSpecs,
  shareSpecs,
} from "@justus/core";

type NamesIn<TSpecs extends Record<string, { name: string }>> = TSpecs[keyof TSpecs]["name"];

export type CoreEventName =
  | NamesIn<typeof blockSpecs>
  | NamesIn<typeof computerSpecs>
  | NamesIn<typeof newPhoneSpecs>
  | NamesIn<typeof convertSpecs>
  | NamesIn<typeof friendSpecs>
  | NamesIn<typeof lockSpecs>
  | NamesIn<typeof logSpecs>
  | NamesIn<typeof mediaSpecs>
  | NamesIn<typeof networkSpecs>
  | NamesIn<typeof peerSpecs>
  | NamesIn<typeof photoSpecs>
  | NamesIn<typeof prefsSpecs>
  | NamesIn<typeof seenSpecs>
  | NamesIn<typeof shareSpecs>
  | NamesIn<typeof sharedInSpecs>;

/**
 * What each event may do while Kid mode is on. `allowed`: looking at photos needs it, or the app
 * sends it by itself. `ownChoices`: only to keep Kid mode's own choices. `refused`: it adds,
 * changes, deletes, sends or shares something, or nothing a child does needs it.
 */
export const KID_MODE_EVENTS = {
  "photos.list": "allowed",
  "photos.status": "allowed",
  "photos.folders": "allowed",
  // Which album is on screen, so its photos and people are read.
  "photos.setActive": "allowed",
  "photos.pictures": "allowed",
  "photos.requests": "allowed",
  "photos.flags": "allowed",
  "photos.setNetwork": "allowed",
  "photos.setShownFormats": "allowed",
  "network.read": "allowed",
  // The app sends it by itself, for the album on screen.
  "share.block_screenshots": "allowed",
  // The app sends it by itself, when the page turns dark or light.
  "share.status_bar": "allowed",
  "friends.list": "allowed",
  "blocks.list": "allowed",
  "sharedIn.list": "allowed",
  "seen.read": "allowed",
  "seen.write": "allowed",
  "lock.status": "allowed",
  "lock.confirm": "allowed",
  "prefs.read": "allowed",
  "prefs.write": "ownChoices",
  "computers.read": "allowed",
  "computers.showCode": "refused",
  "computers.hideCode": "refused",
  "computers.add": "refused",
  "computers.stopAdding": "refused",
  "computers.rename": "refused",
  "computers.shutOut": "refused",
  "computers.startOver": "refused",
  "computers.activity": "refused",
  "computers.deletedPhotos": "refused",
  "computers.saveDeleted": "refused",
  "newPhone.read": "allowed",
  "newPhone.showCode": "refused",
  "newPhone.hideCode": "refused",
  "newPhone.bring": "refused",
  "newPhone.stopBringing": "refused",
  "newPhone.answer": "refused",
  "newPhone.startOver": "refused",
  "photos.add": "refused",
  "photos.addOriginal": "refused",
  "photos.addVideo": "refused",
  "photos.cancelAddVideo": "refused",
  "photos.remove": "refused",
  "photos.copyTo": "refused",
  "photos.copyOut": "refused",
  "photos.cancelCopyOut": "refused",
  "photos.saveOut": "refused",
  "photos.join": "refused",
  "photos.enroll": "refused",
  "photos.ask": "refused",
  "photos.createFolder": "refused",
  "photos.setName": "refused",
  "photos.setPicture": "refused",
  "photos.readStaged": "refused",
  "photos.discardStaged": "refused",
  "photos.makeMember": "refused",
  "photos.makeViewer": "refused",
  "photos.setSharing": "refused",
  "photos.removeMember": "refused",
  "photos.report": "refused",
  "photos.dismissFlag": "refused",
  "photos.respond": "refused",
  "photos.turnOffInvite": "refused",
  "photos.setHelper": "refused",
  "photos.saveInviteLink": "refused",
  "photos.endInviteLink": "refused",
  "photos.offerAlbum": "refused",
  "photos.takeBackOffer": "refused",
  "photos.declineOffer": "refused",
  "photos.clearDeclinedFriend": "refused",
  "photos.joinOffer": "refused",
  "photos.archiveAlbum": "refused",
  "photos.restoreAlbum": "refused",
  "photos.setKeepAll": "refused",
  "photos.downloadFirst": "refused",
  "photos.setCover": "refused",
  "photos.storage": "refused",
  "photos.clearSpace": "refused",
  "photos.deleteAlbum": "refused",
  "photos.leaveAlbum": "refused",
  "photos.dismissAlbumNotice": "refused",
  "photos.dismissWhoLeft": "refused",
  "photos.askToAddPhotos": "refused",
  "photos.putAskAway": "refused",
  "photos.dismissWhoJoined": "refused",
  "photos.dismissDeclinedAsk": "refused",
  "photos.cancelAsk": "refused",
  "photos.linkTurnedOff": "refused",
  // Only the backend sends these.
  "photos.changed": "refused",
  "photos.speed": "refused",
  "photos.progress": "refused",
  "photos.clearing": "refused",
  // Only the backend asks the phone for this.
  "convert.toJpeg": "refused",
  "lock.setEnabled": "refused",
  "share.send": "refused",
  "share.send_logs": "refused",
  "share.send_files": "refused",
  "share.save_files": "refused",
  "sharedIn.remove": "refused",
  "media.pickMedia": "refused",
  "media.takeSharedVideos": "refused",
  "media.shrinkVideo": "refused",
  "media.cancelVideo": "refused",
  "media.releaseVideo": "refused",
  "friends.add": "refused",
  "friends.rename": "refused",
  "friends.remove": "refused",
  "friends.link": "refused",
  "friends.linkHolders": "refused",
  "friends.renewLink": "refused",
  "friends.acceptLink": "refused",
  "friends.acceptedLinks": "refused",
  "friends.forgetAccept": "refused",
  "friends.newcomers": "refused",
  "friends.met": "refused",
  "friends.newcomerSeen": "refused",
  "friends.words": "refused",
  "friends.ownWords": "refused",
  "peers.report": "refused",
  "blocks.add": "refused",
  "blocks.remove": "refused",
  "logs.view": "refused",
  "logs.save": "refused",
  "logs.clear": "refused",
} as const satisfies Record<CoreEventName, "allowed" | "ownChoices" | "refused">;

/** The choices Kid mode keeps for itself while it is on. */
const OWN_CHOICES: readonly unknown[] = ["kid-mode", "held-invite"];

interface SentEvent {
  event: string;
  args: Record<string, unknown>;
}

/** Whether Kid mode lets this event out of the page. An event it does not know stays in. */
export function isAllowedInKidMode(sent: SentEvent): boolean {
  const rule = new Map<string, string>(Object.entries(KID_MODE_EVENTS)).get(sent.event);
  if (rule === "ownChoices") return OWN_CHOICES.includes(sent.args.key);
  return rule === "allowed";
}
