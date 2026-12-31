import { html, nothing, type TemplateResult } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import type { PeerLink } from "@justus/core";
import { copy } from "../../copy/copy";
import { connectedIn, type ShownPeer } from "../../machines/peers/own-computers";
import type { PeerSpeed } from "../../machines/peers/peer-speeds";
import { personBadge } from "../person-badge";
import { peerName, statusWords } from "./peer-words";
import type { FieldOptions } from "./field";
import type { ShownReport } from "./field-layout";
import type { Reach } from "./where-it-broke";
import { reachOf } from "./where-it-broke";

interface RowOptions extends FieldOptions {
  isOnline: boolean;
}

/** Who needs a look comes first: not reached, then on the way, then connected. */
const PLACE: Record<PeerLink["state"], number> = { stuck: 0, looking: 1, trying: 1, connected: 2 };

export interface PeerListOptions extends FieldOptions {
  /** Rows after the peers in the same list: the saved friends who are no peer. */
  extra?: TemplateResult | typeof nothing;
}

/** The card that holds the rows of the Peers page. */
export function listCard(rows: TemplateResult | typeof nothing): TemplateResult {
  return html`<ul class="ui-card mt-4 divide-y divide-line overflow-hidden">${rows}</ul>`;
}

/** Everybody of the report, a row each that opens their sheet: by how they are reached, then in the report's order. */
export function peerList(report: ShownReport, options: PeerListOptions): TemplateResult {
  const { extra = nothing, ...fieldOptions } = options;
  const rowOptions: RowOptions = { ...fieldOptions, isOnline: report.isOnline };
  // By id, so that a button in focus stays the same person's when the order changes.
  const peers = report.peers.toSorted(
    (one, other) => PLACE[one.link.state] - PLACE[other.link.state],
  );
  const rows = repeat(
    peers,
    ({ id }) => id,
    (peer) => peerRow(peer, rowOptions),
  );
  return listCard(html`${rows}${extra}`);
}

/** Red, as in the drawing, only for a trouble on the way to them: without internet nothing is wrong with them. */
function statusClass(reach: Reach): string {
  const isTheirs = reach.trouble !== undefined && reach.side !== "yours" && !reach.isTrying;
  return isTheirs ? "text-danger-fg" : "text-muted";
}

interface StatusOfOptions {
  reach: Reach;
  speeds: ReadonlyMap<string, PeerSpeed>;
}

/**
 * The status line of a row. The group of computers says how many of them are connected, unless all are: then the
 * usual words, with the speeds summed.
 */
function rowStatusOf(peer: ShownPeer, options: StatusOfOptions): string {
  const total = peer.computers?.length ?? 0;
  const connected = connectedIn(peer);
  if (total === 0 || connected === total) {
    return statusWords(options.reach, { speed: options.speeds.get(peer.id) });
  }
  return copy("peers.connected_of", { count: connected, total });
}

/** Red only when none of the group's computers is connected and the trouble says red; see `statusClass`. */
function rowClassOf(peer: ShownPeer, reach: Reach): string {
  if (peer.computers !== undefined && connectedIn(peer) > 0) return "text-muted";
  return statusClass(reach);
}

/** The badge of the group of computers: a screen on its stand, so it does not read as a person. */
function computersBadge(): TemplateResult {
  return html`<span class="ui-avatar-sm ui-avatar-outline shrink-0" data-computers-badge aria-hidden="true">
    <svg
      class="size-3.5"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
    >
      <rect
        x="1.5"
        y="2.5"
        width="13"
        height="8.5"
        rx="1.5"
      ></rect>
      <path d="M8 11v2.5M5 13.5h6" stroke-linecap="round"></path>
    </svg>
  </span>`;
}

/** One row: a button over the whole row that opens the sheet of the peer. The status goes under the name when both do not fit. */
function peerRow(peer: ShownPeer, options: RowOptions): TemplateResult {
  const reach = reachOf(peer.link, { isOnline: options.isOnline });
  const name = peerName(peer, { friends: options.friends });
  const status = rowStatusOf(peer, { reach, speeds: options.speeds });
  const badge =
    peer.computers === undefined
      ? personBadge({ name, identity: peer.id, size: "ui-avatar-sm" })
      : computersBadge();
  function open() {
    return options.open(peer.id);
  }
  return html`<li data-peer=${peer.id}>
    <button
      class="ui-focus flex min-h-11 w-full items-center gap-[12px] px-[12px] py-2 text-left text-fg"
      type="button"
      @click=${open}
    >
      ${badge}
      <span class="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3">
        <span class="min-w-0 break-words font-medium">${name}</span>
        <span class="text-sm ${rowClassOf(peer, reach)}">${status}</span>
      </span>
      <span class="shrink-0 text-muted" aria-hidden="true">›</span>
    </button>
  </li>`;
}
