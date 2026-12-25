import { keepOnPhone } from "./device-prefs";

const KID_MODE_KEY = "justus:kid-mode";
const HELD_INVITE_KEY = "justus:held-invite";

function readChoice(key: string): string | undefined {
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

function writeChoice(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // storage unavailable: the phone's own file still has the choice
  }
}

/** Whether Kid mode was still on when the app last closed. */
export function readKidMode(): boolean {
  return readChoice(KID_MODE_KEY) === "on";
}

/** Keeps Kid mode for this page only; the phone's file is the caller's to write. */
export function writeKidModeInPage(value: "on" | "off"): void {
  writeChoice(KID_MODE_KEY, value);
}

/** Kid mode is over, on this page and at the next start. */
export function forgetKidMode(): void {
  writeKidModeInPage("off");
  keepOnPhone({ key: "kid-mode", value: "off" });
}

/** Keeps an invite link until Kid mode is off, also when the app closes meanwhile. The newest one wins. */
export function holdInvite(link: string): void {
  writeChoice(HELD_INVITE_KEY, link);
  keepOnPhone({ key: "held-invite", value: link });
}

/** The invite link that waited, which then waits no more. */
export function takeHeldInvite(): string | undefined {
  const link = readChoice(HELD_INVITE_KEY);
  if (link === undefined || link === "") return undefined;
  holdInvite("");
  return link;
}
