import { Actor, event, state, machine } from "@mantaq/core";
import { albumSwap } from "../views/album-transition";
import { tabSlide } from "../views/tab-slide";
import { createPageHold } from "./page-hold";
import { letPageGoForNewPage } from "../still-page/still-page";

/**
 * Which page is on screen. The URL is the source of truth; the machine holds
 * the parsed page so screens can `watch` it.
 */

export const ROUTES = {
  gallery: "/",
  mine: "/mine",
  photoAlbums: "/albums",
  photoAlbum: "/albums/:id",
  sharing: "/sharing",
  sharingJoin: "/join",
  album: "/sharing/:id",
  help: "/help",
  settings: "/settings",
  comparePhoto: "/settings/compare",
  logs: "/settings/log",
  storage: "/settings/storage",
  computers: "/settings/computers",
  welcome: "/welcome",
} as const;

type ParamRoute = "photoAlbum" | "album";
type PlainRoute = Exclude<keyof typeof ROUTES, ParamRoute>;

export type AppPage =
  | { route: PlainRoute; params: Record<string, never> }
  | { route: ParamRoute; params: { id: string } };

function normalize(path: string): string {
  const trimmed = path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
  return trimmed.toLowerCase();
}

/** Matches a pathname (no search or hash) to a page; undefined when no route fits. */
export function parsePath(path: string): AppPage | undefined {
  const clean = path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
  const lower = normalize(path);
  for (const [route, pattern] of Object.entries(ROUTES)) {
    const at = pattern.indexOf("/:");
    if (at === -1) {
      if (lower === pattern) return { route: route as PlainRoute, params: {} };
      continue;
    }
    const prefix = pattern.slice(0, at + 1);
    if (!lower.startsWith(prefix)) continue;
    const raw = clean.slice(prefix.length);
    if (raw === "" || raw.includes("/")) continue;
    try {
      return { route: route as ParamRoute, params: { id: decodeURIComponent(raw) } };
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function pathFor(route: PlainRoute): string {
  return ROUTES[route];
}

type RouterContext = { page: AppPage | undefined };

/** The URL changed (a link, back/forward or `open`). */
const navigated = event("NAVIGATED")<{ page: AppPage | undefined }>();

/** The page in view. */
const showingPage = state("showingPage")();

export const routerMachine = machine("router", {
  create: (options: { page?: AppPage | undefined }) => {
    return Actor({
      inputs: [navigated],
      internal: [],
      outputs: [],
      states: [showingPage],
      initial: showingPage,
      context: { page: options.page } as RouterContext,
      setup: (m) => {
        m.state(showingPage)
          /** A new page replaces the old one; the machine stays where it is. */
          .on(navigated, {
            handler: (e, opts) => {
              opts.context.set({ page: e.payload.page });
              return {};
            },
          });
      },
    });
  },
});

const hasWindow = typeof window !== "undefined";

export const routerActor = routerMachine.create({
  page: parsePath(hasWindow ? location.pathname : "/"),
});

export function currentPage(): AppPage | undefined {
  return routerActor.snapshot().context.page;
}

/** The album's People page is on screen. */
export function isPeoplePage(folderId: string): boolean {
  const page = currentPage();
  return page?.route === "album" && page.params.id === folderId;
}

/** The album is on screen: its photos or its People page. */
export function isAlbumOpen(folderId: string): boolean {
  const page = currentPage();
  const isAlbumPage = page?.route === "album" || page?.route === "photoAlbum";
  return isAlbumPage && page.params.id === folderId;
}

let shownHref = hasWindow ? location.href : "";

function sync(): void {
  // An open photo has its own history entry on its page's address: the page under it stays as it is.
  if (location.href === shownHref) {
    return;
  }
  shownHref = location.href;
  const to = parsePath(location.pathname);
  const from = currentPage();
  // A slide keeps albumSwap's scroll rules: Members opened from Sharing starts at its top.
  function swap(): void {
    albumSwap(from, to, () =>
      routerActor.send(navigated.create({ page: parsePath(location.pathname) })),
    );
  }
  if (!tabSlide(from, to, swap)) swap();
}

/** Held while an open photo or video is stepping its own entry out of history. */
export const pageHold = createPageHold();

interface OpenOptions {
  replace?: boolean;
}

/** Goes to `path`, adding a history entry (or replacing the current one). No-op on the current URL. */
export function open(path: string, options?: OpenOptions): void {
  pageHold.whenFree(() => openNow(path, options));
}

function openNow(path: string, options?: OpenOptions): void {
  if (new URL(path, location.href).href === location.href) return;
  letPageGoForNewPage();
  if (options?.replace) history.replaceState(null, "", path);
  else history.pushState({ from: normalize(location.pathname) }, "", path);
  sync();
}

/** Goes back when the previous entry is `path`, so Back does not return here; otherwise opens it. */
export function backTo(path: string): void {
  pageHold.whenFree(() => {
    const from = (history.state as { from?: string } | null)?.from;
    if (from === normalize(path)) history.back();
    else openNow(path);
  });
}

/** Calls `fn` whenever the page changes. Not called on subscribe. */
export function onPageChange(
  fn: (page: AppPage | undefined, old: AppPage | undefined) => void,
): () => void {
  let last = currentPage();
  return routerActor.on("change", {
    fn: (s) => {
      const page = s.context.page;
      if (page === last) return;
      const old = last;
      last = page;
      fn(page, old);
    },
  });
}

export function ownLink(e: MouseEvent): HTMLAnchorElement | undefined {
  if (e.defaultPrevented || e.button !== 0) return undefined;
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return undefined;
  const link = (e.target as Element | null)?.closest?.("a");
  if (!link || !link.href) return undefined;
  const target = link.getAttribute("target");
  if (target && target !== "_self") return undefined;
  if (link.hasAttribute("download")) return undefined;
  if ((link.getAttribute("rel") ?? "").split(/\s+/).includes("external")) return undefined;
  if (new URL(link.href).origin !== location.origin) return undefined;
  return link;
}

function historyMoved(): void {
  letPageGoForNewPage();
  sync();
}

if (hasWindow) {
  window.addEventListener("popstate", historyMoved);
  window.addEventListener("hashchange", sync);
  document.addEventListener("click", (e) => {
    const link = ownLink(e);
    if (!link) return;
    e.preventDefault();
    open(link.href);
  });
}
