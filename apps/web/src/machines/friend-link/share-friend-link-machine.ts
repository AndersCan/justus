import { Actor, event, machine, state } from "@mantaq/core";

/**
 * Design only, no app code runs it yet. The phone of the person who adds a
 * friend: it shows a friend link, also as a QR code, and says who accepted it.
 * No album is needed first. The link holds a secret that can be renewed, never
 * the person's ID, so an old link cannot be used to follow them.
 */

/** The one link that works now, "" until the person made one; who became a friend through a link; and who was taken off again. */
type ShareFriendLinkContext = { workingLink: string; friends: string[]; takenOff: string[] };

const noLinkYet: ShareFriendLinkContext = { workingLink: "", friends: [], takenOff: [] };

/** The friends list, with "Add a friend". The link may still be out there and work. */
const showingFriends = state("showingFriends")();
/** The friend link shows, as a QR code and as text to send. It works until it is renewed. */
const showingFriendLink = state("showingFriendLink")<{ link: string }>();
/** Somebody accepted the link and is a friend now. The sheet shows their name and their ID to check, and a way to take them off again. Later that is done from the friends list. They see no album yet. */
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
/** The person does not know who accepted, and takes them off the list again. */
export const takeOffNewFriend = event("takeOffNewFriend")();

/** Tells the app to turn the old link off. */
export const turnOffFriendLink = event("turnOffFriendLink")<{ link: string }>();
/** Tells the phone that accepted that both are friends now. It asks until it hears this. */
export const confirmFriend = event("confirmFriend")<{ identity: string }>();
/** Tells the phone that accepted that this link no longer works for it. */
export const sayLinkTurnedOff = event("sayLinkTurnedOff")<{ link: string }>();
/** Tells the app to take this friend off the list. */
export const dropFriend = event("dropFriend")<{ identity: string }>();

export const shareFriendLinkMachine = machine("shareFriendLink", {
  create: () =>
    Actor({
      inputs: [openFriendLink, renewFriendLink, closeFriendSheet, linkAccepted, takeOffNewFriend],
      outputs: [turnOffFriendLink, confirmFriend, sayLinkTurnedOff, dropFriend],
      states: [showingFriends, showingFriendLink, friendAdded],
      initial: showingFriends,
      context: noLinkYet,
      setup: (m) => {
        for (const from of [showingFriends, showingFriendLink, friendAdded]) {
          m.state(from)
            /** Somebody accepted, also while the sheet was closed or after somebody else did. An accept through an old link, or by somebody who was taken off, makes no friend, and their phone is told. A friend whose phone asks again only gets the answer once more. */
            .on(linkAccepted, {
              to: [friendAdded, from],
              handler: (e, { context }) => {
                const { link, identity, name } = e.payload;
                const known = context.get();
                if (known.friends.includes(identity)) {
                  return { emit: [confirmFriend.create({ identity })] };
                }
                if (link !== known.workingLink || known.takenOff.includes(identity)) {
                  return { emit: [sayLinkTurnedOff.create({ link })] };
                }
                context.set({ ...known, friends: [...known.friends, identity] });
                return {
                  state: friendAdded.create({ identity, name }),
                  emit: [confirmFriend.create({ identity })],
                };
              },
            });
        }

        m.state(showingFriends)
          /** The link shows. */
          .on(openFriendLink, {
            to: [showingFriendLink],
            handler: (e, { context }) => {
              const { link } = e.payload;
              context.set({ ...context.get(), workingLink: link });
              return { state: showingFriendLink.create({ link }) };
            },
          });

        m.state(showingFriendLink)
          /** A new link takes the place of the old one, which is turned off. Friends stay friends. */
          .on(renewFriendLink, {
            to: [showingFriendLink],
            handler: (e, { state: current, context }) => {
              const { link } = e.payload;
              context.set({ ...context.get(), workingLink: link, takenOff: [] });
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
          /** Not who it was meant for: they are off the list again, and cannot come back through this link. */
          .on(takeOffNewFriend, {
            to: [showingFriends],
            handler: (_e, { state: current, context }) => {
              const { identity } = current.payload;
              const { friends, takenOff, ...link } = context.get();
              context.set({
                ...link,
                friends: friends.filter((friend) => friend !== identity),
                takenOff: [...takenOff, identity],
              });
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
