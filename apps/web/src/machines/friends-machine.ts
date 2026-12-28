import { Actor, event, state, type Snapshot, machine } from "@mantaq/core";
import { FriendError, type Friend, type FriendWords } from "@justus/core";
import type { FriendAlbum } from "../utils/friend-albums";
import { gateway } from "../gateway";
import { runInvoke } from "./actor-utils";

import { copy } from "../copy/copy";
/**
 * Add a person to the friends list: the sheet opened from a member row shows
 * who they are, lets the person give them a name, and saves it on this device.
 * The friends list is loaded once when the app starts.
 */

/** `words` are the six words of this person and of you; absent until read or if they cannot be.
 * `joinedAs` is the name they joined the open album with; absent when the sheet is not opened from an album. */
export type FriendTarget = {
  identity: string;
  ownName: string;
  joinedAs?: string;
  words?: FriendWords;
};
export type FriendsPort = Pick<
  typeof gateway.friends,
  "list" | "add" | "rename" | "remove" | "words"
>;

/** Takes one member out of an album this phone runs. */
export type RemoveMemberPort = (albumId: string, memberKey: string) => Promise<[unknown, unknown]>;

export const FRIEND_NAME_LIMIT = 40;
export const SAVE_FAILED_COPY = copy("friends.couldn_t_save_try_again");

/** The saved friends are being read from this device; the sheet cannot open yet. */
const loadingFriends = state("loadingFriends")();
/** No friend sheet is showing. */
const friendSheetClosed = state("friendSheetClosed")();
/** A friend is being taken off this phone's list; the Remove buttons wait. */
const removingFriend = state("removingFriend")<{
  identity: string;
  name: string;
  albums: FriendAlbum[];
}>();
/** The friend is off the list; each album they are in is being changed in turn, and the Remove buttons wait. */
const removingFromAlbums = state("removingFromAlbums")<{ name: string; albums: FriendAlbum[] }>();
/** The sheet shows one person from the album and whether they are already a friend. */
const showingMember = state("showingMember")<FriendTarget>();
/** The person is typing the name to give this friend, or the new name of a saved friend. */
const namingFriend = state("namingFriend")<FriendTarget & { draft: string; renaming?: boolean }>();
/** The name is being saved on this device; the buttons wait. */
const savingFriend = state("savingFriend")<FriendTarget & { name: string; renaming?: boolean }>();

/** The person taps a member to see them in the friend sheet. */
const open = event("OPEN_FRIEND")<{ target: FriendTarget }>();
/** The person taps Add to friends. */
const add = event("ADD")();
/** The person taps Rename on a saved friend. */
const rename = event("RENAME")();
/** The person types in the name field. */
const type = event("TYPE")<{ text: string }>();
/** The person taps Save. */
const save = event("SAVE")();
/** The person closes the friend sheet. */
const close = event("CLOSE")();
/** The saved friends were read from this device. */
const loaded = event("FRIENDS_LOADED")<{ friends: Friend[] }>();
/** The saved friends could not be read. */
const loadFailed = event("LOAD_FAILED")<{ message: string }>();
/** The friend was saved. */
const saved = event("SAVED")<{ friend: Friend }>();
/** The person confirmed taking a saved friend off the list. */
const remove = event("REMOVE")<{ identity: string; albums?: FriendAlbum[] }>();
/** Every album was tried; `failed` names the ones where the friend stayed. */
const albumsDone = event("ALBUMS_DONE")<{ removed: FriendAlbum[]; failed: string[] }>();
/** The friend was taken off the list. */
const removed = event("REMOVED")();
/** The friend could not be taken off the list. */
const removeFailed = event("REMOVE_FAILED")<{ message: string }>();
/** The friend being renamed is no longer on the list. */
const friendGone = event("FRIEND_GONE")();
/** The words of the person in the sheet, and your own, were worked out. */
const wordsRead = event("WORDS_READ")<{ identity: string; words: FriendWords }>();
/** Settings read this phone's own ID. */
const ownIdRead = event("OWN_ID_READ")<{ id: string }>();
/** The friends were read again: somebody became a friend through a link. */
const listRead = event("LIST_READ")<{ friends: readonly Friend[] }>();
/** Which friends this phone finds without an album was read. */
const metRead = event("MET_READ")<{ identities: readonly string[] }>();
/** The friend could not be saved. */
const saveFailed = event("SAVE_FAILED")<{ message: string }>();
/** A new friend was saved under this name, so the app can say so. */
const friendSaved = event("FRIEND_SAVED")<{ name: string }>();

/** A friend was taken off the list, so the app can say so. */
const friendRemoved = event("FRIEND_REMOVED")<{
  name: string;
  /** The same albums, with the keys the friend had in them. */
  takenOutOf?: FriendAlbum[];
  /** Album names the friend was taken out of; absent when none were asked for. */
  albums?: string[];
  /** Album names where taking the friend out failed. */
  failed?: string[];
}>();
/** A friend could not be taken off the list, so the app can say so. */
const friendNotRemoved = event("FRIEND_NOT_REMOVED")<{ name: string }>();

type FriendsContext = {
  friends: Record<string, string>;
  error: string | null;
  /** This phone's own ID, for Settings; undefined until read. */
  ownId: string | undefined;
  /** The friends this phone finds without an album; undefined until read. */
  met?: readonly string[];
};

function namesOf(friends: readonly Friend[]): Record<string, string> {
  return Object.fromEntries(friends.map(({ identity, name }) => [identity, name]));
}

const initialContext: FriendsContext = { friends: {}, error: null, ownId: undefined };

/** The friends port is injected so tests and the flow inspector can drive the machine. */
export const friendsMachine = machine("friends", {
  create: (options: { port?: FriendsPort; removeMember?: RemoveMemberPort }) => {
    const { port = gateway.friends, removeMember = gateway.removeMember } = options;
    return Actor({
      inputs: [open, add, rename, type, save, close, remove, ownIdRead, listRead, metRead],
      internal: [
        loaded,
        loadFailed,
        saved,
        saveFailed,
        friendGone,
        removed,
        removeFailed,
        albumsDone,
        wordsRead,
      ],
      outputs: [friendSaved, friendRemoved, friendNotRemoved],
      states: [
        loadingFriends,
        friendSheetClosed,
        showingMember,
        namingFriend,
        savingFriend,
        removingFriend,
        removingFromAlbums,
      ],
      initial: loadingFriends,
      context: initialContext,
      setup: (m) => {
        m.any()
          /** The own ID is kept in any state; it opens and closes nothing. */
          .on(ownIdRead, {
            handler: (e, opts) => {
              opts.context.set({ ...opts.context.get(), ownId: e.payload.id });
              return {};
            },
          })
          /** Kept in any state too: Settings says whom an album invite cannot reach. */
          .on(metRead, {
            handler: (e, { context }) => {
              context.set({ ...context.get(), met: e.payload.identities });
              return {};
            },
          })
          /** The list is the new one in any state; an open sheet stays. */
          .on(listRead, {
            handler: (e, { context }) => {
              context.set({ ...context.get(), friends: namesOf(e.payload.friends) });
              return {};
            },
          });
        m.state(loadingFriends)
          /** The saved friends are read from this device; if that fails, the app carries on with no friends. */
          .effect({
            name: "loadingFriends",
            sends: [loaded, loadFailed],
            fn: ({ signal, emit }) =>
              runInvoke(
                signal,
                () => port.list(),
                (result) =>
                  emit(
                    loaded.create({
                      friends: (result as { friends: Friend[] } | null)?.friends ?? [],
                    }),
                  ),
                (message) => {
                  console.error("friends: could not load", message);
                  emit(loadFailed.create({ message }));
                },
              ),
          })
          /** The friends are known, so the sheet can open. */
          .on(loaded, {
            to: [friendSheetClosed],
            handler: (e, opts) => {
              const friends = namesOf(e.payload.friends);
              opts.context.set({ ...opts.context.get(), friends, error: null });
              return { state: friendSheetClosed };
            },
          })
          /** Reading the friends failed; nobody is shown as a friend and no error is shown. */
          .on(loadFailed, {
            to: [friendSheetClosed],
            handler: () => ({ state: friendSheetClosed }),
          });
        m.state(friendSheetClosed)
          /** The person taps a member and the friend sheet opens for them. */
          .on(open, {
            to: [showingMember],
            handler: (e, opts) => {
              opts.context.set({ ...opts.context.get(), error: null });
              return { state: showingMember.create(e.payload.target) };
            },
          })
          /** Remove starts only for someone on the list. */
          .on(remove, {
            to: [removingFriend, friendSheetClosed],
            handler: (e, opts) => {
              const { identity } = e.payload;
              const name = opts.context.get().friends[identity];
              if (name === undefined) return { state: friendSheetClosed };
              return {
                state: removingFriend.create({ identity, name, albums: e.payload.albums ?? [] }),
              };
            },
          });
        m.state(showingMember)
          /** The words are read once per sheet opening; a failure leaves the sheet without them. */
          .effect({
            name: "readingWords",
            sends: [wordsRead],
            fn: ({ signal, emit, state: current }) => {
              const { identity, words } = current.payload;
              if (words !== undefined) return;
              return runInvoke(
                signal,
                () => port.words(identity),
                (result) => {
                  const found = (result as { words?: FriendWords } | null)?.words;
                  if (found?.theirs && found.yours) {
                    emit(wordsRead.create({ identity, words: found }));
                  }
                },
                (message) => console.error("friends: could not read words", message),
              );
            },
          })
          /** The words arrived while the sheet still shows this person. */
          .on(wordsRead, {
            to: [showingMember],
            handler: (e, opts) => {
              // Same state name, so only a context write makes the view redraw.
              opts.context.set({ ...opts.context.get() });
              return {
                state: showingMember.create({ ...opts.state.payload, words: e.payload.words }),
              };
            },
          })
          /** The person starts naming a member who is not a friend yet, with their own name as the first draft. */
          .on(add, {
            to: [namingFriend, showingMember],
            handler: (_e, opts) => {
              const target = opts.state.payload;
              if (opts.context.get().friends[target.identity] !== undefined) {
                return { state: showingMember.create(target) };
              }
              return { state: namingFriend.create({ ...target, draft: target.ownName }) };
            },
          })
          /** The person starts renaming a saved friend, with the saved name as the draft. */
          .on(rename, {
            to: [namingFriend, showingMember],
            handler: (_e, opts) => {
              const target = opts.state.payload;
              const savedName = opts.context.get().friends[target.identity];
              if (savedName === undefined) return { state: showingMember.create(target) };
              return {
                state: namingFriend.create({ ...target, draft: savedName, renaming: true }),
              };
            },
          })
          /** Closing the sheet from the member view hides it. */
          .on(close, {
            to: [friendSheetClosed],
            handler: (_e, opts) => {
              opts.context.set({ ...opts.context.get(), error: null });
              return { state: friendSheetClosed };
            },
          });
        m.state(namingFriend)
          /** Closing the sheet while naming throws the draft away. */
          .on(close, {
            to: [friendSheetClosed],
            handler: (_e, opts) => {
              opts.context.set({ ...opts.context.get(), error: null });
              return { state: friendSheetClosed };
            },
          })
          /** Typing changes the draft, cut to the longest name allowed, and clears any save error. */
          .on(type, {
            to: [namingFriend],
            handler: (e, opts) => {
              opts.context.set({ ...opts.context.get(), error: null });
              return {
                state: namingFriend.create({
                  ...opts.state.payload,
                  draft: e.payload.text.slice(0, FRIEND_NAME_LIMIT),
                }),
              };
            },
          })
          /** Save starts only when the draft has something other than spaces in it; an unchanged name for a rename just closes the sheet. */
          .on(save, {
            to: [savingFriend, namingFriend, friendSheetClosed],
            handler: (_e, opts) => {
              const { identity, ownName, words, draft, renaming } = opts.state.payload;
              const name = draft.trim();
              if (name === "") return { state: namingFriend.create(opts.state.payload) };
              if (renaming && opts.context.get().friends[identity] === name) {
                opts.context.set({ ...opts.context.get(), error: null });
                return { state: friendSheetClosed };
              }
              return { state: savingFriend.create({ identity, ownName, words, name, renaming }) };
            },
          });
        m.state(savingFriend)
          /** The name is saved on this device; if that fails, the person sees why and can try again. */
          .effect({
            name: "savingFriend",
            sends: [saved, saveFailed, friendGone],
            fn: ({ signal, emit, state: current }) => {
              const { identity, name, renaming } = current.payload;
              let gone = false;
              return runInvoke(
                signal,
                async () => {
                  if (!renaming) return port.add(identity, name);
                  const outcome = await port.rename(identity, name);
                  gone = (outcome[0] as { code?: string } | null)?.code === FriendError.NOT_FOUND;
                  return outcome;
                },
                (result) =>
                  emit(
                    saved.create({
                      friend: (result as { friend: Friend } | null)?.friend ?? { identity, name },
                    }),
                  ),
                (message) => emit(gone ? friendGone.create() : saveFailed.create({ message })),
              );
            },
          })
          /** The friend is kept and the sheet closes; a new friend is announced by name, a rename says nothing. */
          .on(saved, {
            to: [friendSheetClosed],
            handler: (e, opts) => {
              const ctx = opts.context.get();
              opts.context.set({
                ...ctx,
                friends: { ...ctx.friends, [e.payload.friend.identity]: e.payload.friend.name },
                error: null,
              });
              return {
                state: friendSheetClosed,
                emit: opts.state.payload.renaming
                  ? []
                  : [friendSaved.create({ name: e.payload.friend.name })],
              };
            },
          })
          /** Saving failed: the person is back at the name with their draft and a short message; a rename stays a rename. */
          .on(saveFailed, {
            to: [namingFriend],
            handler: (_e, opts) => {
              const { identity, ownName, words, name, renaming } = opts.state.payload;
              opts.context.set({ ...opts.context.get(), error: SAVE_FAILED_COPY });
              return {
                state: namingFriend.create({ identity, ownName, words, draft: name, renaming }),
              };
            },
          })
          /** The friend was taken off the list meanwhile: the sheet closes quietly and the name is dropped here too. */
          .on(friendGone, {
            to: [friendSheetClosed],
            handler: (_e, opts) => {
              const rest = { ...opts.context.get().friends };
              delete rest[opts.state.payload.identity];
              opts.context.set({ ...opts.context.get(), friends: rest, error: null });
              return { state: friendSheetClosed };
            },
          });
        m.state(removingFriend)
          /** The friend is taken off this phone's list. */
          .effect({
            name: "removingFriend",
            sends: [removed, removeFailed],
            fn: ({ signal, emit, state: current }) =>
              runInvoke(
                signal,
                () => port.remove(current.payload.identity),
                () => emit(removed.create()),
                (message) => emit(removeFailed.create({ message })),
              ),
          })
          /** The friend is gone from the list and the app is told the name. */
          .on(removed, {
            to: [friendSheetClosed, removingFromAlbums],
            handler: (_e, opts) => {
              const { identity, name, albums } = opts.state.payload;
              const rest = { ...opts.context.get().friends };
              delete rest[identity];
              opts.context.set({ ...opts.context.get(), friends: rest, error: null });
              if (albums.length > 0) return { state: removingFromAlbums.create({ name, albums }) };
              return { state: friendSheetClosed, emit: [friendRemoved.create({ name })] };
            },
          })
          /** Removing failed: the friend stays and the app is told the name. */
          .on(removeFailed, {
            to: [friendSheetClosed],
            handler: (_e, opts) => ({
              state: friendSheetClosed,
              emit: [friendNotRemoved.create({ name: opts.state.payload.name })],
            }),
          });
        m.state(removingFromAlbums)
          /** Each album in turn: every key the friend has there goes; one that fails does not stop the rest. */
          .effect({
            name: "removingFromAlbums",
            sends: [albumsDone],
            fn: async ({ signal, emit, state: current }) => {
              const removedFrom: FriendAlbum[] = [];
              const failedIn: string[] = [];
              for (const album of current.payload.albums) {
                let allGone = true;
                // One at a time: the backend changes one album at a time.
                for (const key of album.keys) {
                  await runInvoke(
                    signal,
                    () => removeMember(album.id, key),
                    () => {},
                    () => (allGone = false),
                  );
                }
                if (allGone) removedFrom.push(album);
                else failedIn.push(album.name);
              }
              if (signal.aborted) return;
              emit(albumsDone.create({ removed: removedFrom, failed: failedIn }));
            },
          })
          /** The albums are done: the app is told which ones. */
          .on(albumsDone, {
            to: [friendSheetClosed],
            handler: (e, opts) => ({
              state: friendSheetClosed,
              emit: [
                friendRemoved.create({
                  name: opts.state.payload.name,
                  albums: e.payload.removed.map((album) => album.name),
                  takenOutOf: e.payload.removed,
                  failed: e.payload.failed,
                }),
              ],
            }),
          });
      },
    });
  },
});

export type FriendSheet = {
  state:
    | "loadingFriends"
    | "friendSheetClosed"
    | "showingMember"
    | "namingFriend"
    | "savingFriend"
    | "removingFriend"
    | "removingFromAlbums";
  target: FriendTarget | null;
  draft: string;
  error: string | null;
  canSave: boolean;
};

/** What the friend sheet draws, as a pure function of the actor snapshot. */
export function friendSheetOf(snapshot: Snapshot<FriendsContext>): FriendSheet {
  const name = snapshot.path[0] as FriendSheet["state"];
  const payload = snapshot.payload as
    | (Partial<FriendTarget> & { draft?: string; name?: string })
    | undefined;
  const target =
    payload?.identity !== undefined && payload.ownName !== undefined
      ? {
          identity: payload.identity,
          ownName: payload.ownName,
          joinedAs: payload.joinedAs,
          words: payload.words,
        }
      : null;
  const draft = payload?.draft ?? payload?.name ?? "";
  return {
    state: name,
    target,
    draft,
    error: snapshot.context.error,
    canSave: name === "namingFriend" && draft.trim() !== "",
  };
}

/** While a removed friend is being taken out of albums: their name and the albums' names. */
export function albumsChanging(
  snapshot: Snapshot<FriendsContext>,
): { name: string; albums: string[] } | undefined {
  if (snapshot.path[0] !== "removingFromAlbums") return undefined;
  const payload = snapshot.payload as { name: string; albums: FriendAlbum[] };
  return { name: payload.name, albums: payload.albums.map((album) => album.name) };
}

/** The saved friends as rows, sorted by name. */
export function savedFriends(
  friends: Record<string, string>,
): { identity: string; name: string }[] {
  return Object.entries(friends)
    .map(([identity, name]) => ({ identity, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export const friendsActor = friendsMachine.create();

export const friends = {
  open: (target: FriendTarget) => friendsActor.send(open.create({ target })),
  add: () => friendsActor.send(add.create()),
  rename: () => friendsActor.send(rename.create()),
  type: (text: string) => friendsActor.send(type.create({ text })),
  save: () => friendsActor.send(save.create()),
  close: () => friendsActor.send(close.create()),
  listRead: (people: readonly Friend[]) => friendsActor.send(listRead.create({ friends: people })),
  /** Without an answer Settings says of nobody that they are out of reach. */
  readMet: async () => {
    const [, result] = await gateway.friends.met();
    if (result) friendsActor.send(metRead.create(result));
  },
  ownIdRead: (id: string) => friendsActor.send(ownIdRead.create({ id })),
  remove: (identity: string, albums?: FriendAlbum[]) =>
    friendsActor.send(remove.create({ identity, albums })),
};
