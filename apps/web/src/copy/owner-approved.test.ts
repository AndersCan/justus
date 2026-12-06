import { describe, expect, it } from "vite-plus/test";
import en from "./en.json";

/**
 * The five strings the owner decided in sandbox#726. Pinned here so an edit to en.json
 * that drops the approval or changes the owner's words fails a test.
 */
const OWNER_APPROVED: Record<string, { text: string; status: string }> = {
  "onboarding.couldn_t_turn_on_app": {
    text: "Couldn't turn on App lock. Try again in Settings.",
    status: "approved",
  },
  "onboarding.enter_a_name_to_continue": { text: "Type a name to continue.", status: "approved" },
  "intro_cards.no_server_in_the_middle": {
    text: "Only your friends get your photos",
    status: "approved",
  },
  "intro_cards.your_photos_go_straight_from": {
    text: "Photos go from your phone to theirs. Nobody else gets a copy, not even us. No account needed.",
    status: "approved",
  },
  "intro_cards.you_decide_who_joins": { text: "You decide who joins", status: "approved" },
};

describe("owner-approved copy", () => {
  it("the five decided ids are approved with the owner's text", () => {
    const catalogue: Record<string, { text: string; status: string }> = en;
    const actual = Object.fromEntries(
      Object.keys(OWNER_APPROVED).map((id) => [
        id,
        { text: catalogue[id]?.text, status: catalogue[id]?.status },
      ]),
    );
    expect(actual).toEqual(OWNER_APPROVED);
  });
});
