import type { Either } from "@ekrooh/bare/core";
import { NETWORK_CHANGED_EVENT, type NetworkStatus } from "@justus/core";

export interface TellNetworkOptions {
  /** `phone`: the page runs inside the Android or iOS app, which can read the connection. */
  shell: "phone" | "browser";
  /** Asks the phone what connection it is on. */
  read: () => Promise<Either<unknown, NetworkStatus>>;
  /** Tells the backend, which cannot see the connection. */
  tell: (status: NetworkStatus) => unknown;
  page: Pick<EventTarget, "addEventListener" | "removeEventListener">;
}

/**
 * Keeps the backend told whether this phone is on mobile data. A browser is never on
 * mobile data. A phone is asked once; when the ask fails, it is assumed to be on mobile
 * data, the careful side. A change the phone reports wins over the answer to the ask.
 * Returns a function that stops listening.
 */
export function startTellingNetwork(options: TellNetworkOptions): () => void {
  const { shell, read, tell, page } = options;
  if (shell === "browser") {
    tell({ mobileData: false });
    return () => {};
  }
  let heard = false;
  let stopped = false;
  function onChanged(event: Event) {
    const status = "detail" in event ? parseNetwork(event.detail) : undefined;
    if (status && !stopped) {
      heard = true;
      tell(status);
    }
  }
  page.addEventListener(NETWORK_CHANGED_EVENT, onChanged);
  read().then(
    ([, result]) => {
      if (!heard && !stopped) {
        tell(result ?? { mobileData: true });
      }
    },
    () => {
      if (!heard && !stopped) {
        tell({ mobileData: true });
      }
    },
  );
  return () => {
    stopped = true;
    page.removeEventListener(NETWORK_CHANGED_EVENT, onChanged);
  };
}

function parseNetwork(detail: unknown): NetworkStatus | undefined {
  if (!(detail instanceof Object)) {
    return undefined;
  }
  const { mobileData } = Object.fromEntries(Object.entries(detail));
  return typeof mobileData === "boolean" ? { mobileData } : undefined;
}
