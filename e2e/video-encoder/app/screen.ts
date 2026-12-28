import type { Locator, Page } from "@playwright/test";

const APP = "http://127.0.0.1:8097";

/** The app as someone sees it who has been here before. */
export const seenApp = {
  baseURL: APP,
  // A saved video starts by itself without sound. With less motion it waits for the press these tests make.
  contextOptions: { reducedMotion: "reduce" as const },
  storageState: {
    cookies: [],
    origins: [
      {
        origin: APP,
        localStorage: [
          { name: "justus:welcome-seen", value: "1" },
          { name: "justus:terms-accepted", value: "1" },
        ],
      },
    ],
  },
};

export interface NamedVideo {
  name: string;
}

/** The row of a video that is being added, or that has ended. */
export function rowOf(page: Page, options: NamedVideo): Locator {
  return page.getByRole("listitem").filter({ hasText: options.name });
}

/** The video in the album. */
export function tileOf(page: Page, options: NamedVideo): Locator {
  return page.locator(`[aria-label^="View video ${options.name},"]`);
}
