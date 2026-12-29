import type { AskSummary, FolderSummary, JoinRequest, OfferSummary } from "@justus/core";
import { watch } from "@mantaq/lit";
import { html, nothing } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import { copy, t } from "../copy/copy";
import { folders, foldersActor, foldersViewModel } from "../machines/folders-machine";
import { friendsActor } from "../machines/friends-machine";
import { people } from "../machines/people-machine";
import { requestsActor } from "../machines/requests-machine";
import { requestRowOf } from "../utils/people";
import { askRow, joinBox, offerKey, offerRow } from "./albums";
import { avatarBadge } from "./avatar";
import { errorBanner } from "./error-banner";
import { requestLineText } from "./gallery";
import { gridMotion } from "./grid-motion";
import { type ComputerOwner, ownerLine } from "./own-computers/computer-code-part";
import { unlessSomebodys } from "./own-computers/unless-somebodys";
import { refreshButton } from "./pull-to-refresh";

type FoldersView = ReturnType<typeof foldersViewModel>;

/** Renders `view` with the number of things waiting for this person: join requests to answer plus friends' invites to join. */
export function waitingForYou<T>(view: (waiting: number) => T) {
  return watch(requestsActor, (q) =>
    watch(foldersActor, (f) =>
      view(q.context.requests.length + unanswered(f.context.offers).length),
    ),
  );
}

function requestKey(request: JoinRequest) {
  return `${request.folderId}|${request.requesterKey}`;
}

interface RequestRowOptions {
  albums: readonly FolderSummary[];
}

/** Someone who wants to join an album of yours: opens that album's People page, where they are answered. */
function requestRow(request: JoinRequest, options: RequestRowOptions) {
  return watch(friendsActor, (f) => {
    const row = requestRowOf(request, f.context.friends);
    const badge = row.clash === undefined ? avatarBadge(row.name) : nothing;
    const album = options.albums.find((known) => known.id === request.folderId)?.name ?? "";
    return html`<a
      class="ui-card ui-focus flex min-h-13 items-center gap-3 p-4 text-fg"
      href="/sharing/${encodeURIComponent(request.folderId)}"
      data-request-row
    >
      ${badge}
      <span class="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <span class="block text-lg font-medium">${requestLineText(row, 1)}</span>
        <span class="mt-0.5 block text-xs text-muted">${album}</span>
      </span>
      <span class="shrink-0 text-muted" aria-hidden="true">›</span>
    </a>`;
  });
}

function requestItem(request: JoinRequest, options: RequestRowOptions) {
  const motionKey = "request:" + requestKey(request);
  return html`<li data-motion-key=${motionKey}>${requestRow(request, options)}</li>`;
}

interface WaitingSection {
  requests: readonly JoinRequest[];
  view: FoldersView;
}

/** The invites you did not say Join to yet. */
function unanswered(offers: readonly OfferSummary[]) {
  return offers.filter(({ asked }) => asked !== true);
}

/** What only you can answer: friends' invites to join, then who wants to join your albums, oldest first. */
function waitingSection(options: WaitingSection) {
  const { requests, view } = options;
  const invites = unanswered(view.offers);
  if (requests.length === 0 && invites.length === 0) return nothing;
  const albums = [...view.folders, ...view.archived];
  const oldestFirst = requests.toSorted((a, b) => a.requestedAt - b.requestedAt);
  return html`<section data-motion-key="section:waiting" aria-labelledby="waiting-for-you">
    <h2 class="ui-label mb-2" id="waiting-for-you">${t("sharing.waiting_for_you")}</h2>
    <ul class="space-y-3">
      ${repeat(invites, offerKey, offerRow)}
      ${repeat(oldestFirst, requestKey, (request) => requestItem(request, { albums }))}
    </ul>
  </section>`;
}

/** Requests with news or still waiting. One whose dead link you were told about and closed is done. */
function openAsks(asks: readonly AskSummary[]) {
  return asks.filter((ask) => ask.status !== "linkOff" || !ask.closed);
}

interface AskedSectionOptions {
  offers: readonly OfferSummary[];
}

/** Every album you want to join that is not yours yet, answered or not. */
function askedSection(asks: readonly AskSummary[], options: AskedSectionOptions) {
  const invites = options.offers.filter(({ asked }) => asked === true);
  if (asks.length + invites.length === 0) return nothing;
  return html`<section data-motion-key="section:asked" aria-labelledby="asked-to-join">
    <h2 class="ui-label mb-2" id="asked-to-join">${t("albums.waiting_to_join")}</h2>
    <ul class="space-y-3">
      ${repeat(invites, offerKey, offerRow)} ${repeat(asks, (ask) => ask.code, askRow)}
    </ul>
  </section>`;
}

/** Requests that ended without an answer, as their link stopped working: nobody has to wait for them. */
function deadSection(asks: readonly AskSummary[]) {
  if (asks.length === 0) return nothing;
  return html`<section data-motion-key="section:dead" aria-labelledby="couldn-t-join">
    <h2 class="ui-label mb-2" id="couldn-t-join">${t("albums.couldn_t_join")}</h2>
    <ul class="space-y-3">
      ${repeat(asks, (ask) => ask.code, askRow)}
    </ul>
  </section>`;
}

function inviteRow(album: FolderSummary) {
  return html`<li>
    <a
      class="ui-focus flex min-h-13 items-center gap-3 py-3 text-fg"
      href="/sharing/${encodeURIComponent(album.id)}"
      data-invite-album
      @click=${people.openToInvite}
    >
      <span class="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">${album.name}</span>
      <span class="shrink-0 text-muted" aria-hidden="true">›</span>
    </a>
  </li>`;
}

/** The albums this person is Admin of: a tap opens the album's People page with the invite sheet on it. */
function inviteSection(albums: readonly FolderSummary[]) {
  const own = albums.filter((album) => album.role === "creator" && album.invite !== undefined);
  if (own.length === 0) return nothing;
  return html`<section data-motion-key="section:invite" aria-labelledby="invite-to-your-album">
    <h2 id="invite-to-your-album" class="ui-label mb-2">${t("sharing.invite_to_your_album")}</h2>
    <ul class="ui-card divide-y divide-line px-4">
      ${repeat(own, (album) => album.id, inviteRow)}
    </ul>
  </section>`;
}

/** The albums could not be read: what went wrong, with Try again or Reload. */
function albumsError(view: FoldersView) {
  const canRetry = view.state === "couldNotLoadAlbums" && !view.fatal;
  const retry = canRetry ? () => folders.retry() : undefined;
  const reload = view.fatal ? () => window.location.reload() : undefined;
  return errorBanner(view.error, {
    whatFailed: copy("error.couldn_t_load_your_albums"),
    onRetry: retry,
    onReload: reload,
  });
}

function joinSection() {
  return html`<h2 class="ui-label mb-2">${t("sharing.join_an_album")}</h2>
    <div class="ui-card p-4">${joinBox()}</div>`;
}

function whoseComputer(owner: ComputerOwner) {
  return html`<p class="text-sm text-fg">${ownerLine(owner)}</p>`;
}

function sharingSections(options: WaitingSection) {
  const { requests, view } = options;
  const asks = openAsks(view.asks);
  const dead = asks.filter(({ status }) => status === "linkOff");
  const open = asks.filter(({ status }) => status !== "linkOff");
  const keys = [
    ...view.offers.map((offer) => "invite:" + offerKey(offer)),
    ...requests.map((request) => "request:" + requestKey(request)),
    ...asks.map((ask) => "ask:" + ask.code),
  ];
  const isLoading = view.state === "albumsNotLoaded" || view.state === "loadingAlbums";
  const settle = isLoading ? "loading" : "sharing";
  return html`<div class="space-y-6" ${gridMotion({ keys, settle })}>
    ${albumsError(view)} ${waitingSection(options)} ${askedSection(open, view)}
    ${deadSection(dead)}
    ${inviteSection(view.folders)}
    <section data-motion-key="section:join">${unlessSomebodys(joinSection, { instead: whoseComputer })}</section>
  </div>`;
}

/** Sharing: who waits for your answer, the albums you want to join, your albums to invite people to, and joining with an invite link. */
export function sharingView() {
  return html`
    <div class="max-w-2xl space-y-6">
      <div class="flex items-center justify-between gap-3">
        <h1
          class="text-2xl font-semibold tracking-tight text-fg outline-none"
          tabindex="-1"
          data-sharing-title
        >
          ${t("sharing.sharing_2")}
        </h1>
        <div class="-my-1.5">${refreshButton({ disabled: false })}</div>
      </div>
      ${watch(foldersActor, (f) =>
        watch(requestsActor, (q) =>
          sharingSections({ requests: q.context.requests, view: foldersViewModel(f) }),
        ),
      )}
    </div>
  `;
}
