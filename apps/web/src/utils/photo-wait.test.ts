import { describe, expect, it } from "vite-plus/test";
import type { Photo, PhotoHolders } from "@justus/core";
import { photoWait } from "./photo-wait";

const m = (name: string) => ({ key: name, name, connected: true });
const w = (name: string, connected = true) => ({ key: name, name, connected });
const members = (...on: string[]) =>
  ["Ada", "Ben", "Cara"].map((key) => ({ key, connected: on.includes(key) }));
const base = (holders: PhotoHolders | undefined, thumb = true): Photo => ({
  id: "a",
  url: "u",
  ...(thumb ? { thumbUrl: "t" } : {}),
  name: "a",
  mime: "image/jpeg",
  size: 1,
  addedAt: 0,
  member: m("Ada"),
  ...(holders ? { holders } : {}),
});
function video(holders: PhotoHolders): Photo {
  return {
    ...base(holders),
    video: { codec: "h264", quality: "default", durationMs: 1000, width: 1280, height: 720 },
  };
}
const h = (p: Partial<Extract<PhotoHolders, { kind: "inAlbum" }>>): PhotoHolders => ({
  kind: "inAlbum",
  here: true,
  previewHere: false,
  others: [],
  quiet: [],
  unsure: [],
  waiting: [],
  previews: [],
  former: [],
  left: [],
  ...p,
});

describe("photoWait", () => {
  it("counts photos a member's phone lacks, once per photo", () => {
    const photos = [base(h({ waiting: [w("Ben"), w("Cara")] })), base(h({ waiting: [w("Ben")] }))];
    expect(photoWait(photos, members("Ada"))).toEqual({
      waitsFor: { count: { photos: 2, videos: 0 }, phones: [w("Ben"), w("Cara")] },
    });
  });
  it("counts a missing preview only while a phone that has it is connected", () => {
    const lacking = base(h({ here: false, others: [m("Ada")] }));
    expect(photoWait([lacking], members("Ada"))).toEqual({ coming: { photos: 1, videos: 0 } });
    expect(photoWait([lacking], members("Cara"))).toEqual({});
    const previewHeld = base(h({ here: false, others: [], previews: [m("Cara")] }));
    expect(photoWait([previewHeld], members("Cara"))).toEqual({ coming: { photos: 1, videos: 0 } });
  });
  it("says both parts", () => {
    const photos = [base(h({ here: false, others: [m("Ada")] })), base(h({ waiting: [w("Ben")] }))];
    expect(photoWait(photos, members("Ada"))).toEqual({
      coming: { photos: 1, videos: 0 },
      waitsFor: { count: { photos: 1, videos: 0 }, phones: [w("Ben")] },
    });
  });
  it("ignores phones that have not said, show previews, were removed or left", () => {
    const photo = base(
      h({ unsure: [m("Ben")], previews: [m("Cara")], former: ["X"], left: ["Y"] }),
    );
    expect(photoWait([photo], members("Ada", "Ben", "Cara"))).toEqual({});
  });
  it("ignores photos without a preview, without holders or from a removed phone", () => {
    const photos = [
      base(h({ waiting: [w("Ben")] }), false),
      base(undefined),
      base({ kind: "removed", here: true } as unknown as PhotoHolders),
    ];
    expect(photoWait(photos, members("Ada"))).toEqual({});
  });
  it("a photo this phone lacks never says it waits for another phone", () => {
    const lacking = base(h({ here: false, others: [m("Ada")], waiting: [w("Cara")] }));
    expect(photoWait([lacking], members("Ada"))).toEqual({ coming: { photos: 1, videos: 0 } });
  });
  it.each([
    ["is on no other phone, not even its still picture", h({ waiting: [w("Ben")] })],
    ["has only its still picture on Ben's phone", h({ previews: [m("Ben")] })],
    ["is whole on Ben's phone", h({ others: [m("Ben")] })],
    ["has its still picture on the way here", h({ here: false, others: [m("Ada")] })],
    [
      "has its still picture on the way here from a phone with only that",
      h({ here: false, previews: [m("Ben")] }),
    ],
  ])("says nothing about a video that %s: it comes when a person plays it", (_case, holders) => {
    expect(photoWait([video(holders)], members("Ada", "Ben"))).toEqual({});
  });
  it("leaves videos out of the counts and phones of the photos beside them", () => {
    const photosAndVideos = [
      base(h({ waiting: [w("Ben")] })),
      video(h({ waiting: [w("Ben"), w("Cara")] })),
      base(h({ here: false, others: [m("Ada")] })),
      video(h({ here: false, others: [m("Ada")] })),
    ];
    expect(photoWait(photosAndVideos, members("Ada"))).toEqual({
      coming: { photos: 1, videos: 0 },
      waitsFor: { count: { photos: 1, videos: 0 }, phones: [w("Ben")] },
    });
  });
  it("a preview this phone has adds nothing to coming", () => {
    expect(photoWait([base(h({ here: false, previewHere: true }))], members("Ada"))).toEqual({});
  });
});
