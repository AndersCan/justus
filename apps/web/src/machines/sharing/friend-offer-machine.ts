import { Actor, event, state, machine } from "@mantaq/core";
import type { Clock } from "@mantaq/core";
import { withTimeout } from "@mantaq/sugar";

/**
 * A friend's invite in the albums list. The friend taps Join; there is no
 * Accept step on the Admin's side, so the album opens as soon as the Admin's
 * phone answers.
 */

/** Joins from an invite; resolves `[error, result]` like the gateway. */
export type FriendOfferPort = {
  joinOffer(code: string, owner: string): Promise<[unknown, unknown]>;
};

/** An invite from a friend, as the albums list shows it. */
export type FriendOffer = { code: string; owner: string; albumName: string; ownerName: string };

/** How long "Joining..." lasts before the row says that it waits for the Admin's phone. */
export const JOINING_MS = 5_000;

/** How long after Join the album still opens by itself. Later it only shows up in the list. */
export const JOIN_WAIT_MS = 30_000;

/** The backend's code for an invite the Admin no longer offers. */
export const OFFER_GONE_CODE = "justus.photos/offer-gone";

/** The invite rows show Join. */
const showingFriendOffers = state("showingFriendOffers")();
/** "Joining <album>..." The rows' buttons are disabled until the Admin's phone answers or 5 seconds pass. */
const joiningFriendsAlbum = state("joiningFriendsAlbum")<{ offer: FriendOffer }>();
/** "Waiting for <owner>" The other rows can be answered again, and the album still opens by itself. */
const waitingForAdminsPhone = state("waitingForAdminsPhone")<{ offer: FriendOffer }>();

/** The friend taps Join on an invite row. */
export const join = event("join")<{ offer: FriendOffer }>();
/** The Admin's phone answered for this invite. */
export const askAnswered = event("askAnswered")<{
  code: string;
  answer: "accepted" | "declined";
  folderId?: string;
}>();

/** The invite is gone: the Admin took it back before the friend joined. */
const offerGone = event("offerGone")();
/** The join could not go out. */
const joinFailed = event("joinFailed")();
/** No answer came within `JOINING_MS`. */
const noAnswerYet = event("noAnswerYet")();
/** No answer came within `JOIN_WAIT_MS`. */
const waitedLong = event("waitedLong")();

/** Asks the app to show the album. */
export const openAlbum = event("openAlbum")<{ folderId: string }>();
/** Asks the app to say "Couldn't join <album>. <owner> needs Justus open too." */
export const couldNotJoin = event("couldNotJoin")<{ albumName: string; ownerName: string }>();

/** The backend's error code, or "" when the error carries none. */
function codeOf(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    return typeof error.code === "string" ? error.code : "";
  }
  return "";
}

const allowAll: FriendOfferPort = { joinOffer: async () => [undefined, {}] };

export const friendOfferMachine = machine("friendOffer", {
  create: (options: { clock: Clock; port?: FriendOfferPort }) => {
    const { clock, port = allowAll } = options;

    return Actor({
      inputs: [join, askAnswered],
      internal: [offerGone, joinFailed, noAnswerYet, waitedLong],
      outputs: [openAlbum, couldNotJoin],
      states: [showingFriendOffers, joiningFriendsAlbum, waitingForAdminsPhone],
      initial: showingFriendOffers,
      clock,
      setup: (m) => {
        for (const from of [showingFriendOffers, waitingForAdminsPhone]) {
          m.state(from)
            /** "Join": the request goes out and the row shows "Joining...". */
            .on(join, {
              to: [joiningFriendsAlbum],
              handler: (e) => ({ state: joiningFriendsAlbum.create({ offer: e.payload.offer }) }),
            });
        }
        for (const from of [joiningFriendsAlbum, waitingForAdminsPhone]) {
          m.state(from)
            /** The Admin's phone accepted this invite: the album opens. An answer for another invite or a decline changes nothing: the join is not sent again. */
            .on(askAnswered, {
              to: [showingFriendOffers],
              handler: (e, { state: current }) => {
                const { code, answer, folderId } = e.payload;
                const isIn = code === current.payload.offer.code && answer === "accepted";
                if (!isIn || folderId === undefined) return {};
                return { state: showingFriendOffers, emit: [openAlbum.create({ folderId })] };
              },
            });
        }
        m.state(joiningFriendsAlbum)
          /** The request goes to the Admin's phone. A refusal ends the wait at once. */
          .effect({
            name: "joinOffer",
            sends: [offerGone, joinFailed],
            fn: async ({ signal, emit, state: current }) => {
              const { code, owner } = current.payload.offer;
              let outcome: [unknown, unknown];
              try {
                outcome = await port.joinOffer(code, owner);
              } catch {
                if (!signal.aborted) emit(joinFailed.create());
                return;
              }
              if (signal.aborted) return;
              const [error] = outcome;
              if (!error) return;
              const gone = codeOf(error) === OFFER_GONE_CODE;
              emit(gone ? offerGone.create() : joinFailed.create());
            },
          })
          /** Waits 5 seconds for the Admin's phone. */
          .effect({
            name: "waitForAnswer",
            sends: [noAnswerYet],
            fn: (input) => withTimeout(JOINING_MS, { input, event: () => noAnswerYet.create() }),
          })
          /** The request is out and stays: the row says whom it waits for. */
          .on(noAnswerYet, {
            to: [waitingForAdminsPhone],
            handler: (_e, { state: current }) => ({
              state: waitingForAdminsPhone.create(current.payload),
            }),
          })
          /** The invite is gone: the row disappears with it, with no message. */
          .on(offerGone, {
            to: [showingFriendOffers],
            handler: () => ({ state: showingFriendOffers }),
          })
          /** The join failed: the row returns to Join and the app says the Admin needs Justus open. */
          .on(joinFailed, {
            to: [showingFriendOffers],
            handler: (_e, { state: current }) => ({
              state: showingFriendOffers,
              emit: [
                couldNotJoin.create({
                  albumName: current.payload.offer.albumName,
                  ownerName: current.payload.offer.ownerName,
                }),
              ],
            }),
          });
        m.state(waitingForAdminsPhone)
          /** Waits until 30 seconds after Join. */
          .effect({
            name: "waitLonger",
            sends: [waitedLong],
            fn: (input) =>
              withTimeout(JOIN_WAIT_MS - JOINING_MS, { input, event: () => waitedLong.create() }),
          })
          /** The person may do something else by now: the album no longer opens by itself. The row goes on waiting. */
          .on(waitedLong, {
            to: [showingFriendOffers],
            handler: () => ({ state: showingFriendOffers }),
          });
      },
    });
  },
});
