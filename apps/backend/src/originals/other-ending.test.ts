import { expect, it } from "vite-plus/test";
import { fileOfBrands, gifFile, tiffFile } from "../../test/other-photos.ts";
import { endingOfOther } from "./other-ending.ts";

const DNG_VERSION = 50_706;
/** The width, the maker, and a tag above the one of a DNG. */
const PLAIN_TAGS = [256, 271, 50_707];

it.each([
  { what: "a GIF", bytes: gifFile(), ending: ".gif" },
  { what: "an old GIF", bytes: Buffer.from("GIF87a and more"), ending: ".gif" },
  { what: "an AVIF", bytes: fileOfBrands({ main: "avif" }), ending: ".avif" },
  {
    what: "an AVIF with another main brand",
    bytes: fileOfBrands({ main: "mif1", others: ["avis"] }),
    ending: ".avif",
  },
  { what: "a film", bytes: fileOfBrands({ main: "isom", others: ["mp42"] }), ending: ".bin" },
  { what: "a DNG", bytes: tiffFile({ tags: [256, DNG_VERSION] }), ending: ".dng" },
  {
    what: "a DNG of the other byte order, with its list at the end",
    bytes: tiffFile({ tags: [256, DNG_VERSION], isLittle: false, listAt: 5_000 }),
    ending: ".dng",
  },
  {
    what: "the raw photo of another camera",
    bytes: tiffFile({ tags: PLAIN_TAGS }),
    ending: ".bin",
  },
  { what: "a TIFF that ends before its list", bytes: tiffFile({ tags: [] }).subarray(0, 8) },
  { what: "a few bytes", bytes: Buffer.from("II*") },
])("names $what", async ({ bytes, ending = ".bin" }) => {
  const read = async (at: number, length: number) => bytes.subarray(at, at + length);
  expect(await endingOfOther(read)).toBe(ending);
});

it("reads no more than a little of a TIFF that says it has very many tags", async () => {
  const bytes = tiffFile({ tags: Array.from({ length: 60_000 }, () => 256) });
  let most = 0;
  async function read(at: number, length: number) {
    most = Math.max(most, length);
    return bytes.subarray(at, at + length);
  }
  expect(await endingOfOther(read)).toBe(".bin");
  expect(most).toBeLessThanOrEqual(12_000);
});
