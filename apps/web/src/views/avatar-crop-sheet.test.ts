// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { cropDeps, openAvatarCropSheet } from "./avatar-crop-sheet";

const real = { ...cropDeps };
const close = vi.fn();
const encode = vi.fn();

beforeEach(() => {
  close.mockReset();
  encode.mockReset().mockResolvedValue(new Blob(["jpeg"], { type: "image/jpeg" }));
  cropDeps.decode = () => Promise.resolve({ width: 800, height: 600, close } as never);
  cropDeps.encode = encode;
});

afterEach(() => {
  document.querySelector<HTMLButtonElement>("[data-dismiss]")?.click();
  Object.assign(cropDeps, real);
});

function find<T extends HTMLElement>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`nothing matches ${selector}`);
  return found;
}

function finger(type: string, at: { id: number; x: number; y: number }) {
  const event = new MouseEvent(type, { clientX: at.x, clientY: at.y, bubbles: true });
  find("[data-crop-area]").dispatchEvent(Object.assign(event, { pointerId: at.id }));
}

const zoom = () => Number(find<HTMLInputElement>("[data-crop-zoom]").value);

async function saved() {
  find("[data-save]").click();
  await vi.waitFor(() => expect(encode).toHaveBeenCalled());
  return encode.mock.calls[0][1];
}

test("saves the middle square of an untouched photo, once, and closes", async () => {
  const onSave = vi.fn().mockResolvedValue(true);
  await openAvatarCropSheet({ photo: new Blob(), onSave });
  find("[data-save]").click();
  find("[data-save]").click();
  await vi.waitFor(() => expect(document.querySelector("dialog")).toBeNull());
  expect(encode.mock.calls[0][1]).toEqual({ x: 100, y: 0, size: 600 });
  expect(onSave.mock.calls).toEqual([["data:image/jpeg;base64,anBlZw=="]]);
  expect(close).toHaveBeenCalledTimes(1);
});

test("dragging to the right shows what is further left in the photo", async () => {
  await openAvatarCropSheet({ photo: new Blob(), onSave: () => Promise.resolve(true) });
  finger("pointerdown", { id: 1, x: 0, y: 0 });
  finger("pointermove", { id: 1, x: 20, y: 0 });
  finger("pointerup", { id: 1, x: 20, y: 0 });
  // The 240 px frame shows 600 px of the photo, so 20 px is 50 px of it.
  expect(await saved()).toEqual({ x: 50, y: 0, size: 600 });
});

test("lifting one of two fingers goes on from there without a jump", async () => {
  await openAvatarCropSheet({ photo: new Blob(), onSave: () => Promise.resolve(true) });
  finger("pointerdown", { id: 1, x: -20, y: 0 });
  finger("pointerdown", { id: 2, x: 20, y: 0 });
  finger("pointermove", { id: 2, x: 60, y: 0 });
  expect(zoom()).toBeCloseTo(2);
  finger("pointerup", { id: 1, x: -20, y: 0 });
  finger("pointermove", { id: 2, x: 60, y: 0 });
  // Between the fingers at first: the photo's centre. It is now 20 px right of the middle.
  expect(await saved()).toEqual({ x: 225, y: 150, size: 300 });
});

test("a failed save keeps the sheet open and says so", async () => {
  await openAvatarCropSheet({ photo: new Blob(), onSave: () => Promise.resolve(false) });
  find("[data-save]").click();
  await vi.waitFor(() => expect(find("[role=alert]").textContent).toContain("Couldn't save"));
  expect(find<HTMLButtonElement>("[data-save]").disabled).toBe(false);
});

test("a photo that cannot be read says so and cannot be saved", async () => {
  cropDeps.decode = () => Promise.reject(new Error("not an image"));
  await openAvatarCropSheet({ photo: new Blob(), onSave: () => Promise.resolve(true) });
  expect(find("[role=alert]").textContent).toContain("Couldn't open the photo");
  expect(find<HTMLButtonElement>("[data-save]").disabled).toBe(true);
});

test("cancel saves nothing and frees the photo", async () => {
  const onSave = vi.fn();
  await openAvatarCropSheet({ photo: new Blob(), onSave });
  find("[data-dismiss]").click();
  expect([onSave.mock.calls.length, close.mock.calls.length]).toEqual([0, 1]);
  expect(document.querySelector("dialog")).toBeNull();
});
