import { Actor, event, state, machine } from "@mantaq/core";
import type { Clock } from "@mantaq/core";
import type { Expectations } from "@mantaq/inspect";
import { withTimeout } from "@mantaq/sugar";
import { askBackend, type Reply } from "../actor-utils";

import { copy } from "../../copy/copy";
/**
 * The owner's invite panel: pick how long a link works, make it, and see when it ends.
 * The end time travels inside the link for the joiner's phone, and is saved on this phone,
 * which turns away asks sent after every link has ended.
 */

export type ValidFor = "10m" | "1h" | "1d" | "7d";

export const VALID_FOR_MS: Record<ValidFor, number> = {
  "10m": 10 * 60_000,
  "1h": 60 * 60_000,
  "1d": 24 * 60 * 60_000,
  "7d": 7 * 24 * 60 * 60_000,
};

export const VALID_FOR_LABEL: Record<ValidFor, string> = {
  "10m": copy("invite_link.10_minutes"),
  "1h": copy("invite_link.1_hour"),
  "1d": copy("invite_link.1_day"),
  "7d": copy("invite_link.7_days"),
};

/** The kind of a link from the span it was made for, within a minute of rounding and save delay; undefined when none fits. */
export function linkKindOf(link: { madeAt: number; endsAt: number }): ValidFor | undefined {
  const span = link.endsAt - link.madeAt;
  const kinds = Object.keys(VALID_FOR_MS) as ValidFor[];
  return kinds.find((k) => Math.abs(VALID_FOR_MS[k] - span) <= 60_000);
}

/** Why an album has no link any more, as far as this phone saw it happen since the app started. */
export interface GoneLink {
  folderId: string;
  why: "turnedOff" | "ranOut";
  /** The end of the one link that was turned off or ran out; missing when all links were turned off. */
  endsAt?: number;
}

type InviteLinkContext = {
  /** The album the link is for. */
  folderId: string;
  /** How long a new link works: 10 minutes, 1 hour, 1 day or 7 days. */
  validFor: ValidFor;
  /** The album the time was picked for; another album's next link keeps the usual 1 day. Unset while nothing is picked. */
  pickedFor?: string;
  /** The album's code that was just turned off; no link is made with it again. */
  offCode: string;
  /** The link that was turned off or ran out last; its album's sheet says so until a link is made for it. */
  gone?: GoneLink;
  /** The latest end time given to a link; a new link with the same end gets a second more. */
  lastExpiresAt: number;
};

/** Turning links off, as the gateway answers it. */
export type InviteLinkPort = {
  turnOff(folderId: string): Promise<Reply<unknown>>;
  /** Saves the link's end time on this phone. */
  saveLinkTime(folderId: string, expiresAt: number): Promise<Reply<unknown>>;
  /** Ends the album's link that ends at `endsAt`; its other links keep working. */
  endLink(folderId: string, endsAt: number): Promise<Reply<unknown>>;
};

const noPort: InviteLinkPort = {
  turnOff: async () => [undefined, {}],
  saveLinkTime: async () => [undefined, {}],
  endLink: async () => [undefined, {}],
};

/** No link has been made yet; the panel shows the time picker. */
const noLinkYet = state("noLinkYet")();
/**
 * The link's end time is being saved on this phone; the link is not handed out until it is.
 * `validFor` is the choice the end time was made from.
 */
const savingLinkTime = state("savingLinkTime")<{
  expiresAt: number;
  code: string;
  validFor: ValidFor;
}>();
/** The link the panel shows: made with the album's code `code`, valid until `expiresAt` (ms since the epoch, whole seconds). */
type ShownLink = { expiresAt: number; code: string };
/** A link was made and works. */
const linkMade = state("linkMade")<ShownLink>();
/** The owner confirmed turning off links: the one that ends at `endsAt`, or all of them without it. `shown` is the link shown until then, if any. */
const turningOffLinks = state("turningOffLinks")<{
  folderId: string;
  endsAt?: number;
  /** The code that stops working; set when all links are turned off. */
  code?: string;
  shown?: ShownLink;
}>();

/** The owner picks how long the link works. */
export const chooseLinkTime = event("chooseLinkTime")<{
  /** The album whose next link gets the time. */
  folderId: string;
  /** How long the link works. */
  validFor: ValidFor;
}>();
/** The owner taps Send or Copy for an album. */
export const createLink = event("createLink")<{
  /** The album to make the link for. */
  folderId: string;
  /** The album's current invite code. */
  code: string;
  /** Makes one more link, also when the one shown still works. */
  isExtra?: boolean;
}>();
/** The owner confirmed ending the album's link that ends at `endsAt`. */
export const endLink = event("endLink")<{
  /** The album the link belongs to. */
  folderId: string;
  /** When the link ends; names the link. */
  endsAt: number;
}>();
/** The owner confirmed turning off every link sent for an album; `code` is the album's current one. */
export const turnOffLink = event("turnOffLink")<{
  /** The album whose links are turned off. */
  folderId: string;
  /** The album's current invite code. */
  code: string;
}>();

/** The link's time ran out. */
const timeRanOut = event("timeRanOut")();
/** The link's time is saved on this phone. */
const linkTimeSaved = event("linkTimeSaved")();
/** Saving the link's time on this phone failed. */
const linkTimeNotSaved = event("linkTimeNotSaved")();
/** The links were turned off. */
const linksOff = event("linksOff")();
/** Turning the links off failed. */
const linksNotOff = event("linksNotOff")();

/** Tells the owner the links are off. */
const linkTurnedOff = event("linkTurnedOff")<{ folderId: string }>();
/** Tells the owner the link could not be made. */
const linkNotSaved = event("linkNotSaved")();
/** Tells the owner the link was ended. */
const linkEnded = event("linkEnded")<{ folderId: string; endsAt: number }>();
/** Tells the owner the link could not be ended. */
const endLinkFailed = event("endLinkFailed")<{ folderId: string }>();
/** Tells the owner the links could not be turned off. */
const turnOffFailed = event("turnOffFailed")<{ folderId: string }>();

interface PickedTime {
  validFor: ValidFor;
  pickedFor?: string;
}

interface ForAlbum {
  folderId: string;
}

/** How long an album's next link works: the time picked for that album, else 1 day. */
export function linkTimeFor(picked: PickedTime, options: ForAlbum): ValidFor {
  return picked.pickedFor === options.folderId ? picked.validFor : "1d";
}

/** The time left picked once an album's link is made or gone: a pick for another album stays. */
function timeAfterLink(picked: PickedTime, options: ForAlbum): ValidFor {
  return picked.pickedFor === options.folderId ? "1d" : picked.validFor;
}

/** Time left until `expiresAt`; a time that is not a number counts as already passed. */
function msUntil(expiresAt: number, now: number): number {
  const left = expiresAt - now;
  return Number.isFinite(left) ? Math.max(0, left) : 0;
}

/** The end of a link made now: a whole second, and not the end the previous link got, so two links made together stay two. */
function endFor(now: number, validFor: ValidFor, lastExpiresAt: number): number {
  const end = Math.floor((now + VALID_FOR_MS[validFor]) / 1000) * 1000;
  return end <= lastExpiresAt && lastExpiresAt - end < 60_000 ? lastExpiresAt + 1000 : end;
}

interface AnyState {
  name: string;
  payload: unknown;
}

/** The link a state shows, if it shows one. */
function shownLink(from: AnyState): ShownLink | undefined {
  return from.name === linkMade.name ? (from.payload as ShownLink) : undefined;
}

/** Everything but `clock` is optional so the flow inspector can build it from a clock alone. */
export const inviteLinkMachine = machine("inviteLink", {
  create: (options: { clock: Clock; port?: InviteLinkPort }) => {
    const { clock, port = noPort } = options;
    return Actor({
      inputs: [chooseLinkTime, createLink, endLink, turnOffLink],
      internal: [timeRanOut, linkTimeSaved, linkTimeNotSaved, linksOff, linksNotOff],
      outputs: [linkTurnedOff, turnOffFailed, linkNotSaved, linkEnded, endLinkFailed],
      states: [noLinkYet, savingLinkTime, linkMade, turningOffLinks],
      initial: noLinkYet,
      clock,
      context: {
        folderId: "",
        validFor: "1d",
        offCode: "",
        lastExpiresAt: 0,
      } as InviteLinkContext,
      setup: (m) => {
        m.any()
          /** The owner picks a time in any state, the save included; a value that is not one of the choices is ignored. */
          .on(chooseLinkTime, {
            handler: (e, { context }) => {
              if (e.payload.validFor in VALID_FOR_MS)
                context.set({
                  ...context.get(),
                  validFor: e.payload.validFor,
                  pickedFor: e.payload.folderId,
                });
              return {};
            },
          });
        for (const at of [noLinkYet, linkMade]) {
          m.state(at)
            /** The owner makes a link that works for the chosen time. The link already shown for this album and code is kept, unless one more is asked for. */
            .on(createLink, {
              to: [savingLinkTime],
              handler: (e, { context, state: from }) => {
                const { folderId, code, isExtra } = e.payload;
                const current = context.get();
                // The code was just turned off; wait for the album's new one.
                if (folderId === "" || code === current.offCode) return {};
                const isShown = folderId === current.folderId && code === shownLink(from)?.code;
                if (isShown && !isExtra) return {};
                const validFor = linkTimeFor(current, e.payload);
                const expiresAt = endFor(clock.now(), validFor, current.lastExpiresAt);
                context.set({
                  ...current,
                  validFor,
                  pickedFor: folderId,
                  folderId,
                  lastExpiresAt: expiresAt,
                  gone: current.gone?.folderId === folderId ? undefined : current.gone,
                });
                return { state: savingLinkTime.create({ expiresAt, code, validFor }) };
              },
            })
            /** The owner ends one link; the link shown stays until the answer comes. */
            .on(endLink, {
              to: [turningOffLinks],
              handler: (e, { state: from }) => {
                const { folderId, endsAt } = e.payload;
                if (folderId === "") return {};
                const shown = shownLink(from);
                return { state: turningOffLinks.create({ folderId, endsAt, shown }) };
              },
            });
        }
        for (const at of [noLinkYet, savingLinkTime, linkMade]) {
          m.state(at)
            /** The owner turns off all links. A link shown stays until the answer comes; one whose time is being saved is not handed out. */
            .on(turnOffLink, {
              to: [turningOffLinks],
              handler: (e, { state: from }) => {
                const { folderId, code } = e.payload;
                if (folderId === "" || code === "") return {};
                const shown = shownLink(from);
                return { state: turningOffLinks.create({ folderId, code, shown }) };
              },
            });
        }
        m.state(linkMade)
          /** A timer runs until the link's end time. */
          .effect({
            name: "untilExpiry",
            sends: [timeRanOut],
            fn: (input) =>
              withTimeout(msUntil(input.state.payload.expiresAt, clock.now()), {
                input,
                event: () => timeRanOut.create(),
              }),
          })
          /** The time ran out, so the panel offers the picker again. */
          .on(timeRanOut, {
            to: [noLinkYet],
            handler: (_e, { context, state }) => {
              const current = context.get();
              const { expiresAt } = state.payload as { expiresAt: number };
              const gone: GoneLink = {
                folderId: current.folderId,
                why: "ranOut",
                endsAt: expiresAt,
              };
              context.set({ ...current, validFor: timeAfterLink(current, current), gone });
              return { state: noLinkYet };
            },
          });
        m.state(savingLinkTime)
          /** The link's time is saved on this phone before the link is handed out. */
          .effect({
            name: "saveLinkTime",
            sends: [linkTimeSaved, linkTimeNotSaved],
            fn: (input) =>
              askBackend(input, {
                ask: () =>
                  port.saveLinkTime(input.context.get().folderId, input.state.payload.expiresAt),
                done: () => linkTimeSaved.create(),
                failed: () => linkTimeNotSaved.create(),
              }),
          })
          /** Saved: the link can be handed out, unless a later pick still needs its own end time saved first. */
          .on(linkTimeSaved, {
            to: [linkMade, savingLinkTime],
            handler: (_e, { context, state }) => {
              const saving = state.payload;
              const current = context.get();
              const { validFor, pickedFor, folderId } = current;
              if (pickedFor === folderId && validFor !== saving.validFor) {
                const expiresAt = endFor(clock.now(), validFor, context.get().lastExpiresAt);
                context.set({ ...context.get(), lastExpiresAt: expiresAt });
                return { state: savingLinkTime.create({ expiresAt, code: saving.code, validFor }) };
              }
              // The time picked was for this link; the next one starts at 1 day again.
              context.set({ ...current, validFor: timeAfterLink(current, current) });
              return { state: linkMade.create({ expiresAt: saving.expiresAt, code: saving.code }) };
            },
          })
          /** Saving failed, so no link is shown and the owner can try again. */
          .on(linkTimeNotSaved, {
            to: [noLinkYet],
            handler: (_e, { context }) => {
              const current = context.get();
              context.set({ ...current, validFor: timeAfterLink(current, current) });
              return { state: noLinkYet, emit: [linkNotSaved.create()] };
            },
          });
        m.state(turningOffLinks)
          /** The one link, or all of them, are turned off on this phone. */
          .effect({
            name: "turnOffLinks",
            sends: [linksOff, linksNotOff],
            fn: (input) => {
              const { folderId, endsAt } = input.state.payload;
              return askBackend(input, {
                ask: () =>
                  endsAt === undefined ? port.turnOff(folderId) : port.endLink(folderId, endsAt),
                done: () => linksOff.create(),
                failed: () => linksNotOff.create(),
              });
            },
          })
          /** Done: the link shown stays when it is not among those turned off, otherwise the panel offers the picker. */
          .on(linksOff, {
            to: [noLinkYet, linkMade],
            handler: (_e, { context, state: from }) => {
              const { folderId, endsAt, code, shown } = from.payload;
              const current = context.get();
              if (endsAt !== undefined) {
                context.set({ ...current, gone: { folderId, why: "turnedOff", endsAt } });
                const isKept = shown !== undefined && shown.expiresAt !== endsAt;
                return {
                  state: isKept ? linkMade.create(shown) : noLinkYet,
                  emit: [linkEnded.create({ folderId, endsAt })],
                };
              }
              context.set({
                ...current,
                offCode: code ?? "",
                gone: { folderId, why: "turnedOff" },
                validFor: timeAfterLink(current, { folderId }),
              });
              const isKept = shown !== undefined && folderId !== current.folderId;
              return {
                state: isKept ? linkMade.create(shown) : noLinkYet,
                emit: [linkTurnedOff.create({ folderId })],
              };
            },
          })
          /** Failed: the panel goes back to what it showed. */
          .on(linksNotOff, {
            to: [noLinkYet, linkMade],
            handler: (_e, { state: from }) => {
              const { folderId, endsAt, shown } = from.payload;
              const failed = endsAt === undefined ? turnOffFailed : endLinkFailed;
              return {
                state: shown ? linkMade.create(shown) : noLinkYet,
                emit: [failed.create({ folderId })],
              };
            },
          });
      },
    });
  },
});

/** A link can always run out. */
export const inviteLinkExpectations: Expectations<typeof inviteLinkMachine> = {
  machine: "inviteLink",
  states: {
    linkMade: { mustSee: [{}] },
  },
};
