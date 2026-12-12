import { Actor, event, machine, state } from "@mantaq/core";

/**
 * The album's key ids, as the Admin's phone keeps them. `current` seals new photos;
 * `earlier` are the keys older photos were sealed with, oldest first; `sealedTo` lists
 * the people whose keyring entry is sealed to their key. `current` is "" until `albumMade`.
 */
export type AlbumKeyContext = { current: string; earlier: string[]; sealedTo: string[] };

const noKeysYet: AlbumKeyContext = { current: "", earlier: [], sealedTo: [] };

/** The album is being made and has no key yet, so nobody can be let in. */
const noKeyYet = state("noKeyYet")();
/** The album has a key; every person let in has an entry sealed to it. */
const keyed = state("keyed")();

/** The Admin's phone made the album's first key. */
const albumMade = event("albumMade")<{ keyId: string }>();
/** The Admin let a person in: their keyring entry is sealed to the current key. */
const personLetIn = event("personLetIn")<{ identity: string }>();
/** The Admin removed a person: the album moves to a new key, and their entry is dropped. */
const personRemoved = event("personRemoved")<{ identity: string; keyId: string }>();

/** The album's key ids, as the Admin's phone keeps them. Pure: no drive is written here. */
export const albumKeyMachine = machine("albumKey", {
  create: () =>
    Actor({
      inputs: [albumMade, personLetIn, personRemoved],
      internal: [],
      outputs: [],
      states: [noKeyYet, keyed],
      initial: noKeyYet,
      context: noKeysYet,
      setup: (m) => {
        m.state(noKeyYet)
          /** The first key is made; nothing is sealed to it yet. */
          .on(albumMade, {
            to: [keyed],
            handler: (e, { context }) => {
              context.set({ current: e.payload.keyId, earlier: [], sealedTo: [] });
              return { state: keyed };
            },
          })
          /** Someone asks before the key exists: nobody is let in, so nothing changes. */
          .on(personLetIn, {
            to: [noKeyYet],
            handler: () => ({}),
          });
        m.state(keyed)
          /** A person is let in: their entry is sealed to the current key, once. */
          .on(personLetIn, {
            to: [keyed],
            handler: (e, { context }) => {
              const kept = context.get();
              if (kept.sealedTo.includes(e.payload.identity)) return {};
              context.set({ ...kept, sealedTo: [...kept.sealedTo, e.payload.identity] });
              return { state: keyed };
            },
          })
          /** A person is removed: the old key is kept for older photos, the new key seals the rest, and their entry goes. */
          .on(personRemoved, {
            to: [keyed],
            handler: (e, { context }) => {
              const kept = context.get();
              // A repeated delivery: the person is already gone, or the album already has this key.
              if (e.payload.keyId === kept.current || !kept.sealedTo.includes(e.payload.identity)) {
                return {};
              }
              context.set({
                current: e.payload.keyId,
                earlier: [...kept.earlier, kept.current],
                sealedTo: kept.sealedTo.filter((id) => id !== e.payload.identity),
              });
              return { state: keyed };
            },
          });
      },
    }),
});
