import { describe, expect, test } from "vite-plus/test";
import { copy } from "../copy/copy";
import { INTRO_CARDS } from "./intro-cards";

describe("intro cards", () => {
  test("titles", () => {
    expect(INTRO_CARDS.map((c) => c.title)).toEqual([
      "Only your friends get your photos",
      "There are no accounts",
      "You decide who joins",
    ]);
  });

  test("first card body is exactly the approved line", () => {
    expect(INTRO_CARDS[0]?.body).toBe(
      "Photos go from your phone to theirs. Nobody else gets a copy, not even us. No account needed.",
    );
  });

  test("first card body is the catalogue line intro_cards.your_photos_go_straight_from", () => {
    expect(INTRO_CARDS[0]?.body).toBe(copy("intro_cards.your_photos_go_straight_from"));
  });

  test("second card says that only the ID identifies you", () => {
    expect(INTRO_CARDS[1]?.body).toBe(
      "You can pick any name you want. The only thing that identifies you is your ID: six randomly chosen words.",
    );
  });

  test("third card body is exactly the approved line", () => {
    expect(INTRO_CARDS[2]?.body).toBe(
      "Send an invite link. Nobody sees a photo until you accept them. Photos only arrive when you both have Justus open.",
    );
  });

  test("third card promises no per-photo choice, which a Viewer does not get", () => {
    expect(INTRO_CARDS[2]?.body as string).not.toContain("photos you pick");
  });

  test("bodies are plain strings that avoid stale claims", () => {
    for (const card of INTRO_CARDS) {
      expect(typeof card.body).toBe("string");
      expect(card.body as string).not.toContain("Anyone with the link");
      expect(card.body as string).not.toContain("online");
    }
  });
});
