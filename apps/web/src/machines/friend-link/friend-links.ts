import { type FriendLink, friendLinkOwnerText } from "@justus/core";
import { onOutput } from "@mantaq/sugar";
import { copy } from "../../copy/copy";
import { kidModeActor } from "../../kid-mode/kid-mode";
import { kidModeTurnedOff } from "../kid-mode-machine";
import { gateway } from "../../gateway";
import { parseComputerLink, parseNewPhoneLink } from "../../utils/computer-link";
import { parseFriendLink } from "../../utils/friend-link";
import { toast } from "../../views/toast";
import { blocksActor, isBlocked } from "../blocks-machine";
import { friends, friendsActor } from "../friends-machine";
import { bringBack } from "../own-computer/new-phones";
import { addComputer } from "../own-computer/own-computers";
import { currentPage, open, pathFor } from "../router-machine";
import { join } from "../sharing/join-request";
import {
  acceptFriend,
  acceptsRead,
  answerFriendLinkMachine,
  closeFriendRequest,
  followFriendLink,
  forgetAccept,
  takeBackAccept,
} from "./answer-friend-link-machine";
import {
  closeFriendSheet,
  dropFriend,
  newcomerSeen,
  newcomersRead,
  openFriendLink,
  removeNewFriend,
  renewFriendLink,
  shareFriendLinkMachine,
} from "./share-friend-link-machine";

export const shareFriendLinkActor = shareFriendLinkMachine.create({});
export const answerFriendLinkActor = answerFriendLinkMachine.create({
  port: {
    acceptLink: (link) => gateway.friends.acceptLink(link),
    words: (identity) => gateway.friends.words(identity),
    isFriendsLink,
    isBlockedPersonsLink,
  },
});

async function sha256(text: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Only a friend this phone finds without an album counts: to the others the link brings that. Nor does one blocked here, whose link says so. */
async function isFriendsLink(link: FriendLink): Promise<boolean> {
  const [, met] = await gateway.friends.met();
  const saved = friendsActor.snapshot().context.friends;
  const known = (met?.identities ?? []).filter((identity) => {
    return saved[identity] !== undefined && !isBlocked(blocksActor.snapshot(), identity);
  });
  return isMadeByOneOf(known, { link });
}

/** Under any phone the block covers. A link that starts the app comes before the list is read. */
async function isBlockedPersonsLink(link: FriendLink): Promise<boolean> {
  await blocksActor.settled();
  const { blocked, otherPhones } = blocksActor.snapshot().context;
  // The other phones of somebody unblocked can still be there.
  const phones = Object.keys(blocked).flatMap((entry) => [entry, ...(otherPhones[entry] ?? [])]);
  return isMadeByOneOf(phones, { link });
}

interface MadeByOptions {
  link: FriendLink;
}

/** A link names its maker only by a fingerprint, so each person's has to be tried. */
async function isMadeByOneOf(
  identities: readonly string[],
  options: MadeByOptions,
): Promise<boolean> {
  const { secret, owner } = options.link;
  const made = await Promise.all(
    identities.map((identity) => sha256(friendLinkOwnerText({ secret, identity }))),
  );
  return made.includes(owner);
}

export const shareFriendLink = {
  open: () => shareFriendLinkActor.send(openFriendLink.create()),
  renew: () => shareFriendLinkActor.send(renewFriendLink.create()),
  close: () => shareFriendLinkActor.send(closeFriendSheet.create()),
  removeNewFriend: (identity: string) =>
    shareFriendLinkActor.send(removeNewFriend.create({ identity })),
};

export const answerFriendLink = {
  follow: (link: FriendLink) => answerFriendLinkActor.send(followFriendLink.create({ link })),
  accept: () => answerFriendLinkActor.send(acceptFriend.create()),
  close: () => answerFriendLinkActor.send(closeFriendRequest.create()),
  takeBack: (secret: string) => answerFriendLinkActor.send(takeBackAccept.create({ secret })),
};

/** Only the answers to the last read count: an older one can say what changed since. */
let lastRead = 0;

/** The new friends and accepts that were put away, by identity or secret, oldest first. */
const putAway: string[] = [];

/**
 * Reads who came by this phone's link, how the accepted links stand, and the friends. At the start, and when the
 * backend says that one of them changed.
 */
export async function readFriendLinks(): Promise<void> {
  lastRead += 1;
  const read = lastRead;
  const putAwayBefore = putAway.length;
  const links = Promise.all([gateway.friends.acceptedLinks(), gateway.friends.newcomers()]);
  /**
   * The list first: the sheets name people who are on it by now. It doesn't wait for the links, which answer only
   * once the albums are open: the person can have changed it by then.
   */
  const [, saved] = await gateway.friends.list();
  if (saved && read === lastRead) friends.listRead(saved.friends);
  const [[, accepts], [, came]] = await links;
  if (read !== lastRead) return;
  const gone = new Set(putAway.slice(putAwayBefore));
  if (accepts) {
    const accepted = accepts.accepted.filter(({ secret }) => !gone.has(secret));
    answerFriendLinkActor.send(acceptsRead.create({ accepted }));
  }
  if (came) {
    const newcomers = came.friends.filter(({ identity }) => !gone.has(identity));
    shareFriendLinkActor.send(newcomersRead.create({ ...came, friends: newcomers }));
  }
}

/** Opens a link from outside the app: a friend link, one of a computer, or an invite to an album. */
export function openLinkFromOutside(text: string): void {
  const link = parseFriendLink(text);
  const computer = parseComputerLink(text);
  const newPhone = parseNewPhoneLink(text);
  if (link !== undefined) answerFriendLink.follow(link);
  else if (newPhone !== undefined) {
    openBehindSheet("photoAlbums");
    bringBack.follow(newPhone);
  } else if (computer !== undefined) {
    openBehindSheet("computers");
    addComputer.follow(computer);
  } else join.openLinkOnceListed(text);
}

/** The page the sheet is about shows behind it, unless the person is still being welcomed. */
function openBehindSheet(route: "photoAlbums" | "computers"): void {
  if (currentPage()?.route !== "welcome") open(pathFor(route), { replace: true });
}

interface NewFriend {
  identity: string;
  name: string;
}

async function removeFriendAgain(friend: NewFriend): Promise<void> {
  const { identity, name } = friend;
  const [error] = await gateway.friends.remove(identity);
  toast(
    error
      ? copy("friend_sheet.couldn_t_remove_try_again", { name })
      : copy("friend_sheet.removed_from_friends", { name }),
  );
  await readFriendLinks();
}

interface EndedAccept {
  secret: string;
  /** Whom the person stopped waiting for. They have to hear when that was not done: the two can still become friends. */
  waitedFor?: string | undefined;
}

async function endAccept(accept: EndedAccept): Promise<void> {
  const { secret, waitedFor } = accept;
  const [error] = await gateway.friends.forgetAccept(secret);
  if (!error || waitedFor === undefined) return;
  const [, now] = await gateway.friends.acceptedLinks();
  // An accept that was given up may never have been saved: then nobody is waited for.
  const isOver = now?.accepted.every((each) => each.secret !== secret) === true;
  const name = waitedFor || copy("friend_link.who_sent_it");
  if (!isOver) toast(copy("friend_link.couldn_t_stop_waiting", { name }));
  await readFriendLinks();
}

/** Does what the two machines tell the app to do, and shows what came in while the app was closed. */
export function startFriendLinks(): void {
  onOutput(shareFriendLinkActor, (output) => {
    if (newcomerSeen.is(output)) {
      putAway.push(output.payload.identity);
      void gateway.friends.newcomerSeen(output.payload.identity);
    }
    if (dropFriend.is(output)) {
      putAway.push(output.payload.identity);
      void removeFriendAgain(output.payload);
    }
  });
  onOutput(answerFriendLinkActor, (output) => {
    if (!forgetAccept.is(output)) return;
    putAway.push(output.payload.secret);
    void endAccept(output.payload);
  });
  // The backend tells nothing about friends while Kid mode is on.
  onOutput(kidModeActor, (output) => {
    if (kidModeTurnedOff.is(output)) void readFriendLinks();
  });
  void readFriendLinks();
}
