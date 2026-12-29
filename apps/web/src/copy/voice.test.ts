import { describe, expect, it } from "vite-plus/test";
import en from "./en.json";

/**
 * Keeps the words of docs/voice.md: one word per thing, no filler, and no growth. When a check fails, read
 * the guide first: the usual fix is to cut the line, not to add an exception.
 */

const entries = Object.entries(en as Record<string, { text: string; status: string }>);

/** "let you in": the one text that may keep it (docs/voice.md). Only that id is exempt from this rule. */
const LET_IN = /\blet (you|them|\{\w+\}) in\b/i;
const LET_IN_OK = "invite.ask_to_join_my_justus";

/** Words the guide rules out, with the word to use. */
const INSTEAD: [RegExp, string][] = [
  [/\bmembers?\b/i, "people / person"],
  [/\b(viewer|collaborator|owner|creator)s?\b/i, "can only look / can add photos / the Admin"],
  [/\bdevices?\b/i, "phone"],
  [/\b(online|offline|reachable|sync\w*|phone off)\b/i, "connected / not connected"],
  [/\b(upload\w*|enroll\w*)\b/i, "add"],
  [/\bapprov\w+\b/i, "accept"],
  [LET_IN, "accept"],
  [/\bask(s|ed|ing)? (to join|with your invite link)\b/i, "join / wants to join"],
  [/\b(take|took) back\b|\bput away\b|\bend (the |this )?link\b/i, "turn off / cancel / not now"],
  [/\bdrops?\b(?! to add)/i, "delete / remove"],
  [/\bpreviews?\b/i, "small copy"],
  [
    /\b(drive|share|peer) keys?\b|\bpeer[ -]to[ -]peer\b|\bpeers?\b|\bregistry\b/i,
    "say what the person can do",
  ],
  [/\b(images?|pictures? of)\b/i, "photo"],
  [/\bwi-fi\b/i, "WiFi"],
];

/** Filler: says nothing the person can use. */
const FILLER =
  /\b(please|sorry|oops|simply|easily|seamless\w*|don't worry|rest assured|successfully|in order to|are you sure)\b|!|—/i;

/** Texts that keep a ruled-out word on purpose. */
const KEPT = new Set([
  // The name an older version sends for a phone with none; the app compares against it.
  "people.unknown_device",
  // The store listing's "Wi-Fi" and "online" were approved.
  "store.full_description",
]);

/** The most words the app may hold. Cut a line before raising it; lower it when text goes. */
const MOST_WORDS = 8034;
const MOST_WORDS_IN_ONE = 32;

const words = (text: string) => text.split(/\s+/).filter(Boolean).length;
/** Placeholder names are code, not words a person reads. */
const read = (text: string) => text.replace(/\{\w+(?:\?([^:}]*):([^}]*))?\}/g, " $1 $2 ");
const checked = entries.filter(([id]) => !KEPT.has(id));

describe("voice", () => {
  it("uses one word per thing", () => {
    const found = checked.flatMap(([id, e]) =>
      INSTEAD.filter(([rx]) => !(rx === LET_IN && id === LET_IN_OK) && rx.test(read(e.text))).map(
        ([, say]) => `${id}: "${e.text}" → ${say}`,
      ),
    );
    expect(found).toEqual([]);
  });

  it("has no filler", () => {
    expect(
      checked.filter(([, e]) => FILLER.test(e.text)).map(([id, e]) => `${id}: ${e.text}`),
    ).toEqual([]);
  });

  it("does not grow", () => {
    const total = entries.reduce((sum, [, e]) => sum + words(e.text), 0);
    expect(total).toBeLessThanOrEqual(MOST_WORDS);
  });

  it("says the lock waits longer while adding photos", () => {
    const lock = Object.fromEntries(entries)["app_lock.uses_your_phone_s_fingerprint"];
    expect(lock).toEqual({
      text: "Unlock Justus the way you unlock your phone. Applies after 30 seconds away, longer while adding photos.",
      status: "draft",
      where: expect.any(String),
      who: expect.any(String),
      screen: expect.any(String),
    });
  });

  it("keeps every text short", () => {
    const long = checked.filter(
      ([id, e]) =>
        !id.startsWith("help.") && !id.startsWith("store.") && words(e.text) > MOST_WORDS_IN_ONE,
    );
    expect(long.map(([id, e]) => `${id}: ${words(e.text)} words`)).toEqual([]);
  });
});
