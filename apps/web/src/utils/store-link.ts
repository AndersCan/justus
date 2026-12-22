/** The Justus page in each store, for a phone whose Justus is too old. */
export const PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=no.cankode.justus";
export const APP_STORE_URL = "https://apps.apple.com/app/id6849627255";

/** What storeUrlFor reads from the phone: its user agent and touch points. */
export interface StoreEnv {
  userAgent: string;
  maxTouchPoints: number;
}

/**
 * The store page for the phone these values came from, or undefined when it is
 * neither Android nor iOS. Callers read navigator and pass the two values in.
 * iPad webviews report "Macintosh", so touch points tell them apart from a Mac.
 */
export function storeUrlFor(env: StoreEnv): string | undefined {
  const { userAgent, maxTouchPoints } = env;
  if (/Android/.test(userAgent)) return PLAY_STORE_URL;
  if (/iPhone|iPad|iPod/.test(userAgent)) return APP_STORE_URL;
  if (/Macintosh/.test(userAgent) && maxTouchPoints > 1) return APP_STORE_URL;
  return undefined;
}
