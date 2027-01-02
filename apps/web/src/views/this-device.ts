import { copy } from "../copy/copy";
import {
  hasOwnComputers,
  isOnComputer,
  isPersonsComputer,
} from "../machines/own-computer/own-computers";

/** What a page about storage calls the device it is on. */
export function thisDevice(): string {
  return isPersonsComputer() && isOnComputer()
    ? copy("storage.this_computer")
    : copy("storage.this_phone");
}

/** What a page about adding or owning this device calls it. */
export function thisMachine(): string {
  return isOnComputer() ? copy("storage.this_computer") : copy("storage.this_phone");
}

/** Where something is that nobody else has. The backend counts other people only, so it can be on another device of this person too. */
export function ownDevices(): string {
  return hasOwnComputers() ? copy("storage.your_phone_or_computer") : copy("storage.this_phone");
}
