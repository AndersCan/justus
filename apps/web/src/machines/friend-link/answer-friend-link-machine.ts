import { type AcceptedFriendLink, FriendError, type FriendLink } from "@justus/core";
import { Actor, event, machine, state } from "@mantaq/core";
import { gateway } from "../../gateway";
import { runInvoke } from "../actor-utils";

/**
 * The phone of the person who got a friend link: they accept or decline. An accept waits on this
 * phone until the other phone is on; the backend brings it there (docs/adr/0010-friend-link.md).
 * A decline is not told to anybody.
 */

export type AnswerFriendLinkPort = Pick<typeof gateway.friends, "acceptLink">;

/** Why an accept could not be kept. */
export type RefusedWhy = "ownLink" | "tooManyWaiting" | "failed";

/** The links this person accepted, oldest first: those that wait, and those that were answered and not shown yet. */
type AnswerFriendLinkContext = { accepted: readonly AcceptedFriendLink[] };

const nothingAccepted: AnswerFriendLinkContext = { accepted: [] };

/** No friend link is open. Accepts can wait meanwhile; the friends list shows them. */
const noFriendLinkOpen = state("noFriendLinkOpen")();
/** The sheet says who wants to be friends, with Accept and Decline. */
const showingFriendRequest = state("showingFriendRequest")<{ link: FriendLink }>();
/** The accept is being saved on this phone. */
const savingAccept = state("savingAccept")<{ link: FriendLink }>();
/** The accept could not be saved, or the link is this phone's own. */
const acceptNotSaved = state("acceptNotSaved")<{ link: FriendLink; why: RefusedWhy }>();
/** Accepted, but the other phone has not answered yet. It is told the next time both have Justus open. */
const waitingToTellFriend = state("waitingToTellFriend")<{ link: FriendLink }>();
/** Both phones have each other as a friend. */
const becameFriends = state("becameFriends")<{ link: FriendLink }>();
/** The link was renewed before the accept arrived. A new link is needed. */
const friendLinkTurnedOff = state("friendLinkTurnedOff")<{ link: FriendLink }>();

/** The person opens a friend link or scans the QR code. */
export const followFriendLink = event("followFriendLink")<{ link: FriendLink }>();
/** The person taps Accept, or Try again. */
export const acceptFriend = event("acceptFriend")();
/** The person taps Decline or closes the sheet. */
export const closeFriendRequest = event("closeFriendRequest")();
/** The person takes an accept back that waits, in the sheet or in the friends list. */
export const takeBackAccept = event("takeBackAccept")<{ secret: string }>();
/** The backend says how the accepted links stand. */
export const acceptsRead = event("acceptsRead")<{ accepted: readonly AcceptedFriendLink[] }>();

/** The accept is saved and on its way. */
const acceptSaved = event("acceptSaved")<{ accepted: readonly AcceptedFriendLink[] }>();
/** The accept was not taken. */
const acceptRefused = event("acceptRefused")<{ why: RefusedWhy }>();

/** Tells the app to stop bringing this accept, or that its answer was shown. */
export const forgetAccept = event("forgetAccept")<{ secret: string }>();

interface ForgetOptions {
  secret: string;
}

function linkOf(accepted: AcceptedFriendLink): FriendLink {
  const { secret, owner, name } = accepted;
  return { secret, owner, name };
}

function without(accepted: readonly AcceptedFriendLink[], options: ForgetOptions) {
  return accepted.filter(({ secret }) => secret !== options.secret);
}

/** What the sheet says about a link that was answered. */
function answerTo(accepted: AcceptedFriendLink) {
  const link = linkOf(accepted);
  const isFriend = accepted.state === "friends";
  return isFriend ? becameFriends.create({ link }) : friendLinkTurnedOff.create({ link });
}

/** The first answer that was not shown yet, or no sheet. */
function nextAnswer(accepted: readonly AcceptedFriendLink[]) {
  const answered = accepted.find(({ state: how }) => how !== "waiting");
  return answered === undefined ? noFriendLinkOpen : answerTo(answered);
}

function whyRefused(code: string | undefined): RefusedWhy {
  if (code === FriendError.OWN_LINK) return "ownLink";
  return code === FriendError.TOO_MANY_WAITING ? "tooManyWaiting" : "failed";
}

export const answerFriendLinkMachine = machine("answerFriendLink", {
  create: (options: { port?: AnswerFriendLinkPort }) => {
    const { port = gateway.friends } = options;
    return Actor({
      inputs: [followFriendLink, acceptFriend, closeFriendRequest, takeBackAccept, acceptsRead],
      internal: [acceptSaved, acceptRefused],
      outputs: [forgetAccept],
      states: [
        noFriendLinkOpen,
        showingFriendRequest,
        savingAccept,
        acceptNotSaved,
        waitingToTellFriend,
        becameFriends,
        friendLinkTurnedOff,
      ],
      initial: noFriendLinkOpen,
      context: nothingAccepted,
      setup: (m) => {
        const answers = [becameFriends, friendLinkTurnedOff];

        for (const from of [
          noFriendLinkOpen,
          showingFriendRequest,
          acceptNotSaved,
          waitingToTellFriend,
          ...answers,
        ]) {
          m.state(from)
            /** A friend link opens: the sheet says who it is from, or that the accept still waits. */
            .on(followFriendLink, {
              to: [showingFriendRequest, waitingToTellFriend],
              handler: (e, { context }) => {
                const { link } = e.payload;
                const isWaiting = context.get().accepted.some((each) => {
                  return each.secret === link.secret && each.state === "waiting";
                });
                const opened = isWaiting ? waitingToTellFriend : showingFriendRequest;
                return { state: opened.create({ link }) };
              },
            });
        }

        for (const from of [showingFriendRequest, savingAccept, acceptNotSaved, ...answers]) {
          m.state(from)
            /** What is on screen stays; an answer to another link shows once it is closed. */
            .on(acceptsRead, {
              handler: (e, { context }) => {
                context.set(e.payload);
                return {};
              },
            });
        }

        for (const from of [showingFriendRequest, acceptNotSaved]) {
          m.state(from)
            /** Accept: it is saved here and goes to the other phone, now or when that one is on. */
            .on(acceptFriend, {
              to: [savingAccept],
              handler: (_e, { state: current }) => ({
                state: savingAccept.create({ link: current.payload.link }),
              }),
            })
            /** Decline: the sheet closes and the other person is not told. */
            .on(closeFriendRequest, {
              to: [noFriendLinkOpen, ...answers],
              handler: (_e, { context }) => ({ state: nextAnswer(context.get().accepted) }),
            });
        }

        for (const from of [noFriendLinkOpen, showingFriendRequest, acceptNotSaved, ...answers]) {
          m.state(from)
            /** Taken back in the friends list. When the other phone had it already, the two are friends there until it is removed. */
            .on(takeBackAccept, {
              handler: (e, { context }) => {
                context.set({ accepted: without(context.get().accepted, e.payload) });
                return { emit: [forgetAccept.create(e.payload)] };
              },
            });
        }

        for (const from of answers) {
          m.state(from)
            /** The answer was seen. The next one shows, if there is one. */
            .on(closeFriendRequest, {
              to: [noFriendLinkOpen, ...answers],
              handler: (_e, { state: current, context }) => {
                const { secret } = current.payload.link;
                const accepted = without(context.get().accepted, { secret });
                context.set({ accepted });
                return { state: nextAnswer(accepted), emit: [forgetAccept.create({ secret })] };
              },
            });
        }

        m.state(noFriendLinkOpen)
          /** The other phone answered while no sheet was open: the answer shows. */
          .on(acceptsRead, {
            to: [noFriendLinkOpen, ...answers],
            handler: (e, { context }) => {
              context.set(e.payload);
              return { state: nextAnswer(e.payload.accepted) };
            },
          });

        m.state(savingAccept)
          /** The backend keeps the accept, and brings it to the other phone. */
          .effect({
            name: "savingAccept",
            sends: [acceptSaved, acceptRefused],
            fn: ({ signal, emit, state: current }) => {
              let code: string | undefined;
              return runInvoke(
                signal,
                async () => {
                  const outcome = await port.acceptLink(current.payload.link);
                  code = (outcome[0] as { code?: string } | null)?.code;
                  return outcome;
                },
                (result) =>
                  emit(acceptSaved.create(result as { accepted: readonly AcceptedFriendLink[] })),
                () => emit(acceptRefused.create({ why: whyRefused(code) })),
              );
            },
          })
          /** Saved. The other phone may have answered by now. */
          .on(acceptSaved, {
            to: [waitingToTellFriend],
            handler: (e, { state: current, context }) => {
              context.set(e.payload);
              return { state: waitingToTellFriend.create(current.payload) };
            },
          })
          /** The sheet says why not. */
          .on(acceptRefused, {
            to: [acceptNotSaved],
            handler: (e, { state: current }) => ({
              state: acceptNotSaved.create({ ...current.payload, ...e.payload }),
            }),
          });

        m.state(waitingToTellFriend)
          /** The other phone answered, or the accept is gone from this phone. */
          .on(acceptsRead, {
            to: [waitingToTellFriend, noFriendLinkOpen, ...answers],
            handler: (e, { state: current, context }) => {
              const { accepted } = e.payload;
              context.set({ accepted });
              const mine = accepted.find(({ secret }) => secret === current.payload.link.secret);
              if (mine === undefined) return { state: nextAnswer(accepted) };
              const isWaiting = mine.state === "waiting";
              return {
                state: isWaiting ? waitingToTellFriend.create(current.payload) : answerTo(mine),
              };
            },
          })
          /** The accept is taken back before the other phone heard it. */
          .on(takeBackAccept, {
            to: [noFriendLinkOpen, waitingToTellFriend, ...answers],
            handler: (e, { state: current, context }) => {
              const accepted = without(context.get().accepted, e.payload);
              context.set({ accepted });
              const isShown = e.payload.secret === current.payload.link.secret;
              return {
                state: isShown ? nextAnswer(accepted) : waitingToTellFriend.create(current.payload),
                emit: [forgetAccept.create(e.payload)],
              };
            },
          })
          /** The sheet closes and the accept goes on waiting. */
          .on(closeFriendRequest, {
            to: [noFriendLinkOpen, ...answers],
            handler: (_e, { context }) => ({ state: nextAnswer(context.get().accepted) }),
          });
      },
    });
  },
});
