import type { Friend, FriendLink, FriendsFull, FriendWords } from "@justus/core";
import { Actor, event, machine, state } from "@mantaq/core";
import { gateway } from "../../gateway";
import { runInvoke } from "../actor-utils";

/**
 * The phone of the person who adds a friend: it shows their friend link, also as a QR code, and says
 * who accepted it. No album is needed first. The backend decides who may come by the link
 * (docs/adr/0010-friend-link.md); this shows what it says.
 */

export type ShareFriendLinkPort = Pick<typeof gateway.friends, "link" | "renewLink" | "words">;

/** `newcomers`: who came by the link and was not shown yet, the one on screen first. `words`: the ID of that one, undefined until read. `full`: why nobody else gets in. */
type ShareFriendLinkContext = {
  newcomers: readonly Friend[];
  words: string | undefined;
  full?: FriendsFull;
};

type LinkAnswer = { link: FriendLink; full?: FriendsFull };

const nobodyCame: ShareFriendLinkContext = { newcomers: [], words: undefined };

/** The friends list, with "Add a friend". The link may still be out there and work. */
const showingFriends = state("showingFriends")();
/** The sheet is open and the link is being read. The first time, it is made. */
const readingFriendLink = state("readingFriendLink")();
/** The friend link shows, as a QR code and as text to send. It works until a new one takes its place, or until it is full: then the sheet says so instead. */
const showingFriendLink = state("showingFriendLink")<LinkAnswer>();
/** A new link is being made. The one before stops working. */
const renewingFriendLink = state("renewingFriendLink")();
/** The link could not be read or made. */
const friendLinkFailed = state("friendLinkFailed")();
/** Somebody accepted the link and is a friend now. The sheet shows their name and their ID to check, and a way to remove them again. Later that is done from the friends list. They see no album yet. */
const friendAdded = state("friendAdded")<Friend>();

/** The person taps "Add a friend", or Try again. */
export const openFriendLink = event("openFriendLink")();
/** The person taps "Make a new link": the one shown before stops working. */
export const renewFriendLink = event("renewFriendLink")();
/** The person closes the sheet. */
export const closeFriendSheet = event("closeFriendSheet")();
/** The backend says who came by the link and was not shown yet. */
export const newcomersRead = event("newcomersRead")<{
  friends: readonly Friend[];
  full?: FriendsFull;
}>();
/** The person does not know who accepted, and removes them again. */
export const removeNewFriend = event("removeNewFriend")<{ identity: string }>();

/** The backend gave the link that works now. */
const linkRead = event("linkRead")<LinkAnswer>();
/** The backend gave no link. */
const linkNotRead = event("linkNotRead")();
/** The ID of the new friend was worked out. */
const wordsRead = event("wordsRead")<{ identity: string; words: string }>();

/** Tells the app that the person saw who came. */
export const newcomerSeen = event("newcomerSeen")<{ identity: string }>();
/** Tells the app to remove this friend. */
export const dropFriend = event("dropFriend")<Friend>();

export const shareFriendLinkMachine = machine("shareFriendLink", {
  create: (options: { port?: ShareFriendLinkPort }) => {
    const { port = gateway.friends } = options;
    return Actor({
      inputs: [openFriendLink, renewFriendLink, closeFriendSheet, newcomersRead, removeNewFriend],
      internal: [linkRead, linkNotRead, wordsRead],
      outputs: [newcomerSeen, dropFriend],
      states: [
        showingFriends,
        readingFriendLink,
        showingFriendLink,
        renewingFriendLink,
        friendLinkFailed,
        friendAdded,
      ],
      initial: showingFriends,
      context: nobodyCame,
      setup: (m) => {
        const sheetOpen = [
          readingFriendLink,
          showingFriendLink,
          renewingFriendLink,
          friendLinkFailed,
        ];

        for (const from of [showingFriends, ...sheetOpen]) {
          m.state(from)
            /** Somebody accepted, also while the sheet or the app was closed. The first one shows; the others follow when it is closed. */
            .on(newcomersRead, {
              to: [friendAdded, from],
              handler: (e, { context }) => {
                const newcomers = e.payload.friends;
                const [first] = newcomers;
                if (first === undefined) return {};
                context.set({ newcomers, words: undefined, full: e.payload.full });
                return { state: friendAdded.create(first) };
              },
            });
        }

        for (const from of [showingFriends, friendLinkFailed]) {
          m.state(from)
            /** The sheet opens. The link is the same one as last time while it works. */
            .on(openFriendLink, {
              to: [readingFriendLink],
              handler: () => ({ state: readingFriendLink }),
            });
        }

        for (const from of sheetOpen) {
          m.state(from)
            /** Back to the friends list. The link goes on working. */
            .on(closeFriendSheet, {
              to: [showingFriends],
              handler: () => ({ state: showingFriends }),
            });
        }

        for (const from of [readingFriendLink, renewingFriendLink]) {
          m.state(from)
            /** The link that works now shows. */
            .on(linkRead, {
              to: [showingFriendLink],
              handler: (e) => ({ state: showingFriendLink.create(e.payload) }),
            })
            /** The sheet says so and offers Try again. */
            .on(linkNotRead, {
              to: [friendLinkFailed],
              handler: () => ({ state: friendLinkFailed }),
            });
        }

        m.state(readingFriendLink)
          /** The link is read from the backend, which makes one at the first call. */
          .effect({
            name: "readingFriendLink",
            sends: [linkRead, linkNotRead],
            fn: ({ signal, emit }) =>
              runInvoke(
                signal,
                () => port.link(),
                (result) => emit(linkRead.create(result as LinkAnswer)),
                () => emit(linkNotRead.create()),
              ),
          });

        for (const from of [showingFriendLink, friendAdded]) {
          m.state(from)
            /** A new link takes the place of this one. Friends stay friends. Somebody can come while the app asks "Make a new link?": they show again after. */
            .on(renewFriendLink, {
              to: [renewingFriendLink],
              handler: () => ({ state: renewingFriendLink }),
            });
        }

        m.state(renewingFriendLink)
          /** The backend turns the link off and makes another. */
          .effect({
            name: "renewingFriendLink",
            sends: [linkRead, linkNotRead],
            fn: ({ signal, emit }) =>
              runInvoke(
                signal,
                () => port.renewLink(),
                (result) => emit(linkRead.create(result as LinkAnswer)),
                () => emit(linkNotRead.create()),
              ),
          });

        m.state(friendAdded)
          /** Their ID is read once. Without it the sheet shows only the name. */
          .effect({
            name: "readingWords",
            sends: [wordsRead],
            fn: ({ signal, emit, state: current }) => {
              const { identity } = current.payload;
              return runInvoke(
                signal,
                () => port.words(identity),
                (result) => {
                  const words = (result as { words?: FriendWords } | null)?.words?.theirs;
                  if (words !== undefined) emit(wordsRead.create({ identity, words }));
                },
                (message) => console.error("friends: could not read words", message),
              );
            },
          })
          /** The ID shows, when this is still the friend on screen. */
          .on(wordsRead, {
            handler: (e, { state: current, context }) => {
              const { identity, words } = e.payload;
              if (identity === current.payload.identity) context.set({ ...context.get(), words });
              return {};
            },
          })
          /** More people came, or the one on screen is no friend any more. */
          .on(newcomersRead, {
            to: [friendAdded, showingFriends],
            handler: (e, { state: current, context }) => {
              const shown = current.payload.identity;
              const { friends, full } = e.payload;
              if (friends.some(({ identity }) => identity === shown)) {
                const others = friends.filter(({ identity }) => identity !== shown);
                context.set({ ...context.get(), newcomers: [current.payload, ...others], full });
                return {};
              }
              context.set({ newcomers: friends, words: undefined, full });
              const [first] = friends;
              return { state: first === undefined ? showingFriends : friendAdded.create(first) };
            },
          })
          /** Not who it was meant for: they are removed again, and cannot come back through this link. */
          .on(removeNewFriend, {
            to: [friendAdded, showingFriends],
            handler: (e, { state: current, context }) => {
              // The question was about somebody who left the screen meanwhile.
              if (e.payload.identity !== current.payload.identity) return {};
              const [, ...others] = context.get().newcomers;
              context.set({ ...context.get(), newcomers: others, words: undefined });
              const [next] = others;
              return {
                state: next === undefined ? showingFriends : friendAdded.create(next),
                emit: [dropFriend.create(current.payload)],
              };
            },
          })
          /** The next one who came, or back to the friends list. */
          .on(closeFriendSheet, {
            to: [friendAdded, showingFriends],
            handler: (_e, { state: current, context }) => {
              const [, ...others] = context.get().newcomers;
              context.set({ ...context.get(), newcomers: others, words: undefined });
              const [next] = others;
              return {
                state: next === undefined ? showingFriends : friendAdded.create(next),
                emit: [newcomerSeen.create({ identity: current.payload.identity })],
              };
            },
          });
      },
    });
  },
});
