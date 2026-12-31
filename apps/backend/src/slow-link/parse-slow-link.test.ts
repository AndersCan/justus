import { describe, expect, it } from "vite-plus/test";
import { parseSlowLink } from "./parse-slow-link.ts";

describe("parseSlowLink", () => {
  it("reads a whole number of kbit/s", () => {
    expect(parseSlowLink("64")).toBe(64);
  });

  it.each([[undefined], ["0"], ["-5"], ["1.5"], ["x"], [""]])("rejects %j", (rawValue) => {
    expect(parseSlowLink(rawValue)).toBeUndefined();
  });
});
