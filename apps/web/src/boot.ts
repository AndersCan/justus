import { ErrorCode } from "@ekrooh/bare/core";
import type { DevicePrefValues } from "@justus/core";
import { gateway } from "./gateway";
import { isAppStart } from "./utils/app-start";
import { connectDevicePrefs, loadDevicePrefs } from "./utils/device-prefs";
import { writeKidModeInPage } from "./utils/kid-mode-choices";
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

/** How often the choices are asked for while the backend does not answer. */
const READ_TRIES = 12;

async function readSavedChoices() {
  for (let attempt = 1; attempt <= READ_TRIES; attempt += 1) {
    const [failure, saved] = await gateway.prefs.read();
    if (saved) return saved.values;
    if (failure.code !== ErrorCode.TIMEOUT) return undefined;
  }
  return undefined;
}

/** A slow start must not open the whole app to a child: Kid mode goes on as soon as it is known. */
function choicesCameLate(saved: DevicePrefValues) {
  if (saved["kid-mode"] !== "on") return;
  writeKidModeInPage("on");
  void import("./kid-mode/kid-mode").then(({ kidMode }) => kidMode.foundOn());
}

async function loadSavedChoices() {
  await loadDevicePrefs({
    read: readSavedChoices,
    cameLate: choicesCameLate,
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
