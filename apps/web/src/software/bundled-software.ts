import figtree from "./figtree.txt?raw";
import media3 from "./media3.txt?raw";
import mediabunny from "./mediabunny.txt?raw";
import nobleHashes from "./noble-hashes.txt?raw";

/** Software by others inside the app, with the text its license asks us to pass on. */
export interface BundledSoftware {
  name: string;
  license: string;
  text: string;
}

/**
 * Listed at the end of Help, so a person with only the app can read it. Holds what
 * videos brought in and the font; a library added to the app gets a text file here and a row.
 */
export const BUNDLED_SOFTWARE: readonly BundledSoftware[] = [
  { name: "Mediabunny", license: "MPL-2.0", text: mediabunny },
  { name: "@noble/hashes", license: "MIT", text: nobleHashes },
  { name: "AndroidX Media3", license: "Apache-2.0", text: media3 },
  { name: "Figtree", license: "OFL-1.1", text: figtree },
];
