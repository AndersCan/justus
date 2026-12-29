import { Actor, event, machine, state } from "@mantaq/core";

/** What a new album will hold. Unset: smaller copies. */
export type NewAlbumKind = "originals" | undefined;

/** The person picks one of the two kinds. */
export const kindChosen = event("KIND_CHOSEN")<{ kind: NewAlbumKind }>();

/** One of the two kinds is always chosen. */
const holdingKind = state("holdingKind")();

/** What the next album holds, in every place where one is named. Originals, until the person picks. */
export const newAlbumKindMachine = machine("newAlbumKind", {
  create: () =>
    Actor({
      inputs: [kindChosen],
      internal: [],
      outputs: [],
      states: [holdingKind],
      initial: holdingKind,
      context: { kind: "originals" } as { kind: NewAlbumKind },
      setup: (m) => {
        /** The picked kind replaces the other. */
        m.state(holdingKind).on(kindChosen, {
          handler: (e, { context }) => {
            context.set({ kind: e.payload.kind });
            return {};
          },
        });
      },
    }),
});

export const newAlbumKindActor = newAlbumKindMachine.create();

export const newAlbumKind = {
  choose: (kind: NewAlbumKind) => newAlbumKindActor.send(kindChosen.create({ kind })),
  /** The next album starts from the usual choice again. */
  forget: () => newAlbumKindActor.send(kindChosen.create({ kind: "originals" })),
  chosen: () => newAlbumKindActor.snapshot().context.kind,
};
