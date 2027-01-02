import { html, nothing, type TemplateResult } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import type { ComputerProgress, Peer, PeerLink } from "@justus/core";
import { computerBadge } from "../badges/computer-badge";
import { personBadge } from "../person-badge";
import { peerName, statusWords } from "./peer-words";
import type { FieldOptions } from "./field";
import type { ShownReport } from "./field-layout";
import type { Reach } from "./where-it-broke";
import { reachOf } from "./where-it-broke";

interface RowOptions extends FieldOptions {
  isOnline: boolean;
  saves: ReadonlyMap<string, ComputerProgress>;
}

/** Who needs a look comes first: not reached, then on the way, then connected. */
const PLACE: Record<PeerLink["state"], number> = { stuck: 0, looking: 1, trying: 1, connected: 2 };

const NO_SAVES: ReadonlyMap<string, ComputerProgress> = new Map();

export interface PeerListOptions extends FieldOptions {
  /** Rows after the peers in the same list: the saved friends who are no peer. */
  extra?: TemplateResult | typeof nothing;
  /** What is left to save on each of the person's computers, by identity: their rows say it while connected. */
  saves?: ReadonlyMap<string, ComputerProgress>;
}

/** The card that holds the rows of the Peers page. */
export function listCard(rows: TemplateResult | typeof nothing): TemplateResult {
  return html`<ul class="ui-card mt-4 divide-y divide-line overflow-hidden">${rows}</ul>`;
}

/** Everybody of the report, a row each that opens their sheet: by how they are reached, then in the report's order. */
export function peerList(report: ShownReport, options: PeerListOptions): TemplateResult {
  const { extra = nothing, saves = NO_SAVES, ...fieldOptions } = options;
  const rowOptions: RowOptions = { ...fieldOptions, isOnline: report.isOnline, saves };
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

/** One row: a button over the whole row that opens the sheet of the peer. The status goes under the name when both do not fit. */
function peerRow(peer: Peer, options: RowOptions): TemplateResult {
  const reach = reachOf(peer.link, { isOnline: options.isOnline });
  const name = peerName(peer, { friends: options.friends });
  // Only an own computer says what it has left: by its identity, which is its peer's id.
  const saves = peer.isOwnComputer === true ? options.saves.get(peer.id) : undefined;
  const status = statusWords(reach, { speed: options.speeds.get(peer.id), saves });
  const badge =
    peer.isOwnComputer === true
      ? computerBadge({ size: "ui-avatar-sm", isPhone: peer.isPhone === true })
      : personBadge({ name, identity: peer.id, size: "ui-avatar-sm" });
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
        <span class="text-sm ${statusClass(reach)}">${status}</span>
      </span>
      <span class="shrink-0 text-muted" aria-hidden="true">›</span>
    </button>
  </li>`;
}
