import { describe, expect, it } from "vite-plus/test";
import { holderOfPhoneCode } from "./phone-code.ts";

const identities = new Map([
  ["ben-here", "ben"],
  ["ben-elsewhere", "ben"],
  ["vera-here", "vera"],
  ["vera-elsewhere", "vera"],
  ["cy-elsewhere", "cy"],
  ["ada-elsewhere", "ada"],
]);
const options = {
  people: [
    { key: "ada-here", viewer: false },
    { key: "ben-here", viewer: false },
    { key: "vera-here", viewer: true },
    { key: "new-here", viewer: true },
  ],
  self: "ada",
  identityOf: (key: string) => identities.get(key),
};

describe("whose phone a code is", () => {
  it.each([
    ["ada-elsewhere", { kind: "thisPhone" }],
    ["ben-here", { kind: "collaborator" }],
    ["ben-elsewhere", { kind: "collaborator" }],
    ["vera-here", { kind: "viewer", key: "vera-here" }],
    ["vera-elsewhere", { kind: "viewer", key: "vera-here" }],
    ["new-here", { kind: "viewer", key: "new-here" }],
    ["cy-elsewhere", { kind: "notInAlbum", identity: "cy" }],
    ["nobody-knows", { kind: "unknown" }],
  ])("%s", (code, holder) => {
    expect(holderOfPhoneCode(code, options)).toEqual(holder);
  });
});
