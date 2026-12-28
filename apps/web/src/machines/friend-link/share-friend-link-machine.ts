import { Actor, event, machine, state } from "@mantaq/core";

/**
 * Design only, no app code runs it yet. The phone of the person who adds a
 * friend: it shows a friend link, also as a QR code, and says who accepted it.
 * No album is needed first. The link holds a secret that can be renewed, never
 * the person's ID, so an old link cannot be used to follow them.
 */

/** The one link that works now, "" until the person made one; who became a friend through a link; and who was removed again. */
type ShareFriendLinkContext = { workingLink: string; friends: string[]; removed: string[] };

const noLinkYet: ShareFriendLinkContext = { workingLink: "", friends: [], removed: [] };

/** The friends list, with "Add a friend". The link may still be out there and work. */
const showingFriends = state("showingFriends")();
/** The friend link shows, as a QR code and as text to send. It works until a new one takes its place. */
const showingFriendLink = state("showingFriendLink")<{ link: string }>();
/** Somebody accepted the link and is a friend now. The sheet shows their name and their ID to check, and a way to remove them again. Later that is done from the friends list. They see no album yet. */
const friendAdded = state("friendAdded")<{ identity: string; name: string }>();

/** The person taps "Add a friend". */
export const openFriendLink = event("openFriendLink")<{
  /** @example "friend-link-maple" */
  link: string;
}>();
/** The person taps "New link": the one shown before stops working. */
export const renewFriendLink = event("renewFriendLink")<{
  /** @example "friend-link-cedar" */
  link: string;
}>();
/** The person closes the sheet. */
export const closeFriendSheet = event("closeFriendSheet")();
/** Somebody accepted the link, and their phone reached this one. */
export const linkAccepted = event("linkAccepted")<{
  /** @example "friend-link-maple" */
  link: string;
  /** @example "ben" */
  identity: string;
  /** @example "Ben" */
  name: string;
}>();
/** The person does not know who accepted, and removes them again. */
export const removeNewFriend = event("removeNewFriend")();

/** The person removed this friend from the friends list, as today. */
export const friendWasRemoved = event("friendWasRemoved")<{
  /** @example "ben" */
  identity: string;
}>();

/** Tells the app to turn the old link off. */
export const turnOffFriendLink = event("turnOffFriendLink")<{ link: string }>();
/** Tells the phone that accepted that both are friends now. That phone asks again until it hears this. */
export const confirmFriend = event("confirmFriend")<{ identity: string }>();
/** Tells the phone that accepted that this link no longer works for it. */
export const sayLinkTurnedOff = event("sayLinkTurnedOff")<{ link: string }>();
/** Tells the app to remove this friend. */
export const dropFriend = event("dropFriend")<{ identity: string }>();

type Memory = { get(): ShareFriendLinkContext; set(next: ShareFriendLinkContext): void };

interface RemoveOptions {
  identity: string;
}

/** Remembers that this person is no friend any more, and cannot use the link that works now. */
function forgetFriend(memory: Memory, options: RemoveOptions) {
  const { identity } = options;
  const { workingLink, friends, removed } = memory.get();
  memory.set({
    workingLink,
    friends: friends.filter((friend) => friend !== identity),
    removed: [...removed, identity],
  });
}

export const shareFriendLinkMachine = machine("shareFriendLink", {
  create: () =>
    Actor({
      inputs: [
        openFriendLink,
        renewFriendLink,
        closeFriendSheet,
        linkAccepted,
        removeNewFriend,
        friendWasRemoved,
      ],
      outputs: [turnOffFriendLink, confirmFriend, sayLinkTurnedOff, dropFriend],
      states: [showingFriends, showingFriendLink, friendAdded],
      initial: showingFriends,
      context: noLinkYet,
      setup: (m) => {
        for (const from of [showingFriends, showingFriendLink, friendAdded]) {
          m.state(from)
            /** Somebody accepted, also while the sheet was closed or after somebody else did. An accept through an old link, or by somebody who was removed, makes no friend, and their phone is told. A friend whose phone asks again only gets the answer once more. */
            .on(linkAccepted, {
              to: [friendAdded, from],
              handler: (e, { context }) => {
                const { link, identity, name } = e.payload;
                const known = context.get();
                if (known.friends.includes(identity)) {
                  return { emit: [confirmFriend.create({ identity })] };
                }
                if (link !== known.workingLink || known.removed.includes(identity)) {
                  return { emit: [sayLinkTurnedOff.create({ link })] };
                }
                context.set({ ...known, friends: [...known.friends, identity] });
                return {
                  state: friendAdded.create({ identity, name }),
                  emit: [confirmFriend.create({ identity })],
                };
              },
            })
            /** A friend who was removed from the list cannot come back through this link either. */
            .on(friendWasRemoved, {
              to: [from],
              handler: (e, { context }) => {
                forgetFriend(context, { identity: e.payload.identity });
                return {};
              },
            });
        }

        m.state(showingFriends)
          /** The link shows, the same one as last time while it works. A removed friend can use a new one, as after "New link". */
          .on(openFriendLink, {
            to: [showingFriendLink],
            handler: (e, { context }) => {
              const { link } = e.payload;
              const { workingLink, friends, removed } = context.get();
              const isNewLink = link !== workingLink;
              context.set({ workingLink: link, friends, removed: isNewLink ? [] : removed });
              return { state: showingFriendLink.create({ link }) };
            },
          });

        m.state(showingFriendLink)
          /** A new link takes the place of the old one, which is turned off. Friends stay friends. */
          .on(renewFriendLink, {
            to: [showingFriendLink],
            handler: (e, { state: current, context }) => {
              const { link } = e.payload;
              context.set({ ...context.get(), workingLink: link, removed: [] });
              return {
                state: showingFriendLink.create({ link }),
                emit: [turnOffFriendLink.create({ link: current.payload.link })],
              };
            },
          })
          /** Back to the friends list. The link goes on working. */
          .on(closeFriendSheet, {
            to: [showingFriends],
            handler: () => ({ state: showingFriends }),
          });

        m.state(friendAdded)
          /** Not who it was meant for: they are removed again, and cannot come back through this link. */
          .on(removeNewFriend, {
            to: [showingFriends],
            handler: (_e, { state: current, context }) => {
              const { identity } = current.payload;
              forgetFriend(context, { identity });
              return { state: showingFriends, emit: [dropFriend.create({ identity })] };
            },
          })
          /** Back to the friends list, with the new friend on it. */
          .on(closeFriendSheet, {
            to: [showingFriends],
            handler: () => ({ state: showingFriends }),
          });
      },
    }),
});
