import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import type { Peer } from "@justus/core";
import { t } from "../../copy/copy";
import { friendsActor } from "../../machines/friends-machine";
import { pathFor } from "../../machines/router-machine";
import { peers, peersActor } from "../../machines/peers/peers";
import { newestReport, openPeer, type PeersContext } from "../../machines/peers/peers-machine";
import { speedsOf } from "../../machines/peers/peer-speeds";
import { groupComputers, withGroupSpeed } from "../../machines/peers/own-computers";
import { modalDialog } from "../modal-dialog";
import { closeButton, sheet } from "../titled-sheet";
import { peerField } from "./field";
import type { ShownReport } from "./field-layout";
import { peerList } from "./peer-list";
import { peerBody } from "./peer-sheet";
import { peerName } from "./peer-words";

type Friends = Readonly<Record<string, string>>;

interface PageOptions {
  friends: Friends;
}

/**
 * Own computers before friends; each part in the order of the names on the page, which may be the friends' names, and
 * somebody without a name last.
 */
function byShownName(all: readonly Peer[], options: PageOptions): Peer[] {
  const people = all.map((peer) => ({ peer, name: options.friends[peer.id] || peer.name }));
  const named = people.filter(({ name }) => name !== "");
  const nameless = people.filter(({ name }) => name === "");
  named.sort((one, other) => one.name.localeCompare(other.name));
  const byName = [...named, ...nameless].map(({ peer }) => peer);
  return [
    ...byName.filter((peer) => peer.isOwnComputer === true),
    ...byName.filter((peer) => peer.isOwnComputer !== true),
  ];
}

function reportPart(context: PeersContext, options: PageOptions) {
  const read = newestReport(context);
  if (read === undefined) return nothing;
  const shown = groupComputers(byShownName(read.peers, options));
  const report: ShownReport = { ...read, peers: shown };
  const speeds = withGroupSpeed(speedsOf(context.reports), shown);
  const shared = { friends: options.friends, speeds, open: peers.open };
  const offline = report.isOnline
    ? nothing
    : html`<p class="mt-2 text-sm text-warn-fg" role="status">${t("peers.offline_what")} ${t("peers.offline_help")}</p>`;
  const people =
    report.peers.length === 0
      ? html`<p class="mt-6 text-sm text-fg">
          ${t("peers.none_yet")}
          <a class="inline-block py-3 underline" href="${pathFor("photoAlbums")}"
            >${t("peers.go_to_albums")}</a
          >
        </p>`
      : peerList(report, shared);
  return html`${offline} ${peerField(report, shared)} ${people}`;
}

function couldNotReadLine() {
  return html`<p class="mt-2 text-sm text-warn-fg" role="status">${t("peers.could_not_read")}</p>`;
}

/** Follows the reports, and the names this phone gave its friends. */
function livePart() {
  return watch(friendsActor, ({ context: { friends } }) =>
    watch(peersActor, ({ path, context }) => {
      const failure = path[0] === "couldNotRead" ? couldNotReadLine() : nothing;
      return html`${failure} ${reportPart(context, { friends })}`;
    }),
  );
}

/** The Peers page: whom this phone reaches now, and why not. */
export function peersView(): TemplateResult {
  return html`<section class="mx-auto max-w-xl" data-peers-page>
    <h1 class="text-2xl font-semibold tracking-tight text-fg">${t("app.peers")}</h1>
    ${livePart()}
  </section>`;
}

const modal = modalDialog();

function openSheet(context: PeersContext, options: PageOptions) {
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
          isOwnComputer: peer.isOwnComputer === true,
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
    watch(peersActor, ({ context }) => openSheet(context, { friends })),
  );
  return html`${open}`;
}
