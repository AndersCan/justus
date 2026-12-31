import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import type { Peer } from "@justus/core";
import { t } from "../../copy/copy";
import { friendsActor } from "../../machines/friends-machine";
import { pathFor } from "../../machines/router-machine";
import { peers, peersActor } from "../../machines/peers/peers";
import { newestReport, openPeer, type PeersContext } from "../../machines/peers/peers-machine";
import { speedsOf } from "../../machines/peers/peer-speeds";
import { modalDialog } from "../modal-dialog";
import { closeButton, sheet } from "../titled-sheet";
import { peerField } from "./field";
import { peerList } from "./peer-list";
import { peerBody } from "./peer-sheet";
import { peerName } from "./peer-words";

type Friends = Readonly<Record<string, string>>;

interface PageOptions {
  friends: Friends;
}

/** In the order of the names on the page, which may be the friends' names; somebody without a name last. */
function byShownName(all: readonly Peer[], options: PageOptions): Peer[] {
  const people = all.map((peer) => ({ peer, name: options.friends[peer.id] || peer.name }));
  const named = people.filter(({ name }) => name !== "");
  const nameless = people.filter(({ name }) => name === "");
  named.sort((one, other) => one.name.localeCompare(other.name));
  return [...named, ...nameless].map(({ peer }) => peer);
}

function reportPart(context: PeersContext, options: PageOptions) {
  const read = newestReport(context);
  if (read === undefined) return nothing;
  const report = { ...read, peers: byShownName(read.peers, options) };
  const shared = { friends: options.friends, speeds: speedsOf(context.reports), open: peers.open };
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
  return html`${offline} ${peerField(report, shared)} ${people}
    <p class="mt-6 text-sm text-muted">${t("peers.dots_explained")}</p>`;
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
  if (peer === undefined) return nothing;
  const name = peerName(peer, options);
  const isOnline = newestReport(context)?.isOnline ?? true;
  const speed = speedsOf(context.reports).get(peer.id);
  return sheet(name, {
    modal,
    body: html`${peerBody(peer, { name, isOnline, speed })}${closeButton({ close: peers.close })}`,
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
