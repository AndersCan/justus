import { isStoreApp } from "./is-store-app";

/** The desktop app hands its page a key to the backend, as the phone apps do. A page in a browser has none. */
export function isDesktopApp(): boolean {
  const { __ekrooh: handed } = window as { __ekrooh?: { bootstrap?: unknown } };
  return typeof handed?.bootstrap === "string" && !isStoreApp();
}
