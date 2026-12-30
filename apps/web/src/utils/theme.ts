import { keepOnPhone } from "./device-prefs";

export type Theme = "system" | "light" | "dark";

const STORAGE_KEY = "justus:theme";

export function readTheme(): Theme {
  try {
    const value = typeof localStorage === "undefined" ? null : localStorage.getItem(STORAGE_KEY);
    return value === "light" || value === "dark" ? value : "system";
  } catch {
    return "system";
  }
}

/** Persist (best-effort) and apply the theme to <html data-theme>. "system"
 * removes the attribute so `prefers-color-scheme` decides. */
export function writeTheme(theme: Theme): void {
  try {
    if (typeof localStorage !== "undefined") {
      if (theme === "system") localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, theme);
    }
  } catch {
    // storage unavailable — the phone's file below still has the choice
  }
  keepOnPhone({ key: "theme", value: theme });
  applyTheme(theme);
}

/** The theme on `<html data-theme>`, where Auto has none. */
export function shownTheme(): Theme {
  const { theme } = document.documentElement.dataset;
  return theme === "light" || theme === "dark" ? theme : "system";
}

/** Shows the theme on <html data-theme> without saving it. */
export function applyTheme(theme: Theme): void {
  if (typeof document === "undefined") return;
  if (theme === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}
