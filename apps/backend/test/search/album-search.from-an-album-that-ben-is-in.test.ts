/** Every order of what three people can do with one album: the scenario "from an album that Ben is in". */
import { it } from "vite-plus/test";
import { KILLED_STEPS } from "./album-world.ts";
import { type Search, SEARCH_TIMEOUT_MS, SEARCH_TITLE, searchScenario } from "./album-search.ts";

it.each<Search>([
  {
    name: "from an album that Ben is in",
    options: { doraHearsOutNotes: true, isBenIn: true },
    kills: KILLED_STEPS,
  },
])(SEARCH_TITLE, searchScenario, SEARCH_TIMEOUT_MS);
