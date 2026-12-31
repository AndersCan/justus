import { html, nothing, render } from "lit-html";
import { cache } from "lit-html/directives/cache.js";
import { unsafeSVG } from "lit-html/directives/unsafe-svg.js";
import { watch } from "@mantaq/lit";
import "uno.css";
import { gateway, transport } from "./gateway";
import { handleMessage } from "./handle-message";
import { folders } from "./machines/folders-machine";
import { gallery, galleryActor, samePhoto } from "./machines/gallery-machine";
import { keepHeldDeclines } from "./machines/held-declines/held-declines";
import { keepHeldRemoves } from "./machines/held-removes";
import { keepFieldInView } from "./keyboard/field-in-view";
import { toast } from "./views/toast";
import { lightboxActor } from "./machines/lightbox-machine";
import { onboardingActor, onboardingViewModel, showsAppNav } from "./machines/onboarding-machine";
import { readPhotosWhenAddEnds } from "./machines/paced-reload";
import { photoAddActor, wirePhotoAddToGallery } from "./machines/photo-add-machine";
import { requests, requestsActor } from "./machines/requests-machine";
import { syncActor, sync } from "./machines/sync-machine";
import { peersBehindLine, updateBanner, updateLines, updateStoreUrl } from "./views/notices";
import { storeUrlFor } from "./utils/store-link";
import {
  currentPage,
  onPageChange,
  open,
  pathFor,
  routerActor,
  type AppPage,
} from "./machines/router-machine";
import { sharedPhotos } from "./machines/shared-photos-machine";
import { copyPhotosSheet } from "./views/copy-photos-sheet";
import { sharedPhotosSheet } from "./views/share-to-album";
import { albumGridView, emptyState, galleryView } from "./views/gallery";
import { lightboxView } from "./views/lightbox";
import { albumView } from "./views/album";
import "./views/album-transition.css";
import "./views/page-transition.css";
import "./views/tab-slide.css";
import "./views/lightbox.css";
import "./views/ask-toast";
import { sharingView, waitingForYou } from "./views/sharing";
import { settingsView } from "./views/settings";
import { askWhilePeersShow } from "./machines/peers/peers";
import { peerSheet, peersView } from "./views/peers/peers-view";
import { readStorageOnOpen, storageView } from "./views/storage";
import { comparePhotoView, releaseOnLeave } from "./views/compare-photo";
import { logsPage } from "./views/logs";
import { homeComputersView } from "./views/home-computers";
import { helpView } from "./views/help";
import { presenceClockActor, wirePresenceClockToPage } from "./machines/presence-clock-machine";
import { heldStore } from "./utils/held-store";
import { reachHintOf } from "./utils/reach-hint";
import {
  endWelcomeWithAlbums,
  hasSeenWelcome,
  readLockForOnboarding,
  readOwnWordsForOnboarding,
  welcomeView,
} from "./views/welcome";
import { afterTerms, navAllowedByTerms, termsView } from "./views/terms";
import { pictures } from "./machines/pictures-machine";
import { prefsActor } from "./machines/prefs-machine";
import { isKidModeOn } from "./machines/kid-mode-machine";
import { kidModeActor } from "./kid-mode/kid-mode";
import { invitesNow, startKidMode } from "./kid-mode/start-kid-mode";
import { joinSheet, listenForHostInvites } from "./views/invite";
import { listenForSharedPhotos } from "./views/shared-in";
import { startWebLogCapture } from "./log-capture";
import { wordmark } from "./views/wordmark";
import { statusRegion } from "./views/announce";
import { NAV_ORDER, type NavRoute, sectionOf } from "./views/nav-section";
import { pullSpinner, startPullToRefresh } from "./views/pull-to-refresh";
import { startPresenceAnnouncements } from "./views/presence-changes";
import { isAppStart } from "./utils/app-start";
import { reloadAfterFailedStart } from "./connection/reload-after-failed-start";
import { friendLinkFromAddress } from "./utils/friend-link";
import { inviteLinkFromAddress } from "./utils/invite-link";
import { openLinkFromOutside, startFriendLinks } from "./machines/friend-link/friend-links";
import { friendLinkSheets } from "./views/friend-link-sheet";
import { startOwnComputers } from "./machines/own-computer/own-computers";
import { startDeletedPhotos } from "./machines/deleted-photos/deleted-photos";
import { computerLinkFromAddress } from "./utils/computer-link";
import { addComputerSheet } from "./views/own-computers/add-computer-sheet";
import { computerSheet } from "./views/own-computers/computer-sheet";
import { newPhoneSheet } from "./views/own-computers/new-phone-sheet";
import {
  hiddenWhenStopped,
  isStopped,
  newPhoneQuestionSheet,
  phonePlaceNotice,
  unlessStopped,
} from "./views/own-computers/phone-place";
import { phonePlaceActor, startNewPhones } from "./machines/own-computer/new-phones";
import { join } from "./machines/sharing/join-request";
import { startAddVideo } from "./add-video/start-add-video";
import { useAddVideo } from "./add-video/current-add-video";
import { inNativeShell } from "./views/photo-picker";
import { followVideoRows } from "./views/video-add-changes";
import { readShownFormats } from "./utils/shown-formats";
import { startTellingNetwork } from "./network/tell-network";
import { networkSeen } from "./network/this-network";
import { startKeepingPhotosIn } from "./sharing-off/keep-photos-in";
import { startTellingStatusBar } from "./status-bar/tell-status-bar";
import { landOnLastAlbum } from "./views/landing";

import { copy, t } from "./copy/copy";
// The Android/iOS shells serve the app from a path ending in index.html —
// normalize to Albums so first load never lands on "Not found".
const appStart = isAppStart(window.location.pathname);
if (appStart) {
  open("/albums", { replace: true });
}

startKidMode({ openInvite: openLinkFromOutside });
// First run: show the "no servers" welcome screen once per install.
const addressInvite = invitesNow(
  friendLinkFromAddress(location) ??
    computerLinkFromAddress(location) ??
    inviteLinkFromAddress(location.pathname, location.search),
);
if (!hasSeenWelcome()) {
  join.welcomeStarted();
  open("/welcome", { replace: true });
  void readLockForOnboarding();
  void readOwnWordsForOnboarding();
} else if (addressInvite !== undefined) {
  open("/join", { replace: true }); // the invite leaves the address bar; a reload does not re-ask
}

// Capture web-layer diagnostics (console + page errors) into the shared log
// timeline. Skips itself on the mock transport; on unload we drain the last
// sub-interval batch so it isn't lost (issue #14).
const webLogCapture = startWebLogCapture();
if (webLogCapture) {
  window.addEventListener("pagehide", () => webLogCapture.flush());
}

transport.subscribe((message) => {
  handleMessage(message);
});
transport.subscribe(
  reloadAfterFailedStart({
    storage: sessionStorage,
    now: Date.now,
    reload: () => window.location.reload(),
  }),
);

listenForHostInvites(addressInvite);
sharedPhotos.pageShown(currentPage()?.route === "welcome");
onPageChange((page) => sharedPhotos.pageShown(page?.route === "welcome"));
listenForSharedPhotos((batches) => sharedPhotos.listed(batches));
landOnLastAlbum({ appStart });
// A delete held in its Undo window when the page reloaded is sent on this load.
keepHeldRemoves(galleryActor, {
  store: sessionStorage,
  onNotDeleted: (held) => {
    const name = galleryActor.snapshot().context.photos.find((p) => samePhoto(p, held))?.name;
    toast(copy("lightbox.couldn_t_delete_try_again", { name: name ?? held.id }));
  },
});
void readShownFormats().then((formats) => gateway.setShownFormats(formats));
gallery.load();
sync.refresh();
folders.refresh();
// A No tapped before the reload or before the app closed is sent on this load, once the inbox has loaded.
keepHeldDeclines(requestsActor, {
  store: heldStore({ key: "held-declines", storage: localStorage }),
  send: (request) => requests.sendDecline(request.folderId, request.requesterKey),
});
requests.refresh();
startFriendLinks();
startOwnComputers();
startNewPhones({ showAlbums: endWelcomeWithAlbums });
startDeletedPhotos();
void pictures.load();

// Small shared animations for confirm sheets, toasts and new log lines (respects reduced
// motion). Injected once; lit-html only plays them on element insert.
const motionStyle = document.createElement("style");
motionStyle.textContent = `
  @keyframes justus-rise { from { opacity: 0; transform: translateY(14px) scale(.98); } }
  @keyframes justus-fade { from { opacity: 0; } }
  .justus-sheet { animation: justus-rise 260ms cubic-bezier(.22,1,.36,1); }
  .justus-toast { animation: justus-rise 240ms cubic-bezier(.22,1,.36,1); }
  .justus-log-line { animation: justus-fade 200ms ease-out; }
  .justus-holders-text { animation: justus-fade 180ms ease-out; }
  @media (prefers-reduced-motion: reduce) {
    .justus-sheet, .justus-toast, .justus-log-line, .justus-holders-text { animation: none; }
  }
`;
document.head.appendChild(motionStyle);

const renderRoot = document.getElementById("render-root");

const icon = (paths: string) =>
  html`<svg
    width="22"
    height="22"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    ${unsafeSVG(paths)}
  </svg>`;

/** `opens` is the page a tap leads to, `route` the section it lights up for. */
const NAV_ITEMS: Record<
  NavRoute,
  { opens: "photoAlbums" | "sharing" | "peers" | "settings"; label: string; paths: string }
> = {
  gallery: {
    opens: "photoAlbums",
    label: copy("app.photos"),
    paths:
      '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="1.8"/><path d="m21 15-5-5L5 21"/>',
  },
  sharing: {
    opens: "sharing",
    label: copy("app.sharing"),
    paths:
      '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M16 5.2a3.2 3.2 0 0 1 0 5.6M18 14.4c1.8.8 3 2.7 3 5.6"/>',
  },
  peers: {
    opens: "peers",
    label: copy("app.peers"),
    paths:
      '<circle cx="12" cy="12" r="2.6"/><circle cx="4.5" cy="6" r="1.8"/><circle cx="19.5" cy="7" r="1.8"/><circle cx="7" cy="19.5" r="1.8"/><path d="M6 7.2 9.9 10.4M17.9 7.9l-3.6 2.8M8 17.9l2.6-3.6"/>',
  },
  settings: {
    opens: "settings",
    label: copy("app.settings"),
    paths:
      '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/>',
  },
};
const NAV = NAV_ORDER.map((route) => ({ route, ...NAV_ITEMS[route] }));

function navLink(
  page: AppPage | undefined,
  item: (typeof NAV)[number],
  layout: "rail" | "tab",
  waiting: number,
) {
  const section = sectionOf(page);
  const active = section === item.route;
  const badge = item.route === "sharing" && waiting > 0 ? waiting : 0;
  const base =
    layout === "rail"
      ? "ui-focus flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition"
      : "ui-focus flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition";
  const tone = active
    ? layout === "rail"
      ? "bg-accent-soft text-accent"
      : "text-accent"
    : layout === "rail"
      ? "text-muted hover:bg-subtle hover:text-fg"
      : "text-muted";
  const badgeDot =
    badge > 0
      ? html`<span
          class="absolute -right-2 -top-1 rounded-full bg-accent px-1 text-[10px] font-semibold leading-4 text-on-fill"
          aria-label=${copy("tabs.waiting", { badge })}
          >${badge}</span
        >`
      : nothing;
  return html`<a
    class="${base} ${tone}"
    href="${pathFor(item.opens)}"
    aria-current=${active ? "page" : undefined}
    ><span class="relative inline-flex"
      >${icon(item.paths)}${badgeDot}</span
    ><span>${item.label}</span></a
  >`;
}

function navLinks(page: AppPage | undefined, layout: "rail" | "tab") {
  return watch(kidModeActor, (kid) => {
    if (isKidModeOn(kid)) {
      const kidLinks = NAV.filter(({ route }) => route !== "sharing" && route !== "peers");
      return kidLinks.map((link) => navLink(page, link, layout, 0));
    }
    return waitingForYou((waiting) => NAV.map((item) => navLink(page, item, layout, waiting)));
  });
}

function withAppNav<T>(pick: (shows: boolean, page: AppPage | undefined) => T) {
  return watch(routerActor, (r) =>
    watch(onboardingActor, (o) =>
      watch(prefsActor, (p) =>
        watch(phonePlaceActor, (place) => {
          const isShown = showsAppNav(r.context.page?.route, onboardingViewModel(o, "").state);
          const { termsAccepted } = p.context;
          const shows = navAllowedByTerms({ termsAccepted, shows: isShown && !isStopped(place) });
          return pick(shows, r.context.page);
        }),
      ),
    ),
  );
}

function mainContent() {
  return watch(prefsActor, (p) =>
    p.context.termsAccepted === 1
      ? unlessStopped(() => watch(routerActor, (s) => cache(routeView(s.context.page))))
      : termsView(),
  );
}

function sideRail(page: AppPage | undefined) {
  return html`<aside
    class="fixed inset-y-0 left-0 z-20 hidden w-[calc(15rem+env(safe-area-inset-left))] flex-col border-r border-line bg-surface pl-[calc(0.75rem+env(safe-area-inset-left))] pr-3 pt-[calc(1.25rem+env(safe-area-inset-top))] pb-5 overflow-y-auto md:flex"
    data-side-rail
  >
    <span class="px-3 pb-5">${wordmark("h-8 w-auto")}</span>
    <nav class="flex flex-col gap-1" aria-label=${copy("app.main")}>${navLinks(page, "rail")}</nav>
  </aside>`;
}

/** The shell's left padding while the side rail shows: the rail's width, past the cut-out. */
function railGap(shows: boolean): string {
  return shows ? "md:pl-[calc(15rem+env(safe-area-inset-left))]" : "";
}

/** Its bottom padding is for the home bar only, so it stays under the on-screen keyboard. Its side padding keeps the tabs clear of a sideways phone's cut-out. */
function bottomTabs(page: AppPage | undefined) {
  return html`<nav
  class="fixed inset-x-0 bottom-0 z-20 flex border-t border-line bg-surface/95 pb-[min(env(safe-area-inset-bottom),3.5rem)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] backdrop-blur md:hidden"
  data-tab-bar
  aria-label=${copy("app.main")}
>
  ${navLinks(page, "tab")}
</nav>`;
}

startPresenceAnnouncements();
wirePresenceClockToPage(presenceClockActor, document);
wirePhotoAddToGallery(photoAddActor, galleryActor);
readPhotosWhenAddEnds();
const addVideo = startAddVideo({
  shell: inNativeShell() ? "phone" : "browser",
  album: { addVideo: gateway.addVideo, cancelAddVideo: gateway.cancelAddVideo },
});
useAddVideo(addVideo);
if (addVideo) followVideoRows(addVideo);
startKeepingPhotosIn();
startTellingStatusBar();
startTellingNetwork({
  shell: inNativeShell() ? "phone" : "browser",
  read: gateway.network.read,
  tell: (status) => {
    networkSeen(status);
    return gateway.setNetwork(status);
  },
  page: window,
});

render(
  html`
    <div
      class="min-h-screen bg-canvas text-fg pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] ${withAppNav(railGap)}"
      data-app-shell
      ?inert=${hiddenWhenStopped(isPhotoOpen)}
    >
      ${withAppNav((shows, page) => (shows ? sideRail(page) : null))}
      <!-- No mobile app bar: the bottom tabs carry navigation. This strip keeps
           scrolled content out from under the status bar, on a phone upright or
           on its side, so it shows at every width. -->
      <div
        class="fixed inset-x-0 top-0 z-10 h-[env(safe-area-inset-top)] bg-canvas"
        aria-hidden="true"
      ></div>
      <main
        class="mx-auto min-h-screen max-w-6xl px-4 pb-[max(7rem,calc(5rem+env(safe-area-inset-bottom)))] pt-[max(1.5rem,calc(env(safe-area-inset-top)+0.75rem))] sm:px-6 md:pb-[calc(2.5rem+env(safe-area-inset-bottom))] md:pt-[calc(1.5rem+env(safe-area-inset-top))]"
        data-pull-page
      >
        ${pullSpinner()}
        ${exceptInKidMode(
          () => html`${watch(
            syncActor,
            (s) =>
              html`${updateBanner(
                updateLines(s.context.status),
                updateStoreUrl(
                  s.context.status,
                  storeUrlFor({
                    userAgent: navigator.userAgent,
                    maxTouchPoints: navigator.maxTouchPoints,
                  }),
                ),
              )}${peersBehindLine(s.context.status)}`,
          )}
        ${reachHint()}
        ${phonePlaceNotice()}`,
        )}
        ${mainContent()}
      </main>
      ${withAppNav((shows, page) => (shows ? bottomTabs(page) : null))}
    </div>
    ${statusRegion()} ${hiddenWhenStopped(lightboxView)}
    ${exceptInKidMode(
      () =>
        html`${afterTerms(() => html`${hiddenWhenStopped(() => html`${joinSheet()} ${sharedPhotosSheet()}`)} ${afterWelcome(() => html`${friendLinkSheets()} ${addComputerSheet()} ${computerSheet()} ${peerSheet()} ${newPhoneQuestionSheet()}`)} ${hiddenWhenStopped(newPhoneSheet)}`)}
        ${hiddenWhenStopped(copyPhotosSheet)}`,
    )}
  `,
  renderRoot!,
);
releaseOnLeave();
keepFieldInView();
readStorageOnOpen();
askWhilePeersShow(document);
const pulledPage = renderRoot?.querySelector<HTMLElement>("[data-pull-page]");
if (pulledPage) startPullToRefresh(pulledPage);

/** The page behind a full photo takes no taps. */
function isPhotoOpen() {
  return watch(lightboxActor, (s) => s.context.photo !== undefined);
}

/** Nobody can be reached for a while. The Peers page says more itself, so not there. */
function reachHint() {
  return watch(presenceClockActor, ({ context }) => {
    const hint = reachHintOf(context);
    if (hint === null) return null;
    return watch(routerActor, (router) =>
      router.context.page?.route === "peers" ? null : reachHintLine(hint),
    );
  });
}

function reachHintLine(hint: string) {
  return html`<p class="mb-4 rounded-xl bg-subtle text-sm text-fg ring-1 ring-trust-amber/40" role="status">
    <a class="ui-focus block px-4 py-3" href="${pathFor("peers")}"
      >${hint} <span class="underline">${t("app.see_why")}</span></a
    >
  </p>`;
}

/** What asks for an answer or leads out of the app waits until Kid mode is off. */
function exceptInKidMode(draw: () => unknown) {
  return watch(kidModeActor, (kid) => (isKidModeOn(kid) ? nothing : draw()));
}

/** A friend link opened before this person's name is saved waits: the other person must read it. */
function afterWelcome(draw: () => unknown) {
  return withAppNav((shows) => (shows ? draw() : nothing));
}

function routeView(page: AppPage | undefined) {
  if (!page) {
    return emptyState(copy("app.we_couldn_t_find_that"), {
      body: nothing,
      actions: html`<a class="ui-btn-primary inline-flex items-center" href="/"
        >${t("gallery.show_photos")}</a
      >`,
    });
  }
  if (page.route === "gallery") return galleryView({ kind: "all" });
  if (page.route === "mine") return galleryView({ kind: "mine" });
  if (page.route === "photoAlbums") return albumGridView();
  if (page.route === "photoAlbum") return galleryView({ kind: "album", id: page.params.id });
  if (page.route === "album") return albumView(page.params.id);
  if (page.route === "sharing" || page.route === "sharingJoin") return sharingView();
  if (page.route === "peers") return exceptInKidMode(peersView);
  if (page.route === "help") return helpView();
  if (page.route === "comparePhoto") return comparePhotoView();
  if (page.route === "logs") return logsPage();
  if (page.route === "storage") return storageView();
  if (page.route === "computers") return homeComputersView();
  if (page.route === "welcome") return welcomeView();
  return settingsView();
}
