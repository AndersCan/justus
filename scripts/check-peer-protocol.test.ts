import { firstSection, latestRelease, problems, protocolOf } from "./check-peer-protocol.ts";
import { expect, test } from "vite-plus/test";

const md = (heading: string, body: string) =>
  `# Breaking changes\n\nintro\n\n${heading}\n\n${body}\n\n## old · peer protocol 1\n\n- x\n`;

test("protocolOf reads the number, and a missing file is 1", () => {
  expect(protocolOf("export const PEER_PROTOCOL = 7;")).toBe(7);
  expect(protocolOf(undefined)).toBe(1);
});

test("firstSection takes the first section only, trimmed", () => {
  const top = firstSection(md("## Unreleased · peer protocol 4", "- a  \n\n\n"));
  expect(top).toEqual({ protocol: 4, body: "\n- a" });
  expect(firstSection("# Breaking changes\n\nno sections")).toBeUndefined();
  expect(firstSection("## Unreleased\n\n- a")).toBeUndefined();
});

test("firstSection reads a shipped heading, 'Protocol N (vX.Y.Z)', as protocol N", () => {
  expect(firstSection(md("## Protocol 6 (v0.6.0)", "- a"))).toEqual({
    protocol: 6,
    body: "\n- a",
  });
  expect(firstSection("## Protocol 6 (v0.6.0) extra\n\n- a")).toBeUndefined();
});

test("latestRelease orders by number and ignores other tags", () => {
  expect(latestRelease(["v0.2.9", "v0.2.10", "store-screenshots", "v0.10.0", "v0.9.9"])).toBe(
    "v0.10.0",
  );
  expect(latestRelease(["v0.2.9", "v0.2.10"])).toBe("v0.2.10");
  expect(latestRelease(["v1.0.0", "v0.9.9"])).toBe("v1.0.0");
  expect(latestRelease(["store-screenshots", "v1.0"])).toBeUndefined();
});

const released = { tag: "v0.3.0", protocol: 4, top: { protocol: 4, body: "- a" } };

test("passes when the protocol is new, or the released section is untouched", () => {
  expect(problems({ protocol: 5, top: { protocol: 5, body: "- b" }, released })).toEqual([]);
  expect(problems({ protocol: 4, top: { protocol: 4, body: "- a" }, released })).toEqual([]);
  expect(
    problems({
      protocol: 4,
      top: { protocol: 4, body: "- b" },
      released: { ...released, protocol: 2 },
    }),
  ).toEqual([]);
});

test("fails when a shipped protocol's section changed, naming the next number", () => {
  const found = problems({ protocol: 4, top: { protocol: 4, body: "- a\n- b" }, released });
  expect(found).toEqual([
    `Peer protocol 4 already shipped in v0.3.0. A change to a file on a drive needs a new one: set PEER_PROTOCOL = 5 in apps/backend/src/versions.ts and add "## Unreleased · peer protocol 5" above the first section in BREAKING.md.`,
  ]);
});

test("fails when the first section and PEER_PROTOCOL disagree", () => {
  const found = problems({ protocol: 5, top: { protocol: 4, body: "- a" }, released });
  expect(found).toEqual([
    "BREAKING.md's first section says peer protocol 4, but apps/backend/src/versions.ts has PEER_PROTOCOL = 5. Make them the same.",
  ]);
});

test("fails when BREAKING.md has no section", () => {
  expect(problems({ protocol: 4, top: undefined, released })).toEqual([
    'BREAKING.md must start with a section "## Unreleased · peer protocol 4".',
  ]);
});

test("fails when BREAKING.md names a newer protocol than PEER_PROTOCOL (versions.ts forgotten)", () => {
  const found = problems({ protocol: 4, top: { protocol: 5, body: "- b" }, released });
  expect(found).toEqual([
    "BREAKING.md's first section says peer protocol 5, but apps/backend/src/versions.ts has PEER_PROTOCOL = 4. Make them the same.",
  ]);
});

test("a release whose BREAKING.md has no parsable first section still fails a changed body", () => {
  const found = problems({
    protocol: 4,
    top: { protocol: 4, body: "- b" },
    released: { ...released, top: undefined },
  });
  expect(found).toHaveLength(1);
});

test("latestRelease ignores tags with a prefix or suffix", () => {
  expect(latestRelease(["v0.2.5", "v0.9.0-rc1", "xv0.9.0"])).toBe("v0.2.5");
});
