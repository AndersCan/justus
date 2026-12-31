import { html, nothing, type TemplateResult } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import type { Peer, PeerLink, PeersReport } from "@justus/core";
import { personBadge } from "../person-badge";
import { peerName, statusWords } from "./peer-words";
import type { FieldOptions } from "./field";
import type { Reach } from "./where-it-broke";
import { reachOf } from "./where-it-broke";

interface RowOptions extends FieldOptions {
  isOnline: boolean;
}

/** Who needs a look comes first: not reached, then on the way, then connected. */
const PLACE: Record<PeerLink["state"], number> = { stuck: 0, looking: 1, trying: 1, connected: 2 };

/** Everybody of the report, a row each that opens their sheet: by how they are reached, then in the report's order. */
export function peerList(report: PeersReport, options: FieldOptions): TemplateResult {
  const rowOptions: RowOptions = { ...options, isOnline: report.isOnline };
  // By id, so that a button in focus stays the same person's when the order changes.
  const peers = report.peers.toSorted(
    (one, other) => PLACE[one.link.state] - PLACE[other.link.state],
  );
  const rows = repeat(
    peers,
    ({ id }) => id,
    (peer) => peerRow(peer, rowOptions),
  );
  return html`<ul class="mt-6 space-y-3">${rows}</ul>`;
}

/** Red, as in the drawing, only for a trouble on the way to them: without internet nothing is wrong with them. */
function statusClass(reach: Reach): string {
  const isTheirs = reach.trouble !== undefined && reach.side !== "yours" && !reach.isTrying;
  return isTheirs ? "text-danger-fg" : "text-muted";
}

/** The album names on one line of their own; nothing without albums. */
function albumLine(peer: Peer) {
  if (peer.albums.length === 0) return nothing;
  return html`<span class="block truncate text-xs text-muted">${peer.albums.join(", ")}</span>`;
}

/** One row: a button over the whole row that opens the sheet of the peer. */
function peerRow(peer: Peer, options: RowOptions): TemplateResult {
  const reach = reachOf(peer.link, { isOnline: options.isOnline });
  const name = peerName(peer, { friends: options.friends });
  const status = statusWords(reach, { speed: options.speeds.get(peer.id) });
  function open() {
    return options.open(peer.id);
  }
  return html`<li data-peer=${peer.id}>
    <button
      class="ui-card ui-focus flex min-h-11 w-full items-center gap-3 p-4 text-left text-fg"
      type="button"
      @click=${open}
    >
      ${personBadge({ name, identity: peer.id })}
      <span class="min-w-0 flex-1">
        <span class="block truncate text-lg font-medium">${name}</span>
        <span class="block text-sm ${statusClass(reach)}">${status}</span>
        ${albumLine(peer)}
      </span>
      <span class="shrink-0 text-muted" aria-hidden="true">›</span>
    </button>
  </li>`;
}
