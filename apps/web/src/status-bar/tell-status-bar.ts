/**
 * Tells the Android app whether what is behind the status bar is dark, so the clock and battery can be read there.
 * The page alone knows: it follows the theme chosen in Settings, and the photo viewer is black in every theme.
 */
import { type CoreError, ErrorCode } from "@ekrooh/bare/core";
import type { StatusBarArgs } from "@justus/core";
import { gateway } from "../gateway";
import { lightboxActor } from "../machines/lightbox-machine";
import { isStoreApp } from "../utils/is-store-app";

export interface PageLook {
  /** `data-theme` on `html`. Missing for Auto. */
  theme: string | undefined;
  /** What `prefers-color-scheme` answers, which only Auto follows. */
  isDarkPreferred: boolean;
  isViewerOpen: boolean;
}

/**
 * - Dark, or Auto where dark is preferred -> both true
 * - Light, or Auto where light is preferred -> both false
 * - the photo viewer over a light page -> `isDark` only
 * An open sheet changes nothing: it dims a light page to a grey on which dark icons still read best.
 */
export function statusBarFor(look: PageLook): StatusBarArgs {
  const { theme, isDarkPreferred, isViewerOpen } = look;
  const isPageDark = theme === undefined ? isDarkPreferred : theme === "dark";
  return { isDark: isPageDark || isViewerOpen, isPageDark };
}

type TellPhone = (args: StatusBarArgs) => Promise<CoreError | undefined>;

/**
 * Tells the phone, one call after the other.
 * - the first value -> sent, also a light one: a page that loads again can find the phone on an old value
 * - the same value again -> not sent
 * - a phone that does not know the message -> not told again
 */
export function createStatusBarTeller(tellPhone: TellPhone): (args: StatusBarArgs) => void {
  let told: StatusBarArgs | undefined;
  let isKnown = true;
  let calls = Promise.resolve();
  async function tell(args: StatusBarArgs): Promise<void> {
    if (!isKnown) return;
    // a call that rejects is not sent; the chain goes on with the next value
    const answer = await tellPhone(args).then(
      (error) => ({ isSent: error === undefined, error }),
      () => ({ isSent: false, error: undefined }),
    );
    if (answer.error?.code === ErrorCode.UNSUPPORTED_CAPABILITY) isKnown = false;
    // a value that did not arrive is sent again when it comes again
    if (!answer.isSent && told === args) told = undefined;
  }
  return (args) => {
    if (told?.isDark === args.isDark && told.isPageDark === args.isPageDark) return;
    told = args;
    calls = calls.then(() => tell(args));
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
        theme: page.dataset.theme,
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
