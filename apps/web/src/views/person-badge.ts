import { html } from "lit-html";
import { watch } from "@mantaq/lit";
import { picturesActor } from "../machines/pictures-machine";
import { avatarBadge, memberBadge } from "./avatar";

export interface PersonBadgeOptions {
  name: string;
  /** Their seat colour in the album, for the initials. */
  color?: number;
  /** Their member key in an album. */
  memberKey?: string;
  identity?: string;
  /** The person holding this phone. */
  isYou?: boolean;
}

/** A person's round badge: their profile picture once this phone has it, else their initials. */
export function personBadge(options: PersonBadgeOptions) {
  const { name, color, memberKey = "", identity = "", isYou = false } = options;
  return html`${watch(picturesActor, ({ context }) => {
    const theirs = context.byKey[memberKey] ?? context.byIdentity[identity];
    const picture = isYou ? context.own : theirs;
    return picture ? avatarBadge(name, picture) : memberBadge(name, color);
  })}`;
}
