import {
  type AcceptedFriendLink,
  FriendError,
  type FriendLink,
  type FriendWords,
} from "@justus/core";
import { Actor, event, machine, state } from "@mantaq/core";
import { gateway } from "../../gateway";
import { runInvoke } from "../actor-utils";

/**
 * The phone of the person who got a friend link: they accept or decline. An accept waits on this
 * phone until the other phone is on; the backend brings it there (docs/adr/0010-friend-link.md).
 * A decline is not told to anybody.
 */

export type AnswerFriendLinkPort = Pick<typeof gateway.friends, "acceptLink" | "words"> & {
  /** Whether a friend made the link whom this phone finds already. */
  isFriendsLink?: (link: FriendLink) => Promise<boolean>;
};

/** Why an accept could not be kept. */
export type RefusedWhy = "ownLink" | "tooManyWaiting" | "listFull" | "failed";

/** The links this person accepted, oldest first: those that wait, and those that were answered and not shown yet. */
type AnswerFriendLinkContext = {
  accepted: readonly AcceptedFriendLink[];
  /** A link opened while the accept of another was being saved. It shows once that is done. */
  openedMeanwhile?: FriendLink;
  /** The ID of the new friend on screen, once it is read. */
  words?: string;
};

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
/** Both phones have each other as a friend. The sheet shows the friend's ID to check: the link only holds a fingerprint, so nothing proves an ID before. */
const becameFriends = state("becameFriends")<{ link: FriendLink; identity?: string }>();
/** Whoever made the link is a friend already: there is nothing to accept. */
const alreadyFriends = state("alreadyFriends")<{ link: FriendLink }>();
/** The link was renewed before the accept arrived. A new link is needed. */
const friendLinkTurnedOff = state("friendLinkTurnedOff")<{ link: FriendLink }>();

/** The person blocked who made the link. Nothing was sent. */
const linkFromBlocked = state("linkFromBlocked")<{ link: FriendLink }>();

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
/** The link is of a friend. */
const friendRecognised = event("friendRecognised")();
/** The ID of the new friend was read. */
const wordsRead = event("wordsRead")<{ secret: string; words: string }>();
/** The accept was not taken. */
const acceptRefused = event("acceptRefused")<{ why: RefusedWhy }>();

/** Tells the app to stop bringing this accept, or that its answer was shown. `waitedFor`: whom the person stopped waiting for. */
export const forgetAccept = event("forgetAccept")<{
  secret: string;
  waitedFor?: string | undefined;
}>();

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

/** The person stops waiting for a friend. */
function stopWaiting(accepted: readonly AcceptedFriendLink[], options: ForgetOptions) {
  const { secret } = options;
  const waitedFor = accepted.find((each) => each.secret === secret)?.name;
  return forgetAccept.create({ secret, waitedFor });
}

/** What the sheet says about a link that was answered. */
function answerTo(accepted: AcceptedFriendLink) {
  const link = linkOf(accepted);
  if (accepted.state === "blocked") return linkFromBlocked.create({ link });
  if (accepted.state !== "friends") return friendLinkTurnedOff.create({ link });
  const { identity } = accepted;
  return becameFriends.create(identity === undefined ? { link } : { link, identity });
}

/** The first answer that was not shown yet, or no sheet. */
function nextAnswer(accepted: readonly AcceptedFriendLink[]) {
  const answered = accepted.find(({ state: how }) => how !== "waiting");
  return answered === undefined ? noFriendLinkOpen : answerTo(answered);
}

/** Asks about a link, or says that the accept of it still waits. */
function requestOf(link: FriendLink, options: AnswerFriendLinkContext) {
  const isWaiting = options.accepted.some((each) => {
    return each.secret === link.secret && each.state === "waiting";
  });
  return isWaiting ? waitingToTellFriend.create({ link }) : showingFriendRequest.create({ link });
}

function whyRefused(code: string | undefined): RefusedWhy {
  if (code === FriendError.OWN_LINK) return "ownLink";
  if (code === FriendError.LIST_FULL) return "listFull";
  return code === FriendError.TOO_MANY_WAITING ? "tooManyWaiting" : "failed";
}

export const answerFriendLinkMachine = machine("answerFriendLink", {
  create: (options: { port?: AnswerFriendLinkPort }) => {
    const { port = gateway.friends }: { port?: AnswerFriendLinkPort } = options;
    return Actor({
      inputs: [followFriendLink, acceptFriend, closeFriendRequest, takeBackAccept, acceptsRead],
      internal: [acceptSaved, acceptRefused, wordsRead, friendRecognised],
      outputs: [forgetAccept],
      states: [
        noFriendLinkOpen,
        showingFriendRequest,
        savingAccept,
        acceptNotSaved,
        waitingToTellFriend,
        becameFriends,
        alreadyFriends,
        friendLinkTurnedOff,
        linkFromBlocked,
      ],
      initial: noFriendLinkOpen,
      context: nothingAccepted,
      setup: (m) => {
        const answers = [becameFriends, friendLinkTurnedOff, linkFromBlocked];

        for (const from of [
          noFriendLinkOpen,
          showingFriendRequest,
          acceptNotSaved,
          waitingToTellFriend,
          alreadyFriends,
          ...answers,
        ]) {
          m.state(from)
            /** A friend link opens: the sheet says who it is from, or that the accept still waits. */
            .on(followFriendLink, {
              to: [showingFriendRequest, waitingToTellFriend],
              handler: (e, { context }) => {
                const { accepted } = context.get();
                context.set({ accepted });
                return { state: requestOf(e.payload.link, { accepted }) };
              },
            });
        }

        m.state(alreadyFriends)
          /** The friend may have removed this person since: their phone hears of the accept, and nobody waits for it. */
          .effect({
            name: "tellingFriendAgain",
            sends: [],
            fn: async ({ state: current }) => {
              await port.acceptLink(current.payload.link).catch(() => undefined);
            },
          })
          /** The friends list goes on showing which accepts wait. */
          .on(acceptsRead, {
            handler: (e, { context }) => {
              context.set({ ...context.get(), accepted: e.payload.accepted });
              return {};
            },
          })
          /** The sheet closes. The next answer shows, if there is one. */
          .on(closeFriendRequest, {
            to: [noFriendLinkOpen, ...answers],
            handler: (_e, { context }) => ({ state: nextAnswer(context.get().accepted) }),
          });

        m.state(showingFriendRequest)
          /** Looks whether a friend made the link. When that cannot be told, the sheet goes on asking. */
          .effect({
            name: "lookingWhoMadeIt",
            sends: [friendRecognised],
            fn: async ({ signal, emit, state: current }) => {
              const isFriends = await port.isFriendsLink?.(current.payload.link).catch(() => false);
              if (isFriends === true && !signal.aborted) emit(friendRecognised.create());
            },
          })
          /** The sheet says that they are friends. */
          .on(friendRecognised, {
            to: [alreadyFriends],
            handler: (_e, { state: current }) => ({
              state: alreadyFriends.create(current.payload),
            }),
          })
          /** This link was accepted before, and that was not read yet: the sheet says how it stands. Another link's answer waits. */
          .on(acceptsRead, {
            to: [showingFriendRequest, waitingToTellFriend, ...answers],
            handler: (e, { state: current, context }) => {
              const { accepted } = e.payload;
              const { link } = current.payload;
              context.set({ ...context.get(), accepted });
              const mine = accepted.find(({ secret }) => secret === link.secret);
              if (mine === undefined) return { state: showingFriendRequest.create({ link }) };
              const isWaiting = mine.state === "waiting";
              return { state: isWaiting ? waitingToTellFriend.create({ link }) : answerTo(mine) };
            },
          });

        m.state(becameFriends)
          /** Their ID is read, so it can be checked. Without it the sheet shows only the name. */
          .effect({
            name: "readingWords",
            sends: [wordsRead],
            fn: ({ signal, emit, state: current }) => {
              const { identity, link } = current.payload;
              if (identity === undefined) return;
              return runInvoke(
                signal,
                () => port.words(identity),
                (result) => {
                  const words = (result as { words?: FriendWords } | null)?.words?.theirs;
                  if (words !== undefined) {
                    emit(wordsRead.create({ secret: link.secret, words }));
                  }
                },
                (message) => console.error("friends: could not read words", message),
              );
            },
          })
          /** The ID shows, when this is still the friend on screen. */
          .on(wordsRead, {
            handler: (e, { state: current, context }) => {
              const { secret, words } = e.payload;
              if (secret === current.payload.link.secret) context.set({ ...context.get(), words });
              return {};
            },
          });

        for (const from of [savingAccept, acceptNotSaved, ...answers]) {
          m.state(from)
            /** What is on screen stays; an answer to another link shows once it is closed. */
            .on(acceptsRead, {
              handler: (e, { context }) => {
                context.set({ ...context.get(), ...e.payload });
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
            });
        }

        m.state(showingFriendRequest)
          /** Decline: the sheet closes and the other person is not told. */
          .on(closeFriendRequest, {
            to: [noFriendLinkOpen, ...answers],
            handler: (_e, { context }) => ({ state: nextAnswer(context.get().accepted) }),
          });

        m.state(acceptNotSaved)
          /** Given up. The backend may have saved the accept after all, so it is told to forget it. */
          .on(closeFriendRequest, {
            to: [noFriendLinkOpen, showingFriendRequest, waitingToTellFriend, ...answers],
            handler: (_e, { state: current, context }) => {
              const { link, why } = current.payload;
              const { openedMeanwhile } = context.get();
              const accepted = without(context.get().accepted, link);
              context.set({ accepted });
              const { secret, name } = link;
              const next =
                openedMeanwhile === undefined
                  ? nextAnswer(accepted)
                  : requestOf(openedMeanwhile, { accepted });
              return {
                state: next,
                emit: why === "failed" ? [forgetAccept.create({ secret, waitedFor: name })] : [],
              };
            },
          });

        for (const from of [noFriendLinkOpen, showingFriendRequest, acceptNotSaved, ...answers]) {
          m.state(from)
            /** Taken back in the friends list. When the other phone had it already, the two are friends there until it is removed. */
            .on(takeBackAccept, {
              handler: (e, { context }) => {
                const { accepted } = context.get();
                context.set({ accepted: without(accepted, e.payload) });
                return { emit: [stopWaiting(accepted, e.payload)] };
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
          /** Another link opens: this accept is saved first. */
          .on(followFriendLink, {
            handler: (e, { context }) => {
              context.set({ ...context.get(), openedMeanwhile: e.payload.link });
              return {};
            },
          })
          /** Saved. The other phone may have answered by now. A link opened meanwhile shows; this accept is in the friends list. */
          .on(acceptSaved, {
            to: [waitingToTellFriend, showingFriendRequest],
            handler: (e, { state: current, context }) => {
              const { link } = current.payload;
              const { openedMeanwhile = link } = context.get();
              context.set(e.payload);
              return { state: requestOf(openedMeanwhile, context.get()) };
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
              const stopped = stopWaiting(context.get().accepted, e.payload);
              const accepted = without(context.get().accepted, e.payload);
              context.set({ accepted });
              const isShown = e.payload.secret === current.payload.link.secret;
              return {
                state: isShown ? nextAnswer(accepted) : waitingToTellFriend.create(current.payload),
                emit: [stopped],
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
