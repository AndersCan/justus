import { Actor, event, machine, state } from "@mantaq/core";

/**
 * Design only, no app code runs it yet. The phone of the person who got a
 * friend link: they accept or decline. An accept waits on this phone until the
 * other phone is on. A decline is not told to anybody. One of these runs for each
 * friend link, so an accept that waits does not block another link.
 */

/** No friend link is open. */
const noFriendLinkOpen = state("noFriendLinkOpen")();
/** The sheet says who wants to be friends, with Accept and Decline. */
const showingFriendRequest = state("showingFriendRequest")<{ link: string; name: string }>();
/** Accepted, but the other phone has not heard it yet. It is told the next time both have Justus open. */
const waitingToTellFriend = state("waitingToTellFriend")<{ link: string; name: string }>();
/** Both phones have each other as a friend. */
const becameFriends = state("becameFriends")<{ name: string }>();
/** The person declined. Nothing was sent. */
const declinedFriend = state("declinedFriend")<{ name: string }>();
/** The link was renewed before the accept arrived. A new link is needed. */
const friendLinkTurnedOff = state("friendLinkTurnedOff")<{ name: string }>();

/** The person opens a friend link or scans the QR code. */
export const followFriendLink = event("followFriendLink")<{
  /** @example "friend-link-maple" */
  link: string;
  /** @example "Anders" */
  name: string;
}>();
/** The person taps Accept. */
export const acceptFriend = event("acceptFriend")();
/** The person taps Decline. */
export const declineFriend = event("declineFriend")();
/** The person takes the accept back before the other phone heard it. */
export const takeBackAccept = event("takeBackAccept")();
/** The other phone has the accept. */
export const friendHeard = event("friendHeard")<{
  /** @example "Anders" */
  name: string;
}>();
/** The other phone says that this link no longer works. */
export const linkWasTurnedOff = event("linkWasTurnedOff")();

/** Tells the app to bring the accept, with who this is, to the other phone, now or when it is on. */
export const sendAccept = event("sendAccept")<{ link: string }>();
/** Tells the app to stop bringing the accept. */
export const stopAccept = event("stopAccept")<{ link: string }>();

export const answerFriendLinkMachine = machine("answerFriendLink", {
  create: () =>
    Actor({
      inputs: [
        followFriendLink,
        acceptFriend,
        declineFriend,
        takeBackAccept,
        friendHeard,
        linkWasTurnedOff,
      ],
      outputs: [sendAccept, stopAccept],
      states: [
        noFriendLinkOpen,
        showingFriendRequest,
        waitingToTellFriend,
        becameFriends,
        declinedFriend,
        friendLinkTurnedOff,
      ],
      initial: noFriendLinkOpen,
      setup: (m) => {
        for (const from of [noFriendLinkOpen, becameFriends, declinedFriend, friendLinkTurnedOff]) {
          m.state(from)
            /** A friend link opens: the sheet says who it is from. */
            .on(followFriendLink, {
              to: [showingFriendRequest],
              handler: (e) => ({ state: showingFriendRequest.create(e.payload) }),
            });
        }

        m.state(noFriendLinkOpen)
          /** The accept was taken back too late: the other phone had it already, so they are friends. */
          .on(friendHeard, {
            to: [becameFriends],
            handler: (e) => ({ state: becameFriends.create({ name: e.payload.name }) }),
          });

        m.state(showingFriendRequest)
          /** Accept: it goes to the other phone, or waits here until that one is on. */
          .on(acceptFriend, {
            to: [waitingToTellFriend],
            handler: (_e, { state: current }) => ({
              state: waitingToTellFriend.create(current.payload),
              emit: [sendAccept.create({ link: current.payload.link })],
            }),
          })
          /** Decline: the sheet closes and the other person is not told. */
          .on(declineFriend, {
            to: [declinedFriend],
            handler: (_e, { state: current }) => ({
              state: declinedFriend.create({ name: current.payload.name }),
            }),
          });

        m.state(waitingToTellFriend)
          /** The other phone has it: they are friends on both phones. */
          .on(friendHeard, {
            to: [becameFriends],
            handler: (e) => ({ state: becameFriends.create({ name: e.payload.name }) }),
          })
          /** The link was renewed in the meantime. */
          .on(linkWasTurnedOff, {
            to: [friendLinkTurnedOff],
            handler: (_e, { state: current }) => ({
              state: friendLinkTurnedOff.create({ name: current.payload.name }),
            }),
          })
          /** The accept is taken back before anybody heard it. */
          .on(takeBackAccept, {
            to: [noFriendLinkOpen],
            handler: (_e, { state: current }) => ({
              state: noFriendLinkOpen,
              emit: [stopAccept.create({ link: current.payload.link })],
            }),
          });
      },
    }),
});
