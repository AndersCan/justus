/** Every order of what three people can do with one album: the scenario "with only the lists to tell Dora". */
import { it } from "vite-plus/test";
import { type Search, SEARCH_TIMEOUT_MS, SEARCH_TITLE, searchScenario } from "./album-search.ts";

it.each<Search>([
  {
    name: "with only the lists to tell Dora",
    options: { doraHearsOutNotes: false, isBenIn: false },
    kills: [],
  },
])(SEARCH_TITLE, searchScenario, SEARCH_TIMEOUT_MS);
