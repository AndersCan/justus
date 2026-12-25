import { describe, expect, it } from "vite-plus/test";
import { roleLabel } from "./album-rows";
import { adminName } from "./invite";

describe("roleLabel", () => {
  it("uses the plain role words", () => {
    expect(roleLabel("creator")).toBe("Yours");
    expect(roleLabel("member")).toBe("Can add photos and videos");
    expect(roleLabel("reader")).toBe("Can only look");
  });

  it("calls a pending join a request, not a Viewer", () => {
    expect(roleLabel("reader", true)).toBe("Waiting for an answer");
  });
});

describe("adminName", () => {
  const member = (name: string, admin: boolean) => ({ name, admin });

  it("names the Admin once known", () => {
    expect(adminName({ members: [member("Ingrid", false), member("Maya", true)] })).toBe("Maya");
  });

  it("falls back to the role while the name is unknown", () => {
    expect(adminName(null)).toBe("the Admin");
    expect(adminName({ members: [member("Ingrid", false)] })).toBe("the Admin");
    expect(adminName({ members: [member("Unknown device", true)] })).toBe("the Admin");
  });
});
