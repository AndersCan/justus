import { Actor, event, machine, state } from "@mantaq/core";

/**
 * Design only, no app code runs it yet. The phone of the person who adds a
 * friend: it shows a friend link, also as a QR code, and says who accepted it.
 * No album is needed first. The link holds a secret that can be renewed, never
 * the person's ID, so an old link cannot be used to follow them.
 */

/** The friends list, with "Add a friend". The link may still be out there and work. */
const showingFriends = state("showingFriends")();
/** The friend link shows, as a QR code and as text to send. It works until it is renewed. */
const showingFriendLink = state("showingFriendLink")<{ link: string }>();
/** Somebody accepted the link and is a friend now. The sheet shows their name and their ID to check, and a way to take them off again. They see no album yet. */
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
  /** @example "ben" */
  identity: string;
  /** @example "Ben" */
  name: string;
}>();
/** The person does not know who accepted, and takes them off the list again. */
export const takeOffNewFriend = event("takeOffNewFriend")();

/** Tells the app to turn the old link off. */
export const turnOffFriendLink = event("turnOffFriendLink")<{ link: string }>();
/** Tells the app to take this friend off the list. */
export const dropFriend = event("dropFriend")<{ identity: string }>();

export const shareFriendLinkMachine = machine("shareFriendLink", {
  create: () =>
    Actor({
      inputs: [openFriendLink, renewFriendLink, closeFriendSheet, linkAccepted, takeOffNewFriend],
      outputs: [turnOffFriendLink, dropFriend],
      states: [showingFriends, showingFriendLink, friendAdded],
      initial: showingFriends,
      setup: (m) => {
        m.state(showingFriends)
          /** The link shows. */
          .on(openFriendLink, {
            to: [showingFriendLink],
            handler: (e) => ({ state: showingFriendLink.create({ link: e.payload.link }) }),
          })
          /** A link sent earlier was accepted while the sheet was closed. */
          .on(linkAccepted, {
            to: [friendAdded],
            handler: (e) => ({ state: friendAdded.create(e.payload) }),
          });

        m.state(showingFriendLink)
          /** A new link takes the place of the old one, which is turned off. Friends stay friends. */
          .on(renewFriendLink, {
            to: [showingFriendLink],
            handler: (e, { state: current }) => ({
              state: showingFriendLink.create({ link: e.payload.link }),
              emit: [turnOffFriendLink.create({ link: current.payload.link })],
            }),
          })
          /** Somebody accepted. */
          .on(linkAccepted, {
            to: [friendAdded],
            handler: (e) => ({ state: friendAdded.create(e.payload) }),
          })
          /** Back to the friends list. The link goes on working. */
          .on(closeFriendSheet, {
            to: [showingFriends],
            handler: () => ({ state: showingFriends }),
          });

        m.state(friendAdded)
          /** One more person accepted the same link. */
          .on(linkAccepted, {
            to: [friendAdded],
            handler: (e) => ({ state: friendAdded.create(e.payload) }),
          })
          /** Not who it was meant for: they are off the list again. */
          .on(takeOffNewFriend, {
            to: [showingFriends],
            handler: (_e, { state: current }) => ({
              state: showingFriends,
              emit: [dropFriend.create({ identity: current.payload.identity })],
            }),
          })
          /** Back to the friends list, with the new friend on it. */
          .on(closeFriendSheet, {
            to: [showingFriends],
            handler: () => ({ state: showingFriends }),
          });
      },
    }),
});
