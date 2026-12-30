import type { DevicePrefValues } from "@justus/core";
import { gateway } from "./gateway";
import { isAppStart } from "./utils/app-start";
import { connectDevicePrefs, loadDevicePrefs } from "./utils/device-prefs";
import { heldCameLate } from "./utils/held-store";
import { writeKidModeInPage } from "./utils/kid-mode-choices";
import { readSavedChoices } from "./utils/read-saved-choices";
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

/**
 * A slow start must not open the whole app to a child: Kid mode goes on as soon as it is known. The theme too: the
 * page has told the Android app Auto by then, which would stay for the next start screen.
 */
function choicesCameLate(saved: DevicePrefValues) {
  heldCameLate(saved, { storage: localStorage });
  void import("./machines/prefs-machine").then(({ prefs }) => prefs.themeCameLate(saved.theme));
  if (saved["kid-mode"] !== "on") return;
  writeKidModeInPage("on");
  void import("./kid-mode/kid-mode").then(({ kidMode }) => kidMode.foundOn());
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function loadSavedChoices() {
  await loadDevicePrefs({
    read: () => readSavedChoices({ read: gateway.prefs.read, wait }),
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
