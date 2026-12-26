import { expect, test, vi } from "vite-plus/test";

vi.mock("../gateway", () => ({ gateway: {} }));
const { takePickedPhoto } = await import("./take-picked-photo");

const PICKED = { path: "copy.jpg", thumb: "thumb.jpg", original: "original.heic" };

function setup() {
  const steps: string[] = [];
  const port = {
    readStaged: vi.fn(async (path: string) => [undefined, { picture: `/${path}` }]),
    fetch: vi.fn(async (url: string) => {
      steps.push(`read ${url}`);
      return new Response("photo");
    }),
    discardStaged: vi.fn(async (paths: string[]) => {
      steps.push(`delete ${paths.join(" ")}`);
      return [undefined, {}];
    }),
  };
  return { port, steps, asPort: port as never };
}

test("the photo is read, then every file of the pick is deleted", async () => {
  const { asPort, steps } = setup();
  const photo = await takePickedPhoto(PICKED, asPort);
  expect(await photo?.text()).toBe("photo");
  expect(steps).toEqual(["read /copy.jpg", "delete copy.jpg thumb.jpg original.heic"]);
});

test("a photo that cannot be read is deleted too", async () => {
  const { asPort, port, steps } = setup();
  port.fetch.mockRejectedValue(new Error("gone"));
  expect(await takePickedPhoto(PICKED, asPort)).toBeUndefined();
  expect(steps).toEqual(["delete copy.jpg thumb.jpg original.heic"]);
});

test("a pick without copies deletes the one file it has", async () => {
  const { asPort, steps } = setup();
  await takePickedPhoto({ path: "photo.jpg" }, asPort);
  expect(steps).toEqual(["read /photo.jpg", "delete photo.jpg"]);
});
