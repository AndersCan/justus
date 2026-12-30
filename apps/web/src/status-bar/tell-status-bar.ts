/**
 * Tells the Android app whether what is behind the status bar is dark, so the clock and battery can be read there,
 * and the theme chosen in Settings, so its own screens and its start screen have it too.
 * The page alone knows: it follows the theme chosen in Settings, and the photo viewer is black in every theme.
 */
import { type CoreError, ErrorCode } from "@ekrooh/bare/core";
import type { StatusBarArgs } from "@justus/core";
import { gateway } from "../gateway";
import { lightboxActor } from "../machines/lightbox-machine";
import { isStoreApp } from "../utils/is-store-app";
import { shownTheme, type Theme } from "../utils/theme";

export interface PageLook {
  theme: Theme;
  /** What `prefers-color-scheme` answers, which only Auto follows. */
  isDarkPreferred: boolean;
  isViewerOpen: boolean;
}

/**
 * - Dark, or Auto where dark is preferred -> dark
 * - Light, or Auto where light is preferred -> not dark
 * - the photo viewer -> dark on every page
 * An open sheet changes nothing: it dims a light page to a grey on which dark icons still read best.
 */
export function statusBarFor(look: PageLook): StatusBarArgs {
  const { theme, isDarkPreferred, isViewerOpen } = look;
  const isPageDark = theme === "system" ? isDarkPreferred : theme === "dark";
  return { isDark: isPageDark || isViewerOpen, theme };
}

type TellPhone = (args: StatusBarArgs) => Promise<CoreError | undefined>;

interface CreateStatusBarTellerOptions {
  /** Wait before a value that did not arrive is tried again. */
  retryMs?: number;
}

interface SendOptions {
  retries: number;
}

interface TellOptions {
  retries: number;
}

/** A value that did not arrive is tried again this often, this many times, while it is still the current one. */
const RETRY_MS = 2000;
const MAX_RETRIES = 3;

/**
 * Tells the phone, one call after the other.
 * - the first value -> sent, also a light one: a page that loads again can find the phone on an old value
 * - the same value again -> not sent
 * - a value that did not arrive -> tried again later, while it is still the current one
 * - a phone that does not know the message -> not told again
 */
export function createStatusBarTeller(
  tellPhone: TellPhone,
  options: CreateStatusBarTellerOptions = {},
): (args: StatusBarArgs) => void {
  const retryMs = options.retryMs ?? RETRY_MS;
  let told: StatusBarArgs | undefined;
  let isKnown = true;
  let calls = Promise.resolve();
  function send(args: StatusBarArgs, sendOptions: SendOptions): void {
    told = args;
    calls = calls.then(() => tell(args, { retries: sendOptions.retries }));
  }
  async function tell(args: StatusBarArgs, tellOptions: TellOptions): Promise<void> {
    if (!isKnown) return;
    // a call that rejects is not sent; the chain goes on with the next value
    const answer = await tellPhone(args).then(
      (error) => ({ isSent: error === undefined, error }),
      () => ({ isSent: false, error: undefined }),
    );
    if (answer.error?.code === ErrorCode.UNSUPPORTED_CAPABILITY) isKnown = false;
    if (answer.isSent || told !== args) return;
    // still the current value and not sent: forget it, so the same value is sent again
    told = undefined;
    if (!isKnown || tellOptions.retries >= MAX_RETRIES) return;
    setTimeout(() => {
      if (told === undefined && isKnown) send(args, { retries: tellOptions.retries + 1 });
    }, retryMs);
  }
  return (args) => {
    if (told?.isDark === args.isDark && told.theme === args.theme) return;
    send(args, { retries: 0 });
  };
}

/** Follows the theme and the photo viewer, from now on. In the phone apps only. */
export function startTellingStatusBar(): void {
  if (!isStoreApp()) return;
  const page = document.documentElement;
  const darkPreferred = window.matchMedia("(prefers-color-scheme: dark)");
  const tell = createStatusBarTeller(async (args) => {
    const [error] = await gateway.share.statusBar(args);
    return error ?? undefined;
  });
  function look(): void {
    tell(
      statusBarFor({
        theme: shownTheme(),
        isDarkPreferred: darkPreferred.matches,
        isViewerOpen: lightboxActor.snapshot().context.photo !== undefined,
      }),
    );
  }
  new MutationObserver(look).observe(page, { attributeFilter: ["data-theme"] });
  darkPreferred.addEventListener("change", look);
  lightboxActor.on("change", { fn: look });
  look();
}
