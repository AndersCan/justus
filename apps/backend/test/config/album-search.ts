/** Depth and parallel runs of the album-search tests; set by env for a deeper run by hand. */
export const ALBUM_SEARCH_DEPTH = Number(process.env["ALBUM_SEARCH_DEPTH"] ?? 3);
export const ALBUM_SEARCH_RUNS = Number(process.env["ALBUM_SEARCH_RUNS"] ?? 64);
