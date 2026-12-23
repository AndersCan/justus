/**
 * Where one person stands in one album, as this phone knows it. The state is
 * saved, so a restart goes on from it, and it alone says whether the person
 * gets the album's drives. Events are what this phone did, read or heard.
 */
import { Actor, event, machine, state } from "@mantaq/core";

const STANDINGS = [
  "unknown",
  "asked",
  "lettingIn",
  "inAlbum",
  "removing",
  "removed",
  "left",
] as const;
export type StandingName = (typeof STANDINGS)[number];

/** What is saved per person. */
export type Standing = {
  name: StandingName;
  /** Counter of the newest note by the Admin that this phone has about them; 0 for none. */
  counter: number;
  /** The Admin's lists named them since they were last let in: being off the lists then means they left. */
  wasListed: boolean;
};

export const NOBODY: Standing = { name: "unknown", counter: 0, wasListed: false };

type Memory = Omit<Standing, "name">;

/** Nothing ties this person to the album. */
const unknown = state("unknown")();
/** Their request waits on the Admin. */
const asked = state("asked")();
/** The Admin said yes. It is finished at the next start when the app stops here. */
const lettingIn = state("lettingIn")();
/** They are in the album. */
const inAlbum = state("inAlbum")();
/** The Admin removed them. It is finished at the next start when the app stops here. */
const removing = state("removing")();
/** The Admin removed them, and that is written down. */
const removed = state("removed")();
/** They left on their own. */
const left = state("left")();

/** Their request was read. */
const askRead = event("askRead")();
/** Their request is gone, or the Admin said no. */
const askGone = event("askGone")();
/** The Admin said yes. */
const acceptStarted = event("acceptStarted")();
/** They are on the album's lists, and their "in" note is signed. */
const seated = event("seated")<{
  /** @example 1 */
  counter: number;
}>();
/** The yes could not be written. */
const seatFailed = event("seatFailed")();
/** The Admin tapped Remove. */
const removeStarted = event("removeStarted")();
/** They are off the lists, and their "out" note is signed. */
const removeFinished = event("removeFinished")<{
  /** @example 2 */
  counter: number;
}>();
/** Their own phone says that they left. */
const leaveRead = event("leaveRead")();
/** A note signed by the Admin was heard. */
const noteHeard = event("noteHeard")<{
  /** @example "out" */
  says: "in" | "out";
  /** @example 2 */
  counter: number;
}>();
/** The Admin's lists were read. */
const listsRead = event("listsRead")<{
  /** @example "listed" */
  says: "listed" | "removed" | "absent";
  /** Counter of the "out" note behind a removed entry; missing on lists by an older Justus. */
  counter?: number;
}>();

/** The person's standing, from everything this phone learns about them. No drive is written here. */
export const personInAlbumMachine = machine("personInAlbum", {
  create: (options: { start?: Standing }) => {
    const { start = NOBODY } = options;
    const states = { unknown, asked, lettingIn, inAlbum, removing, removed, left };
    const memory: Memory = { counter: start.counter, wasListed: start.wasListed };
    return Actor({
      inputs: [
        askRead,
        askGone,
        acceptStarted,
        seated,
        seatFailed,
        removeStarted,
        removeFinished,
        leaveRead,
        noteHeard,
        listsRead,
      ],
      internal: [],
      outputs: [],
      states: [unknown, asked, lettingIn, inAlbum, removing, removed, left],
      initial: states[start.name],
      context: memory,
      setup: (m) => {
        m.state(unknown)
          /** They ask to join. */
          .on(askRead, { to: [asked], handler: () => ({ state: asked }) });
        m.state(asked)
          /** They took the request back, or got a no. */
          .on(askGone, { to: [unknown], handler: () => ({ state: unknown }) });

        for (const outside of [unknown, asked, removed, left]) {
          m.state(outside)
            /** The Admin says yes, also to somebody who was in the album before. */
            .on(acceptStarted, {
              to: [lettingIn],
              handler: (_e, { context }) => {
                context.set({ ...context.get(), wasListed: false });
                return { state: lettingIn };
              },
            });
        }
        for (const outside of [unknown, asked]) {
          m.state(outside)
            /** The first word about them: the note says whether they are in. */
            .on(noteHeard, {
              to: [inAlbum, removed],
              handler: (e, { context }) => {
                context.set({ counter: e.payload.counter, wasListed: false });
                return { state: e.payload.says === "in" ? inAlbum : removed };
              },
            })
            /** The lists name them as in the album or as removed. */
            .on(listsRead, {
              to: [inAlbum, removed],
              handler: (e, { context }) => {
                const { says, counter } = e.payload;
                if (says === "absent") return {};
                const known = context.get();
                const isListed = says === "listed";
                context.set({ counter: counter ?? known.counter, wasListed: isListed });
                return { state: isListed ? inAlbum : removed };
              },
            });
        }

        m.state(lettingIn)
          /** The yes is written down everywhere. */
          .on(seated, {
            to: [inAlbum],
            handler: (e, { context }) => {
              context.set({ counter: e.payload.counter, wasListed: true });
              return { state: inAlbum };
            },
          })
          /** It could not be written, so the request waits again. */
          .on(seatFailed, { to: [asked], handler: () => ({ state: asked }) });

        for (const inside of [lettingIn, inAlbum]) {
          m.state(inside)
            /** The Admin changes their mind. */
            .on(removeStarted, { to: [removing], handler: () => ({ state: removing }) });
        }

        m.state(inAlbum)
          /** Their phone says that they left. */
          .on(leaveRead, { to: [left], handler: () => ({ state: left }) })
          /** Only a newer note counts: an old "out" may arrive after they were let back in. */
          .on(noteHeard, {
            to: [inAlbum, removed],
            handler: (e, { context }) => {
              const known = context.get();
              const { says, counter } = e.payload;
              if (counter <= known.counter) return {};
              // The lists this phone read may be from before this note.
              context.set({ counter, wasListed: false });
              return { state: says === "in" ? inAlbum : removed };
            },
          })
          /** Off the lists after having been on them means that they left; before that the lists may be the older news. */
          .on(listsRead, {
            to: [inAlbum, removed, left],
            handler: (e, { context }) => {
              const known = context.get();
              const { says, counter = known.counter } = e.payload;
              switch (says) {
                case "listed":
                  context.set({ ...known, wasListed: true });
                  return { state: inAlbum };
                case "removed":
                  if (counter < known.counter) return {};
                  context.set({ ...known, counter });
                  return { state: removed };
                case "absent":
                  return known.wasListed ? { state: left } : {};
              }
            },
          });

        m.state(removing)
          /** The Remove is written down everywhere. */
          .on(removeFinished, {
            to: [removed],
            handler: (e, { context }) => {
              context.set({ counter: e.payload.counter, wasListed: false });
              return { state: removed };
            },
          });

        m.state(left)
          /** A phone never reads older lists than before, so these are from after they were let in again. */
          .on(listsRead, {
            to: [inAlbum, removed],
            handler: (e, { context }) => {
              const known = context.get();
              const { says, counter = known.counter } = e.payload;
              if (says === "absent" || counter < known.counter) return {};
              context.set({ counter, wasListed: says === "listed" });
              return { state: says === "listed" ? inAlbum : removed };
            },
          });
        for (const gone of [removed, left]) {
          m.state(gone)
            /** Only a newer "in" brings them back. */
            .on(noteHeard, {
              to: [inAlbum, removed],
              handler: (e, { context }) => {
                const { says, counter } = e.payload;
                if (counter <= context.get().counter) return {};
                context.set({ counter, wasListed: false });
                return { state: says === "in" ? inAlbum : removed };
              },
            });
        }
        m.state(removed)
          /** A later Remove than the one this phone knew of: an "in" from between the two no longer counts. */
          .on(listsRead, {
            to: [removed],
            handler: (e, { context }) => {
              const known = context.get();
              const { says, counter = known.counter } = e.payload;
              if (says !== "removed" || counter <= known.counter) return {};
              context.set({ ...known, counter });
              return { state: removed };
            },
          });
      },
    });
  },
});

export type PersonActor = ReturnType<typeof personInAlbumMachine.create>;

function isStandingName(value: unknown): value is StandingName {
  return STANDINGS.some((name) => name === value);
}

export function standingOf(actor: PersonActor): Standing {
  const { name } = actor.state;
  // A machine that stopped on an error knows nobody.
  if (!isStandingName(name)) return NOBODY;
  return { name, ...actor.snapshot().context };
}

/** Undefined for anything that is not a saved standing. */
export function parseStanding(raw: unknown): Standing | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const { name, counter, wasListed }: { [Key in keyof Standing]?: unknown } = raw;
  const isCounter = typeof counter === "number" && Number.isSafeInteger(counter) && counter >= 0;
  if (!isStandingName(name)) return undefined;
  return isCounter && typeof wasListed === "boolean" ? { name, counter, wasListed } : undefined;
}

/** Whether somebody standing there gets the album's drives. Not knowing them is a no. */
export function isGivenAlbum(name: StandingName): boolean {
  switch (name) {
    case "lettingIn":
    case "inAlbum":
      return true;
    case "unknown":
    case "asked":
    case "removing":
    case "removed":
    case "left":
      return false;
  }
}
