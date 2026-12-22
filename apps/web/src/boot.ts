import { gateway } from "./gateway";
import { isAppStart } from "./utils/app-start";
import { connectDevicePrefs, loadDevicePrefs } from "./utils/device-prefs";
import { applyTheme, readTheme } from "./utils/theme";

/**
 * The page's entry. The app reads this phone's choices while its modules load, so `main.ts` is
 * imported only once they are in `localStorage`.
 */

/** The app starts without the saved choices after this long. */
const PREFS_WAIT_MS = 2_000;

/** An invite the host sends before the app listens is left where a cold-start invite is. */
function holdInvite(event: Event) {
  if (event instanceof CustomEvent && typeof event.detail === "string") {
    Object.assign(window, { __justusInvite: event.detail });
  }
}

async function loadSavedChoices() {
  await loadDevicePrefs({
    read: async () => (await gateway.prefs.read())[1]?.values,
    storage: localStorage,
    waitMs: PREFS_WAIT_MS,
  });
  applyTheme(readTheme());
}

async function boot() {
  connectDevicePrefs((change) => void gateway.prefs.write(change));
  window.addEventListener("justus:invite", holdInvite);
  if (isAppStart(location.pathname)) {
    await loadSavedChoices().catch((cause: unknown) => {
      console.error(`[justus] saved choices not loaded: ${String(cause)}`);
    });
  }
  await import("./main");
  window.removeEventListener("justus:invite", holdInvite);
}

void boot();
