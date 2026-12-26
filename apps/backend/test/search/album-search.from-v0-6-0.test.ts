/** Every order of what three people can do with one album: the scenario "from v0.6.0". */
import { it } from "vite-plus/test";
import { KILLED_STEPS } from "./album-world.ts";
import { type Search, SEARCH_TIMEOUT_MS, SEARCH_TITLE, searchScenario } from "./album-search.ts";

it.each<Search>([
  {
    name: "from v0.6.0",
    options: { doraHearsOutNotes: true, isBenIn: true, isFromOldVersion: true },
    kills: KILLED_STEPS,
  },
])(SEARCH_TITLE, searchScenario, SEARCH_TIMEOUT_MS);
