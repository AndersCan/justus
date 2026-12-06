// @vitest-environment happy-dom
import { render, type TemplateResult } from "lit-html";
import { describe, expect, test } from "vite-plus/test";
import { copy } from "../copy/copy";
import { INTRO_CARDS } from "./intro-cards";

/** The title as the screen shows it: a lit node or a plain string, rendered to text. */
function titleText(title: TemplateResult | string): string {
  const host = document.createElement("div");
  render(title, host);
  return host.textContent ?? "";
}

describe("intro cards", () => {
  test("titles", () => {
    expect(INTRO_CARDS.map((c) => titleText(c.title))).toEqual([
      "Only your friends get your photos",
      "You decide who joins",
    ]);
  });

  test("first card title carries its copy id, so tests find it by id", () => {
    const host = document.createElement("div");
    render(INTRO_CARDS[0]!.title, host);
    expect(
      host.querySelector('[data-copy-id="intro_cards.no_server_in_the_middle"]'),
    ).not.toBeNull();
  });

  test("first card body is the catalogue line intro_cards.your_photos_go_straight_from", () => {
    expect(INTRO_CARDS[0]?.body).toBe(copy("intro_cards.your_photos_go_straight_from"));
  });

  test("first card body is the owner-approved sentence", () => {
    expect(INTRO_CARDS[0]?.body).toBe(
      "Photos go from your phone to theirs. Nobody else gets a copy, not even us. No account needed.",
    );
  });

  test("second card promises no per-photo choice, which a Viewer does not get", () => {
    expect(INTRO_CARDS[1]?.body as string).not.toContain("photos you pick");
  });

  test("bodies are plain strings that avoid stale claims", () => {
    for (const card of INTRO_CARDS) {
      expect(typeof card.body).toBe("string");
      expect(card.body as string).not.toContain("Anyone with the link");
      expect(card.body as string).not.toContain("online");
    }
  });
});
