import { onOutput } from "@mantaq/sugar";
import { currentAddVideo } from "../add-video/current-add-video";
import { copy } from "../copy/copy";
import { gateway } from "../gateway";
import { copyPhotosActor } from "../machines/copy-photos/copy-photos";
import { galleryActor } from "../machines/gallery-machine";
import { isAdding, photoAddActor } from "../machines/photo-add-machine";
import {
  foundOn,
  isKidModeOn,
  kidModeMachine,
  kidModeNotTurnedOn,
  kidModeTurnedOff,
  slidToTheEnd,
  turnOffTapped,
  turnOnTapped,
} from "../machines/kid-mode-machine";
import { requestsActor } from "../machines/requests-machine";
import { isStoreApp } from "../utils/is-store-app";
import { forgetKidMode, readKidMode, writeKidModeInPage } from "../utils/kid-mode-choices";
import { toast } from "../views/toast";
import { askPhone } from "./ask-phone";
import { refuseChangesWhile } from "./refusing";

/** The app's one Kid mode, on from the start when it was on as the app closed. */
export const kidModeActor = kidModeMachine.create({
  isOnAtStart: readKidMode(),
  port: {
    async saveOn() {
      const outcome = await gateway.prefs.write({ key: "kid-mode", value: "on" });
      if (!outcome[0]) writeKidModeInPage("on");
      return outcome;
    },
    askPhone: () => askPhone({ isPhoneApp: isStoreApp, confirm: gateway.lock.confirm }),
  },
});

export function isKidMode(): boolean {
  return isKidModeOn(kidModeActor.snapshot());
}

refuseChangesWhile(isKidMode);

onOutput(kidModeActor, (output) => {
  if (kidModeTurnedOff.is(output)) {
    forgetKidMode();
    toast(copy("kid_mode.is_off"));
  }
  if (kidModeNotTurnedOn.is(output)) toast(copy("kid_mode.couldnt_turn_on"));
});

/** Whether photos, videos or a No to someone are still on their way. Kid mode would stop them halfway. */
function isStillChanging(): boolean {
  const { heldRemoves, pendingRemove } = galleryActor.snapshot().context;
  const isDeleting = heldRemoves.length > 0 || pendingRemove !== null;
  const isDeclining = requestsActor.snapshot().context.heldDeclines.length > 0;
  const isCopying = copyPhotosActor.snapshot().path[0] === "copyingPhotos";
  const videos = currentAddVideo()?.actor.snapshot();
  const isAddingVideos =
    videos !== undefined &&
    (videos.path[0] !== "nothingToAdd" || videos.context.reading.length > 0);
  const isAddingPhotos = isAdding(photoAddActor.snapshot());
  return [isAddingPhotos, isDeleting, isDeclining, isCopying, isAddingVideos].includes(true);
}

export const kidMode = {
  /** The switch in Settings: turns Kid mode on, or asks who wants it off. */
  switchTapped() {
    if (isKidMode()) {
      kidModeActor.send(turnOffTapped.create());
      return;
    }
    if (isStillChanging()) {
      toast(copy("kid_mode.still_changing"));
      return;
    }
    kidModeActor.send(turnOnTapped.create());
  },
  slidToTheEnd: () => kidModeActor.send(slidToTheEnd.create()),
  /** The phone's saved choices came in after the app had started, and Kid mode was on. */
  foundOn: () => kidModeActor.send(foundOn.create()),
};
