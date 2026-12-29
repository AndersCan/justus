import type { Snapshot } from "@mantaq/core";
import { onOutput } from "@mantaq/sugar";
import { gateway } from "../../gateway";
import { toast } from "../../views/toast";
import type { Reply } from "../actor-utils";
import { sync } from "../sync-machine";
import {
  chooseLinkTime,
  inviteLinkMachine,
  createLink,
  endLink,
  turnOffLink,
  type GoneLink,
  type ValidFor,
} from "./invite-link-machine";

import { copy } from "../../copy/copy";
/** What the invite panel draws: which state, for which album, and when the link ends. */
export type InviteLinkView = {
  state: "noLinkYet" | "savingLinkTime" | "linkMade" | "turningOffLinks";
  folderId: string;
  validFor: ValidFor;
  /** The album `validFor` was picked for. */
  pickedFor?: string;
  /** The code that was just turned off; a link must not carry it. */
  offCode: string;
  /** The link that was turned off or ran out last. */
  gone?: GoneLink;
  expiresAt?: number;
  /** The code the shown link was saved for. */
  code?: string;
  /** The end of the one link being turned off. */
  endingEndsAt?: number;
  /** Every link of the album is being turned off. */
  isTurningOffAll?: boolean;
};

interface TurningOff {
  endsAt?: number;
}

/** Which links are being turned off. */
function turningOffOf(payload: TurningOff) {
  const { endsAt } = payload;
  return endsAt === undefined ? { isTurningOffAll: true } : { endingEndsAt: endsAt };
}

/** What the invite panel draws, as a pure function of the actor snapshot. */
export function inviteLinkViewOf(snapshot: Snapshot<unknown>): InviteLinkView {
  const context = snapshot.context as {
    folderId: string;
    validFor: ValidFor;
    pickedFor?: string;
    offCode: string;
    gone?: GoneLink;
  };
  const state = snapshot.path[0] as InviteLinkView["state"];
  return {
    state,
    folderId: context.folderId,
    validFor: context.validFor,
    pickedFor: context.pickedFor,
    offCode: context.offCode,
    gone: context.gone,
    ...(state === "linkMade"
      ? {
          expiresAt: (snapshot.payload as { expiresAt: number; code: string }).expiresAt,
          code: (snapshot.payload as { expiresAt: number; code: string }).code,
        }
      : {}),
    ...(state === "turningOffLinks" ? turningOffOf(snapshot.payload as TurningOff) : {}),
  };
}

/** Reads the album again once a change to its links is saved, so its list follows. */
async function thenRefresh(change: Promise<Reply<unknown>>): Promise<Reply<unknown>> {
  const reply = await change;
  if (!reply[0]) sync.refresh();
  return reply;
}

export const inviteLinkActor = inviteLinkMachine.create({
  port: {
    saveLinkTime: (folderId, expiresAt) => thenRefresh(gateway.saveInviteLink(folderId, expiresAt)),
    endLink: (folderId, endsAt) => thenRefresh(gateway.endInviteLink(folderId, endsAt)),
    turnOff: (folderId) => thenRefresh(gateway.turnOffInvite(folderId)),
  },
});

onOutput(inviteLinkActor, (e) => {
  if (e.type === "linkTurnedOff") toast(copy("invite_link.links_turned_off"));
  if (e.type === "linkNotSaved") toast(copy("invite_link.couldn_t_make_the_link"));
  if (e.type === "linkEnded") toast(copy("invite_link.link_ended"));
  if (e.type === "endLinkFailed") toast(copy("invite_link.couldn_t_end_the_link"));
  if (e.type === "turnOffFailed") toast(copy("invite_link.couldn_t_turn_off_the"));
});

interface NewLink {
  /** The album's current invite code. */
  code: string;
  /** Makes one more link, also when the last one still works. */
  isExtra?: boolean;
}

export const inviteLink = {
  chooseLinkTime: (folderId: string, validFor: ValidFor) =>
    inviteLinkActor.send(chooseLinkTime.create({ folderId, validFor })),
  createLink: (folderId: string, link: NewLink) =>
    inviteLinkActor.send(createLink.create({ folderId, ...link })),
  endLink: (folderId: string, link: { endsAt: number }) =>
    inviteLinkActor.send(endLink.create({ folderId, ...link })),
  turnOffLink: (folderId: string, code: string) =>
    inviteLinkActor.send(turnOffLink.create({ folderId, code })),
};
