/** Every order of what three people can do with one album: the scenario "with an album of Ben's that lists the same drives". */
import { it } from "vite-plus/test";
import { type Search, SEARCH_TIMEOUT_MS, SEARCH_TITLE, searchScenario } from "./album-search.ts";

it.each<Search>([
  {
    name: "with an album of Ben's that lists the same drives",
    options: { doraHearsOutNotes: true, isBenIn: true, hasBensOwnAlbum: true },
    kills: [],
  },
])(SEARCH_TITLE, searchScenario, SEARCH_TIMEOUT_MS);
