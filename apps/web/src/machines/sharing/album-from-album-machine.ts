import { Actor, event, machine, state } from "@mantaq/core";
import type { NewAlbumKind } from "../new-album-kind-machine";
import type { FriendAnswer, FriendRole } from "./add-friend-machine";

/**
 * Start a new album with the people of an album. Whoever taps it is the new
 * album's Admin. The old album is not changed and no photos are copied: each
 * person adds their own.
 */

/** Someone in the old album, with what they may do there; they are asked to join as the same. */
export type AlbumPerson = { identity: string; name: string; role: FriendRole };

/** The album the new one starts from. */
export type OldAlbum = { name: string; people: AlbumPerson[] };

export type AlbumFromAlbumPort = {
  /** Makes an empty album; rejects when it cannot. */
  makeAlbum(options: { name: string; kind: NewAlbumKind }): Promise<{ albumId: string }>;
  /** Asks one person's phone. A phone that is off is asked once it is back: the answer is then "waiting". */
  invite(options: { albumId: string; person: AlbumPerson }): Promise<FriendAnswer>;
};

const examplePort: AlbumFromAlbumPort = {
  makeAlbum: () => Promise.resolve({ albumId: "new" }),
  invite: ({ person }) =>
    Promise.resolve({ identity: person.identity, name: person.name, outcome: "asked" }),
};

/** The new album as it is being filled in. */
export type AlbumDraft = {
  /** The old album's name. */
  from: string;
  /** The new album's name; empty until Create. */
  name: string;
  /** What it will hold. */
  kind: NewAlbumKind;
  people: AlbumPerson[];
  /** Identities of the people who will be asked. */
  ticked: string[];
};

/** No new album is being started. */
const notStarting = state("notStarting")();
/** The person types a name; everyone from the old album is listed, all ticked. */
const choosingPeople = state("choosingPeople")();
/** The album is being made; nobody has been asked yet. */
const makingAlbum = state("makingAlbum")();
/** The album could not be made, and nobody was asked. */
const couldNotMakeAlbum = state("couldNotMakeAlbum")<{ message: string }>();
/** The new album is open and empty, and the ticked people are being asked. */
const askingPeople = state("askingPeople")<{ albumId: string }>();

/** The person taps "New album with these people". */
export const startAlbumFrom = event("START_ALBUM_FROM")<OldAlbum>();
/** The person ticks or unticks someone. */
export const togglePerson = event("TOGGLE_PERSON")<{ identity: string }>();
/** The person taps Create, with the name they typed and what the album holds. */
export const createAlbum = event("CREATE_ALBUM")<{ name: string; kind: NewAlbumKind }>();
/** The person closes the sheet without making an album. */
export const cancel = event("CANCEL")();
/** The album is made. */
const albumMade = event("ALBUM_MADE")<{ albumId: string }>();
/** The album could not be made. */
const makeFailed = event("MAKE_FAILED")<{ message: string }>();
/** Every phone was asked, or will be once it is back. */
const everyoneAsked = event("EVERYONE_ASKED")<{ answers: FriendAnswer[] }>();

/** The new album is there, so the app can show it. */
export const albumOpened = event("ALBUM_OPENED")<{ albumId: string }>();
/** Who was asked and who could not be, so the app can say so. */
export const peopleAsked = event("PEOPLE_ASKED")<{ name: string; answers: FriendAnswer[] }>();

const emptyDraft: AlbumDraft = { from: "", name: "", kind: undefined, people: [], ticked: [] };

function draftFrom({ name, people }: OldAlbum): AlbumDraft {
  return {
    from: name,
    name: "",
    kind: undefined,
    people,
    ticked: people.map((person) => person.identity),
  };
}

/** The port is injected so tests and the flow page can drive the machine. */
export const albumFromAlbumMachine = machine("albumFromAlbum", {
  create: (options: { port?: AlbumFromAlbumPort }) => {
    const { port = examplePort } = options;
    return Actor({
      inputs: [startAlbumFrom, togglePerson, createAlbum, cancel],
      internal: [albumMade, makeFailed, everyoneAsked],
      outputs: [albumOpened, peopleAsked],
      states: [notStarting, choosingPeople, makingAlbum, couldNotMakeAlbum, askingPeople],
      initial: notStarting,
      context: emptyDraft,
      setup: (m) => {
        for (const at of [notStarting, askingPeople]) {
          /** The sheet opens with everyone ticked. */
          m.state(at).on(startAlbumFrom, {
            to: [choosingPeople],
            handler: (e, { context }) => {
              context.set(draftFrom(e.payload));
              return { state: choosingPeople };
            },
          });
        }

        for (const at of [choosingPeople, couldNotMakeAlbum]) {
          m.state(at)
            /** A ticked person is left out; an unticked one is back in. */
            .on(togglePerson, {
              handler: (e, { context }) => {
                const { identity } = e.payload;
                const draft = context.get();
                const others = draft.ticked.filter((ticked) => ticked !== identity);
                const isTicked = others.length < draft.ticked.length;
                context.set({ ...draft, ticked: isTicked ? others : [...others, identity] });
                return {};
              },
            })
            /** The album is made first; people are asked after that. */
            .on(createAlbum, {
              to: [makingAlbum],
              handler: (e, { context }) => {
                context.set({ ...context.get(), ...e.payload });
                return { state: makingAlbum };
              },
            })
            /** Nothing is made and nobody is asked. */
            .on(cancel, { to: [notStarting], handler: () => ({ state: notStarting }) });
        }

        m.state(makingAlbum)
          /** An empty album is made, with the person as its Admin. */
          .effect({
            name: "makingAlbum",
            sends: [albumMade, makeFailed],
            fn: ({ signal, emit, context }) => {
              const { name, kind } = context.get();
              return port.makeAlbum({ name, kind }).then(
                ({ albumId }) => {
                  if (!signal.aborted) emit(albumMade.create({ albumId }));
                },
                (error: unknown) => {
                  const message = error instanceof Error ? error.message : "unknown error";
                  if (!signal.aborted) emit(makeFailed.create({ message }));
                },
              );
            },
          })
          /** The album opens at once: it does not wait for anyone's phone. */
          .on(albumMade, {
            to: [askingPeople],
            handler: (e) => ({
              state: askingPeople.create(e.payload),
              emit: [albumOpened.create(e.payload)],
            }),
          })
          /** The person sees why, with the same name and people, and can try again. */
          .on(makeFailed, {
            to: [couldNotMakeAlbum],
            handler: (e) => ({ state: couldNotMakeAlbum.create(e.payload) }),
          });

        m.state(askingPeople)
          /** Each ticked person is asked to join, as a Viewer or Collaborator like before. */
          .effect({
            name: "askingPeople",
            sends: [everyoneAsked],
            fn: async ({ signal, emit, context, state: current }) => {
              const { albumId } = current.payload;
              const { people, ticked } = context.get();
              const invited = people.filter((person) => ticked.includes(person.identity));
              const answers = await Promise.all(
                invited.map((person) => port.invite({ albumId, person })),
              );
              if (!signal.aborted) emit(everyoneAsked.create({ answers }));
            },
          })
          /** The app says who was asked. */
          .on(everyoneAsked, {
            to: [notStarting],
            handler: (e, { context }) => ({
              state: notStarting,
              emit: [peopleAsked.create({ name: context.get().name, answers: e.payload.answers })],
            }),
          });
      },
    });
  },
});
