import type { Either } from "@ekrooh/bare/core";
import { NETWORK_CHANGED_EVENT, type NetworkStatus } from "@justus/core";

export interface TellNetworkOptions {
  /** `phone`: the page runs inside the Android or iOS app, which can read the connection. */
  shell: "phone" | "browser";
  /** Asks the phone what connection it is on. */
  read: () => Promise<Either<unknown, NetworkStatus>>;
  /** Tells the backend, which cannot see the connection. */
  tell: (status: NetworkStatus) => unknown;
  /** Receives the page's network change events. */
  page: Pick<EventTarget, "addEventListener" | "removeEventListener">;
  /** Receives `visibilitychange`, which is fired on the document, and says whether it is on screen. */
  document: Pick<Document, "visibilityState"> &
    Pick<EventTarget, "addEventListener" | "removeEventListener">;
}

/**
 * Keeps the backend told whether this phone is on mobile data. A browser is never on
 * mobile data. A phone is asked when the page loads and each time it comes back on
 * screen. A failed ask with nothing known yet is assumed to be mobile data, the careful
 * side. A change the phone reports wins over any ask under way. Returns a function that
 * stops listening.
 */
export function startTellingNetwork(options: TellNetworkOptions): () => void {
  const { shell, read, tell, page, document } = options;
  if (shell === "browser") {
    tell({ mobileData: false });
    return () => {};
  }
  let known = false;
  let stopped = false;
  // Each ask and each change takes the next number; only an answer holding the latest one counts.
  let latest = 0;
  function onChanged(event: Event) {
    const status = "detail" in event ? parseNetwork(event.detail) : undefined;
    if (status && !stopped) {
      latest += 1;
      known = true;
      tell(status);
    }
  }
  function onVisibilityChange() {
    if (document.visibilityState === "visible") {
      ask();
    }
  }
  function ask() {
    latest += 1;
    const asked = latest;
    function answer(status: NetworkStatus | undefined) {
      if (stopped || asked !== latest) {
        return;
      }
      if (status) {
        known = true;
        tell(status);
      } else if (!known) {
        known = true;
        tell({ mobileData: true });
      }
    }
    read().then(
      ([, result]) => answer(result ?? undefined),
      () => answer(undefined),
    );
  }
  page.addEventListener(NETWORK_CHANGED_EVENT, onChanged);
  document.addEventListener("visibilitychange", onVisibilityChange);
  ask();
  return () => {
    stopped = true;
    page.removeEventListener(NETWORK_CHANGED_EVENT, onChanged);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };
}

function parseNetwork(detail: unknown): NetworkStatus | undefined {
  if (!(detail instanceof Object)) {
    return undefined;
  }
  const { mobileData } = Object.fromEntries(Object.entries(detail));
  return typeof mobileData === "boolean" ? { mobileData } : undefined;
}
