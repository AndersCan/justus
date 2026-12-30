import { describe, expect, it } from "vite-plus/test";
import { parseAlbumKind } from "../originals/album-kind.ts";
import { parseFolderKeyId, parseFolderKeyring, parseFolderName } from "../membership/records.ts";

const KEY = "3f9c2a7b1d4e6f80".repeat(4);
const KEY_ID = "0123456789abcdef";

describe("a /folder.json with a cover", () => {
  it("reads as before with the folder parsers", () => {
    const text = JSON.stringify({
      version: 1,
      name: "Summer",
      keyring: KEY,
      keyId: KEY_ID,
      kind: "originals",
      cover: `${KEY}:IMG_1.jpg`,
    });
    expect({
      name: parseFolderName(text),
      keyring: parseFolderKeyring(text),
      keyId: parseFolderKeyId(text),
      kind: parseAlbumKind(text),
    }).toStrictEqual({ name: "Summer", keyring: KEY, keyId: KEY_ID, kind: "originals" });
  });
});
