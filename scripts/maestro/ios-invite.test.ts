import { expect, test } from "vite-plus/test";
import { flowFor, pageReply } from "./ios-invite.ts";
import { join } from "node:path";
import { readFileSync } from "node:fs";

const publicDir = "/site/public";
const files = new Set(["/site/public/join/index.html", "/site/public/app.js"]);

function isFile(file: string) {
  return files.has(file);
}

function read(file: string) {
  return Buffer.from(`body of ${file}`);
}

function serve(url: string) {
  return pageReply({ publicDir, url, isFile, read });
}

test("--invite picks the invite flow, --ipad wins over it, and the default is first-run", () => {
  expect(flowFor({ ipad: false, invite: true })).toBe(".maestro/ios/invite-page.yaml");
  expect(flowFor({ ipad: true, invite: false })).toBe(".maestro/ios/ipad-share.yaml");
  expect(flowFor({ ipad: true, invite: true })).toBe(".maestro/ios/ipad-share.yaml");
  expect(flowFor({ ipad: false, invite: false })).toBe(".maestro/flows/first-run.yaml");
});

test("the invite flow names the PAGE variable and the Ask to join screen", () => {
  const flow = readFileSync(
    join(import.meta.dirname, "../../.maestro/ios/invite-page.yaml"),
    "utf8",
  );
  expect({
    page: flow.includes("${PAGE}/justus/join/"),
    askToJoin: flow.includes('visible: "Ask to join this album?"'),
  }).toEqual({ page: true, askToJoin: true });
});

test("a file under /justus/ is served with its content type", () => {
  expect(serve("/justus/app.js")).toEqual({
    status: 200,
    headers: { "content-type": "text/javascript" },
    body: Buffer.from("body of /site/public/app.js"),
  });
});

test("a directory URL serves its index.html", () => {
  expect(serve("/justus/join/")).toEqual({
    status: 200,
    headers: { "content-type": "text/html" },
    body: Buffer.from("body of /site/public/join/index.html"),
  });
});

test("a missing file is a 404", () => {
  expect(serve("/justus/missing.js")).toEqual({ status: 404, headers: {}, body: "not found" });
});

test("URLs outside /justus/ and path escapes are 404", () => {
  const notFound = { status: 404, headers: {}, body: "not found" };
  expect(serve("/")).toEqual(notFound);
  expect(serve("/other/app.js")).toEqual(notFound);
  expect(serve("/justus/../secret.js")).toEqual(notFound);
  expect(serve("/justus/%2e%2e/secret.js")).toEqual(notFound);
});
