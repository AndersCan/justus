import { expect, test, vi } from "vite-plus/test";

vi.mock("../gateway", () => ({ gateway: {} }));
const { fileKind, loadFromFile, loadFromPhone } = await import("./load-pair");

const HDR_MARK = "urn:com:apple:photo:2020:aux:hdrgainmap";

function bytes(text: string, start: number[] = []): Uint8Array<ArrayBuffer> {
  return new Uint8Array([...start, ...Array.from(text, (character) => character.charCodeAt(0))]);
}

const JPEG = bytes("small", [0xff, 0xd8]);
const HEIC = bytes(`ftypheic${HDR_MARK}`, [0, 0, 0, 24]);
const PICKED = { kind: "photo", path: "copy.jpg", thumb: "thumb.jpg", original: "original.heic" };

function setup(items: unknown[] = [PICKED], skipped = 0) {
  const files: Record<string, Uint8Array> = { "copy.jpg": JPEG, "original.heic": HEIC };
  const types: string[] = [];
  const port = {
    pickMedia: vi.fn(async () => [null, { items, skipped }]),
    readStaged: vi.fn(async (path: string) => [null, { picture: path }]),
    discardStaged: vi.fn(async () => [null, {}]),
    download: vi.fn(async (url: string) => files[url]),
    encode: vi.fn(async () => ({ display: new Blob([JPEG]) })),
    toUrl: vi.fn(async (blob: Blob) => {
      types.push(blob.type);
      return `data:${types.length}`;
    }),
    measure: vi.fn(async () => ({ width: 40, height: 30 })),
  };
  return { port, types, asPort: port as never };
}

test("a photo picked on the phone comes back twice, and its staged files are deleted", async () => {
  const { port, asPort, types } = setup();
  const size = { width: 40, height: 30 };
  expect(await loadFromPhone(asPort)).toEqual({
    kind: "loaded",
    photo: {
      original: { url: "data:1", bytes: HEIC.length, hasHdr: true, kind: "HEIC", size },
      small: { url: "data:2", bytes: JPEG.length, hasHdr: false, kind: "JPEG", size },
    },
  });
  expect(types).toEqual(["image/heic", "image/jpeg"]);
  expect(port.discardStaged.mock.calls).toEqual([[["copy.jpg", "thumb.jpg", "original.heic"]]]);
});

test("one staged file is read before the next is asked for", async () => {
  const { port, asPort } = setup();
  const order: string[] = [];
  port.readStaged.mockImplementation(async (path) => {
    order.push(`ask ${path}`);
    return [null, { picture: path }];
  });
  port.download.mockImplementation(async (url) => {
    order.push(`read ${url}`);
    return JPEG;
  });
  await loadFromPhone(asPort);
  expect(order).toEqual([
    "ask original.heic",
    "read original.heic",
    "ask copy.jpg",
    "read copy.jpg",
  ]);
});

test("a pick that cannot be read fails, and its files are still deleted", async () => {
  const { port, asPort } = setup();
  port.download.mockResolvedValue(undefined as never);
  expect(await loadFromPhone(asPort)).toEqual({ kind: "failed" });
  expect(port.discardStaged).toHaveBeenCalledOnce();
});

test("an unexpected error fails the pick, and its files are still deleted", async () => {
  const { port, asPort } = setup();
  port.toUrl.mockRejectedValue(new Error("cannot read"));
  expect(await loadFromPhone(asPort)).toEqual({ kind: "failed" });
  expect(port.discardStaged).toHaveBeenCalledOnce();
});

test("a closed picker is not a failure; a photo the phone could not prepare is", async () => {
  expect(await loadFromPhone(setup([]).asPort)).toEqual({ kind: "nothingPicked" });
  expect(await loadFromPhone(setup([], 1).asPort)).toEqual({ kind: "failed" });
});

test("a file this web view cannot show has no size", async () => {
  const { port, asPort } = setup();
  port.measure.mockRejectedValueOnce(new Error("cannot decode"));
  const outcome = await loadFromPhone(asPort);
  const photo = outcome.kind === "loaded" ? outcome.photo : undefined;
  expect([photo?.original.size, photo?.small.size]).toEqual([undefined, { width: 40, height: 30 }]);
});

test("a chosen file is compared with the copy the desktop app makes", async () => {
  const { port, asPort } = setup();
  const outcome = await loadFromFile(new File([HEIC], "a.heic"), asPort);
  expect(outcome).toMatchObject({
    photo: { original: { kind: "HEIC" }, small: { kind: "JPEG", bytes: JPEG.length } },
  });
  port.encode.mockRejectedValue(new Error("cannot decode"));
  expect(await loadFromFile(new File([HEIC], "a.heic"), asPort)).toEqual({ kind: "failed" });
});

test("the kind comes from the first bytes", () => {
  const starts = [
    JPEG,
    HEIC,
    bytes("PNG", [0x89]),
    bytes("RIFF1234WEBP"),
    bytes("ftypavif", [0, 0, 0, 24]),
    bytes("ftypqt  ", [0, 0, 0, 24]),
    bytes(""),
  ];
  expect(starts.map(fileKind)).toEqual(["JPEG", "HEIC", "PNG", "WebP", "AVIF", "other", "other"]);
});
