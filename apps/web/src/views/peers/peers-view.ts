import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import type { ComputerProgress, Friend, Peer } from "@justus/core";
import { copy, t } from "../../copy/copy";
import {
  albumsChanging,
  friends,
  friendsActor,
  savedFriends,
} from "../../machines/friends-machine";
import { blocksActor, isBlocked } from "../../machines/blocks-machine";
import { pathFor } from "../../machines/router-machine";
import { peers, peersActor } from "../../machines/peers/peers";
import { newestReport, openPeer, type PeersContext } from "../../machines/peers/peers-machine";
import { speedsOf } from "../../machines/peers/peer-speeds";
import { support } from "../../machines/support/support";
import { groupComputers, withGroupSpeed } from "../../machines/peers/own-computers";
import { galleryActor } from "../../machines/gallery-machine";
import { ownComputersActor } from "../../machines/own-computer/own-computers";
import { nameList } from "../../utils/people";
import { modalDialog } from "../modal-dialog";
import { closeButton, sheet } from "../titled-sheet";
import { addFriendSheetView } from "../add-friend-sheet";
import { addFriendRows } from "../friend-link-sheet";
import { friendSheetView, type PeersPart, rememberFocus, SHEET_ROW } from "../friend-sheet";
import { friendRow, friendsAlone, outOfReachLine } from "../friends/friends-alone";
import { readFriendAlbums, removeFriend } from "../friends/removal";
import { peerField } from "./field";
import type { ShownReport } from "./field-layout";
import { listCard, type PeerListOptions, peerList } from "./peer-list";
import { peerBody } from "./peer-sheet";
import { knownNameOf, peerName, savesOfComputers } from "./peer-words";
import { isKnownMobileData } from "../../network/this-network";
import { explainButton, explainSheetView } from "./explain-sheet";

type Friends = Readonly<Record<string, string>>;

interface PageOptions {
  friends: Friends;
}

/**
 * Own computers before friends, for the drawing, where the group of computers comes first. Each part in the order of
 * the names on the page (see `knownNameOf`), and somebody without a name last.
 */
function byShownName(all: readonly Peer[], options: PageOptions): Peer[] {
  const people = all.map((peer) => ({ peer, name: knownNameOf(peer, options) }));
  const named = people.filter(({ name }) => name !== "");
  const nameless = people.filter(({ name }) => name === "");
  named.sort((one, other) => one.name.localeCompare(other.name));
  const byName = [...named, ...nameless].map(({ peer }) => peer);
  return [
    ...byName.filter((peer) => peer.isOwnComputer === true),
    ...byName.filter((peer) => peer.isOwnComputer !== true),
  ];
}

interface ListOptions extends PageOptions {
  /** The saved friends who have no row as a peer, in their order. */
  alone: readonly Friend[];
  /** While a friend is removed no friend row opens. */
  isRemoving: boolean;
  /** The line that a friend is being taken out of albums; nothing otherwise. */
  progress: TemplateResult | typeof nothing;
}

interface OpenFriendOptions {
  /** The name this phone saved them with. */
  ownName: string;
}

/** The friend sheet opens for a saved friend, and focus goes back to the row that opened it. */
function openFriend(identity: string, options: OpenFriendOptions) {
  const focused = document.activeElement;
  if (focused instanceof HTMLElement) rememberFocus(focused);
  friends.open({ identity, ownName: options.ownName });
}

/**
 * A saved friend opens their friend sheet; everybody else their peer sheet. An own computer is never a friend here,
 * even when its identity is saved.
 */
function openerOf(names: Friends, computerIds: ReadonlySet<string>) {
  return (id: string) => {
    if (computerIds.has(id) || !Object.hasOwn(names, id)) return peers.open(id);
    return openFriend(id, { ownName: names[id] ?? "" });
  };
}

interface FriendRowsOptions extends ListOptions {
  /** Whether the peers were read, so that a friend who is none of them has no album in common. */
  isRead: boolean;
}

function friendRows(options: FriendRowsOptions): TemplateResult[] {
  return options.alone.map((friend) =>
    friendRow(friend, {
      status: options.isRead ? copy("peers.no_shared_album") : "",
      isDisabled: options.isRemoving,
      open: (identity) => openFriend(identity, { ownName: friend.name }),
    }),
  );
}

interface ReportPartOptions {
  context: PeersContext;
  list: ListOptions;
  /** What is left to save on each of the person's computers, by identity. */
  saves: ReadonlyMap<string, ComputerProgress>;
}

/** Draws with what is left to save on each of the person's computers, again when a computer says so or photos come. */
function savesPart(draw: (saves: ReadonlyMap<string, ComputerProgress>) => unknown) {
  return watch(ownComputersActor, ({ context: { summary } }) =>
    watch(galleryActor, ({ context: { hasList, photos } }) =>
      draw(savesOfComputers(summary?.computers, { photos: hasList ? photos : undefined })),
    ),
  );
}

/** The page's two columns: the drawing column, then the lists column with "Add a friend" under them. */
function pageOf(parts: PageParts, extra: { failure: unknown; adding: unknown }) {
  return html`<div class="peer-stage">${extra.failure} ${parts.stage}</div>
    <div class="peer-lists">${parts.lists} ${extra.adding}</div>`;
}

/** The heading of the people on the page: everybody who is no own computer, friends included. */
function peopleHeading() {
  return html`<h2 id="peers-people-title" class="ui-label mt-6">${t("peers.people")}</h2>`;
}

interface ComputersSectionOptions {
  read: ShownReport;
  shared: PeerListOptions;
  /** Own computers of the report, as rows of their own. */
  computers: readonly Peer[];
}

/** The own computers, one row each; nothing when there are none. */
function computersSection(options: ComputersSectionOptions) {
  const { read, shared, computers } = options;
  if (computers.length === 0) return nothing;
  const card = peerList({ ...read, peers: [...computers] }, shared);
  return html`<section aria-labelledby="peers-computers-title" data-peers-computers>
    <h2 id="peers-computers-title" class="ui-label mt-6">${t("home_computers.title")}</h2>
    ${card}
  </section>`;
}

interface PeopleSectionOptions {
  read: ShownReport;
  shared: PeerListOptions;
  /** The other peers of the report. */
  people: readonly Peer[];
  /** The friends who have no album in common with this phone: rows after the peers, in the same card. */
  rows: TemplateResult[];
  progress: TemplateResult | typeof nothing;
}

/** Everybody who is no own computer, then the friends without an album in common; nothing when nobody. */
function peopleSection(options: PeopleSectionOptions) {
  const { read, shared, people, rows, progress } = options;
  if (people.length === 0 && rows.length === 0) return progress;
  const card = peerList({ ...read, peers: [...people] }, { ...shared, extra: html`${rows}` });
  return html`<section aria-labelledby="peers-people-title" data-peers-people>
    ${peopleHeading()}
    ${progress}
    ${card}
  </section>`;
}

/** The two columns of the page: the drawing with what is said above it, and the lists. */
interface PageParts {
  stage: TemplateResult | typeof nothing;
  lists: TemplateResult | typeof nothing;
}

function reportPart(read: ShownReport, options: ReportPartOptions): PageParts {
  const { context, list, saves } = options;
  const ordered = byShownName(read.peers, list);
  const shown = groupComputers(ordered);
  const report: ShownReport = { ...read, peers: shown };
  const speeds = withGroupSpeed(speedsOf(context.reports), shown);
  const computers = ordered.filter((peer) => peer.isOwnComputer === true);
  const others = ordered.filter((peer) => peer.isOwnComputer !== true);
  const computerIds = new Set(computers.map(({ id }) => id));
  const shared = {
    friends: list.friends,
    speeds,
    open: openerOf(list.friends, computerIds),
    saves,
  };
  const offline = report.isOnline
    ? nothing
    : html`<p class="mt-2 text-sm text-warn-fg" role="status">${t("peers.offline_what")} ${t("peers.offline_help")}</p>`;
  const rows = friendRows({ ...list, isRead: true });
  const computersPart = computersSection({ read, shared, computers });
  const peoplePart = peopleSection({ read, shared, people: others, rows, progress: list.progress });
  const sections =
    report.peers.length === 0 && rows.length === 0
      ? html`${list.progress}
        <p class="mt-6 text-sm text-fg">
          ${t("peers.none_yet")}
        </p>
        <a class="ui-btn-primary mt-3 mr-2 inline-flex items-center" href="${pathFor("photoAlbums")}">${t("peers.go_to_albums")}</a>`
      : html`${computersPart} ${peoplePart}`;
  return { stage: html`${offline} ${peerField(report, shared)}`, lists: sections };
}

interface FriendsOnlyPartOptions {
  list: ListOptions;
  failed: boolean;
}

/** Without a report: the friends alone, once the first read has failed. Nothing while it runs. */
function friendsOnlyPart(options: FriendsOnlyPartOptions): TemplateResult | typeof nothing {
  const { list, failed } = options;
  const rows = friendRows({ ...list, isRead: false });
  if (!failed || rows.length === 0) return nothing;
  return html`<section aria-labelledby="peers-people-title" data-peers-people>
    ${peopleHeading()}
    ${list.progress}
    ${listCard(html`${rows}`)}
  </section>`;
}

function couldNotReadLine() {
  return html`<p class="mt-2 text-sm text-warn-fg" role="status">${t("peers.could_not_read")}</p>`;
}

/** The line of a friend who is taken out of albums. */
function progressOf(context: Parameters<typeof albumsChanging>[0]) {
  const changing = albumsChanging(context);
  if (changing === undefined) return nothing;
  return html`<p class="mt-4 text-sm text-muted" role="status">
    ${t("settings_friends.removing_from", { name: changing.name, albums: nameList(changing.albums) })}
  </p>`;
}

/** Follows the reports, the friends and the blocked people. */
function livePart() {
  return watch(friendsActor, (friendsSnap) =>
    watch(blocksActor, (blocked) =>
      watch(peersActor, ({ path, context }) => {
        const names = friendsSnap.context.friends;
        const read = newestReport(context);
        const alone = friendsAlone(savedFriends(names), {
          peers: read?.peers ?? [],
          isBlocked: (identity) => isBlocked(blocked, identity),
        });
        const isRemoving =
          friendsSnap.path[0] === "removingFriend" || friendsSnap.path[0] === "removingFromAlbums";
        const options: ListOptions = {
          friends: names,
          alone,
          isRemoving,
          progress: progressOf(friendsSnap),
        };
        const failed = path[0] === "couldNotRead";
        const failure = failed ? couldNotReadLine() : nothing;
        // With nobody on the page the albums come first: sharing one is what brings people here.
        const isEmpty = read !== undefined && read.peers.length === 0 && alone.length === 0;
        const adding = addFriendRows({ isMain: !isEmpty });
        const extra = { failure, adding };
        return read === undefined
          ? pageOf({ stage: nothing, lists: friendsOnlyPart({ list: options, failed }) }, extra)
          : savesPart((saves) =>
              pageOf(reportPart(read, { context, list: options, saves }), extra),
            );
      }),
    ),
  );
}

/** The Peers page: whom this phone reaches now, and why not; the friends, and how to add one. */
export function peersView(): TemplateResult {
  void friends.readMet();
  return html`<section class="mx-auto max-w-xl" data-peers-page>
    <div class="flex items-center justify-between gap-2">
      <h1 class="text-2xl font-semibold tracking-tight text-fg">${t("app.peers")}</h1>
      ${explainButton()}
    </div>
    ${explainSheetView()}
    ${livePart()}
    ${friendSheetView({ peersPart })} ${addFriendSheetView()}
  </section>`;
}

interface PeersPartOptions {
  met: readonly string[] | undefined;
}

/** A friend who is no peer: no album in common, and what helps when the phones would not find each other either. */
function noAlbumPart(friend: Friend, options: PeersPartOptions) {
  return html`<p class="mt-4 text-sm font-semibold">${t("peers.no_shared_album")}</p>
    ${outOfReachLine(friend, { met: options.met })}`;
}

/** One sheet at a time: theirs closes first. */
function askAboutFriend(friend: Friend) {
  friends.close();
  support.open({ aboutId: friend.identity });
}

/** See {@link askAboutFriend}. */
function askAboutPeer(id: string) {
  peers.close();
  support.open({ aboutId: id });
}

/** The line to a friend, live: how this phone reaches them if they are a peer of the newest report, else why not. */
function connectionOf(friend: Friend, options: PeersPartOptions) {
  const line = watch(peersActor, ({ context }) => {
    const read = newestReport(context);
    const peer = read?.peers.find(({ id }) => id === friend.identity);
    if (read === undefined) return outOfReachLine(friend, { met: options.met });
    if (peer === undefined) return noAlbumPart(friend, options);
    const speeds = speedsOf(context.reports);
    return peerBody(
      { ...peer, albums: [] },
      {
        name: friend.name,
        isOnline: read.isOnline,
        speed: speeds.get(peer.id),
        isOwnComputer: peer.isOwnComputer === true,
        isOnMobileData: isKnownMobileData(),
        askSupport: () => askAboutFriend(friend),
      },
    );
  });
  return html`${line}`;
}

/** The row that takes the friend out of the friends, after a question. The sheet closes first. */
function removeRow(friend: Friend) {
  function removeTapped() {
    friends.close();
    void removeFriend({
      identity: friend.identity,
      name: friend.name,
      remove: friends.remove,
      readAlbums: () => readFriendAlbums(friend.identity),
    });
  }
  return html`<button
    class=${SHEET_ROW}
    type="button"
    data-friend-remove
    aria-label=${copy("settings_friends.remove_label", { name: friend.name })}
    @click=${removeTapped}
  >
    ${t("settings_friends.remove")}
  </button>`;
}

/** What the Peers page adds to the sheet of a saved friend. */
function peersPart(friend: Friend, options: PeersPartOptions): PeersPart {
  return { connection: connectionOf(friend, options), remove: removeRow(friend) };
}

const modal = modalDialog();

interface SheetOptions extends PageOptions {
  /** What is left to save on each of the person's computers, by identity. */
  saves: ReadonlyMap<string, ComputerProgress>;
}

function openSheet(context: PeersContext, options: SheetOptions) {
  const peer = openPeer(context);
  const report = newestReport(context);
  if (peer === undefined || report === undefined) return nothing;
  const name = peerName(peer, options);
  const isOnline = report.isOnline;
  const speeds = speedsOf(context.reports);
  const body =
    peer.computers === undefined
      ? peerBody(peer, {
          name,
          isOnline,
          speed: speeds.get(peer.id),
          saves: peer.isOwnComputer === true ? options.saves.get(peer.id) : undefined,
          isOwnComputer: peer.isOwnComputer === true,
          isOnMobileData: isKnownMobileData(),
          askSupport: () => askAboutPeer(peer.id),
        })
      : peerList(
          { ...report, peers: [...peer.computers] },
          { ...options, speeds, open: peers.open },
        );
  return sheet(name, {
    modal,
    body: html`${body}${closeButton({ close: peers.close })}`,
    startsOnTitle: true,
  });
}

/** The sheet of the peer the person tapped. It follows them while it is open. */
export function peerSheet(): TemplateResult {
  const open = watch(friendsActor, ({ context: { friends } }) =>
    watch(peersActor, ({ context }) =>
      savesPart((saves) => openSheet(context, { friends, saves })),
    ),
  );
  return html`${open}`;
}
