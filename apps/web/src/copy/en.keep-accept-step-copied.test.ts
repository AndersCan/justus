import { describe, expect, it } from "vite-plus/test";
import { copy } from "./copy";

describe("invite copied note", () => {
  it("says each person who asks still has to be accepted", () => {
    const text = copy("invite.copied_works_until", { end: "Fri 11 Dec 1:21 AM" });
    expect(text).toMatch(/you accept each person who asks/);
  });
});
