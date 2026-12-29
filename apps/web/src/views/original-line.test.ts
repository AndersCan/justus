// @vitest-environment happy-dom
import { expect, it } from "vite-plus/test";
import { render } from "lit-html";
import type { OriginalFacts, Photo } from "@justus/core";
import { detailsSheet } from "./photo-holders";

const HEIC: OriginalFacts = {
  v: 1,
  format: "heic",
  bytes: 4_200_000,
  width: 40,
  height: 30,
  hdr: "yes",
  hdrLayers: ["apple"],
};

function factsOf(original?: OriginalFacts): string[] {
  const photo: Photo = {
    id: "a",
    url: "blob:a",
    name: "a",
    mime: "image/heic",
    size: 4_200_000,
    addedAt: 0,
    member: { key: "ada", name: "Ada" },
    original,
  };
  const host = document.createElement("div");
  render(detailsSheet(photo, { yourName: "", friends: {}, album: "", admin: "" }), host);
  const lines = host.querySelectorAll("[data-size], [data-original]");
  return [...lines].map((line) => line.textContent ?? "");
}

it.each<{ name: string; original: OriginalFacts; line: string }>([
  { name: "with HDR", original: HEIC, line: "Original · HEIC · 4.2 MB · HDR" },
  {
    name: "without HDR",
    original: { ...HEIC, format: "jpeg", hdr: "no", hdrLayers: undefined },
    line: "Original · JPEG · 4.2 MB",
  },
  {
    name: "of a type Justus does not know",
    original: { v: 1, format: "other", bytes: 12_000_000, hdr: "unknown" },
    line: "Original · 12 MB",
  },
])("Details says once what an original is: $name", ({ original, line }) => {
  expect(factsOf(original)).toEqual([line]);
});

it("Details of any other photo gives its size only", () => {
  expect(factsOf()).toEqual(["Size: 4.2 MB"]);
});
