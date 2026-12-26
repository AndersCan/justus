import { html, nothing, render } from "lit-html";
import { live } from "lit-html/directives/live.js";
import { ref } from "lit-html/directives/ref.js";
import { copy } from "../copy/copy";
import {
  MAX_ZOOM,
  cutOf,
  maxZoomFor,
  moveCrop,
  pinchCrop,
  startCrop,
  zoomCrop,
  type Crop,
  type PhotoSize,
  type Point,
  type SourceCut,
} from "../utils/crop";
import { modalDialog } from "./modal-dialog";

const OUTPUT_EDGE = 256;
/** As a data URL it must fit in one message to the backend, which holds 65,535 bytes. */
const OUTPUT_MAX_BYTES = 32 * 1024;
/** Tried in order until the JPEG fits. */
const OUTPUT_QUALITIES = [0.85, 0.75, 0.65, 0.55, 0.45, 0.35, 0.25, 0.15];
/** CSS px, used until the photo area is laid out. */
const DEFAULT_FRAME = 240;
const PREVIEW_EDGE = 480;
const NUDGE = 10;
const KEY_ZOOM = 1.1;
const WHEEL_ZOOM_RATE = 0.002;

export interface AvatarCropInput {
  photo: Blob;
  /** Gets the 256 px square JPEG as a data URL and says whether it was saved. The sheet stays open with a message when not. */
  onSave: (picture: string) => Promise<boolean>;
}

/** The browser calls the sheet makes. Tests replace them. */
export const cropDeps = {
  decode: (photo: Blob): Promise<ImageBitmap> =>
    createImageBitmap(photo, { imageOrientation: "from-image" }),
  encode: encodeJpeg,
};

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

/** Runs `run`; a throw or rejection becomes a value, so the caller decides what a failure means. */
function settle<T>(run: () => T | Promise<T>): Promise<Settled<T>> {
  return Promise.resolve()
    .then(run)
    .then(
      (value): Settled<T> => ({ ok: true, value }),
      (error: unknown): Settled<T> => ({ ok: false, error }),
    );
}

interface Session {
  input: AvatarCropInput;
  host: HTMLElement;
  bitmap?: ImageBitmap;
  photo?: PhotoSize;
  crop: Crop;
  error?: string;
  saving: boolean;
  closed: boolean;
  area?: HTMLElement;
  preview?: HTMLCanvasElement;
  pointers: Map<number, Point>;
  /** One finger: where it was last, so a move is a difference. */
  anchor?: Point;
  /** Two fingers: the crop and finger positions when the second one landed. */
  pinch?: { start: Crop; from: [Point, Point] };
}

/** One sheet at a time, so one callback for the module. */
const avatarModal = modalDialog();

/** Open the crop sheet on a picked photo. Resolves once the photo is read or has failed to read. */
export async function openAvatarCropSheet(input: AvatarCropInput): Promise<void> {
  const host = document.createElement("div");
  document.body.append(host);
  const s: Session = {
    input,
    host,
    crop: startCrop(),
    saving: false,
    closed: false,
    pointers: new Map(),
  };
  paint(s);
  const decoded = await settle(() => cropDeps.decode(input.photo));
  if (s.closed) {
    if (decoded.ok) decoded.value.close();
    return;
  }
  if (decoded.ok) {
    s.bitmap = decoded.value;
    s.photo = { width: decoded.value.width, height: decoded.value.height };
  } else {
    s.error = copy("avatar_crop.cannot_read");
  }
  paint(s);
}

function paint(s: Session): void {
  if (s.closed) return;
  const title = copy("avatar_crop.title");
  const ready = s.photo !== undefined;
  const saveLabel = s.saving ? copy("settings.saving") : copy("avatar_crop.save");
  render(
    html`<dialog class="ui-sheet-dialog" aria-label=${title} ${ref(avatarModal)}>
      <div class="justus-sheet ui-sheet">
        <h3 class="break-words text-base font-semibold text-fg">${title}</h3>
        <div class="mt-4 flex justify-center">
          <div
            data-crop-area
            role="group"
            tabindex="0"
            autofocus
            aria-label=${copy("avatar_crop.area_label")}
            class="relative touch-none select-none overflow-hidden bg-black"
            style="width: min(15rem, 44vh); height: min(15rem, 44vh)"
            ${ref((el) => {
              s.area = el instanceof HTMLElement ? el : undefined;
            })}
            @pointerdown=${(e: PointerEvent) => pointerDown(s, e)}
            @pointermove=${(e: PointerEvent) => pointerMove(s, e)}
            @pointerup=${(e: PointerEvent) => pointerEnd(s, e)}
            @pointercancel=${(e: PointerEvent) => pointerEnd(s, e)}
            @wheel=${(e: WheelEvent) => wheel(s, e)}
            @keydown=${(e: KeyboardEvent) => keyDown(s, e)}
          >
            <canvas
              data-crop-preview
              width=${PREVIEW_EDGE}
              height=${PREVIEW_EDGE}
              class="block h-full w-full"
              ${ref((el) => {
                s.preview = el instanceof HTMLCanvasElement ? el : undefined;
              })}
            ></canvas>
            <div
              aria-hidden="true"
              class="pointer-events-none absolute inset-0 rounded-full ring-1 ring-white/80"
              style="box-shadow: 0 0 0 100vmax rgb(0 0 0 / 0.55)"
            ></div>
          </div>
        </div>
        <label class="mt-4 flex items-center gap-3 text-sm text-fg">
          <span class="shrink-0">${copy("avatar_crop.zoom_label")}</span>
          <input
            type="range"
            class="w-full"
            style="accent-color: rgb(var(--accent-strong))"
            min="1"
            max=${s.photo ? maxZoomFor(s.photo) : MAX_ZOOM}
            step="0.01"
            data-crop-zoom
            .value=${live(String(s.crop.zoom))}
            ?disabled=${!ready || s.saving}
            @input=${(e: Event) => zoomAt(s, Number((e.target as HTMLInputElement).value), { x: 0, y: 0 })}
          />
        </label>
        ${s.error ? html`<p role="alert" class="mt-3 text-sm text-fg">${s.error}</p>` : nothing}
        <div class="mt-4 flex justify-end gap-2">
          <button
            class="ui-btn-ghost"
            type="button"
            data-dismiss
            ?disabled=${s.saving}
            @click=${() => close(s)}
          >
            ${copy("invite.cancel")}
          </button>
          <button
            class="ui-btn-primary"
            type="button"
            data-save
            ?disabled=${!ready || s.saving}
            @click=${() => save(s)}
          >
            ${saveLabel}
          </button>
        </div>
      </div>
    </dialog>`,
    s.host,
  );
  drawPreview(s);
}

function frameSize(s: Session): number {
  return s.area?.clientWidth || DEFAULT_FRAME;
}

/** Measured from the frame's centre, as the crop maths expects. */
function localPoint(s: Session, e: MouseEvent): Point {
  const box = s.area?.getBoundingClientRect();
  if (!box) return { x: 0, y: 0 };
  return { x: e.clientX - box.left - box.width / 2, y: e.clientY - box.top - box.height / 2 };
}

/** Sets the gesture from the fingers down now. One finger moves; two pinch. */
function regroup(s: Session): void {
  const points = [...s.pointers.values()];
  s.anchor = points.length === 1 ? points[0] : undefined;
  s.pinch = points.length === 2 ? { start: s.crop, from: [points[0], points[1]] } : undefined;
}

function pointerDown(s: Session, e: PointerEvent): void {
  if (!s.photo) return;
  s.area?.setPointerCapture?.(e.pointerId);
  s.pointers.set(e.pointerId, localPoint(s, e));
  regroup(s);
}

function pointerMove(s: Session, e: PointerEvent): void {
  if (!s.photo || !s.pointers.has(e.pointerId)) return;
  const here = localPoint(s, e);
  s.pointers.set(e.pointerId, here);
  const points = [...s.pointers.values()];
  const photo = s.photo;
  const frame = frameSize(s);
  if (s.pinch && points.length === 2) {
    s.crop = pinchCrop({
      start: s.pinch.start,
      from: s.pinch.from,
      now: [points[0], points[1]],
      photo,
      frame,
    });
  } else if (s.anchor && points.length === 1) {
    s.crop = moveCrop({
      crop: s.crop,
      by: { x: here.x - s.anchor.x, y: here.y - s.anchor.y },
      photo,
      frame,
    });
    s.anchor = here;
  } else {
    return;
  }
  paint(s);
}

/** A lifted finger leaves the other one as the anchor, so the move goes on without a jump. */
function pointerEnd(s: Session, e: PointerEvent): void {
  s.pointers.delete(e.pointerId);
  regroup(s);
}

function wheel(s: Session, e: WheelEvent): void {
  if (!s.photo) return;
  e.preventDefault();
  zoomAt(s, s.crop.zoom * Math.exp(-e.deltaY * WHEEL_ZOOM_RATE), localPoint(s, e));
}

function keyDown(s: Session, e: KeyboardEvent): void {
  if (!s.photo) return;
  const by = arrowStep(e.key);
  if (by) {
    e.preventDefault();
    s.crop = moveCrop({ crop: s.crop, by, photo: s.photo, frame: frameSize(s) });
    paint(s);
    return;
  }
  if (e.key === "+" || e.key === "=") zoomAt(s, s.crop.zoom * KEY_ZOOM, { x: 0, y: 0 });
  if (e.key === "-" || e.key === "_") zoomAt(s, s.crop.zoom / KEY_ZOOM, { x: 0, y: 0 });
}

/** The photo moves the way the arrow points, as it does under a finger. */
function arrowStep(key: string): Point | undefined {
  switch (key) {
    case "ArrowLeft":
      return { x: -NUDGE, y: 0 };
    case "ArrowRight":
      return { x: NUDGE, y: 0 };
    case "ArrowUp":
      return { x: 0, y: -NUDGE };
    case "ArrowDown":
      return { x: 0, y: NUDGE };
    default:
      return undefined;
  }
}

/** `around` is measured from the frame's centre. */
function zoomAt(s: Session, to: number, around: Point): void {
  if (!s.photo) return;
  s.crop = zoomCrop({ crop: s.crop, to, around, photo: s.photo, frame: frameSize(s) });
  paint(s);
}

function drawPreview(s: Session): void {
  const ctx = s.preview?.getContext("2d");
  if (!ctx || !s.preview || !s.bitmap || !s.photo) return;
  const cut = cutOf({ crop: s.crop, photo: s.photo, frame: frameSize(s) });
  ctx.drawImage(
    s.bitmap,
    cut.x,
    cut.y,
    cut.size,
    cut.size,
    0,
    0,
    s.preview.width,
    s.preview.height,
  );
}

async function save(s: Session): Promise<void> {
  if (s.saving || !s.bitmap || !s.photo) return;
  s.saving = true;
  s.error = undefined;
  paint(s);
  const { bitmap } = s;
  const cut = cutOf({ crop: s.crop, photo: s.photo, frame: frameSize(s) });
  const saved = await settle(async () => {
    const jpeg = await encodeWithinLimit(bitmap, cut);
    return s.input.onSave(await blobToDataUrl(jpeg));
  });
  s.saving = false;
  if (saved.ok && saved.value) {
    close(s);
    return;
  }
  s.error = copy("settings.couldn_t_save_the_picture");
  paint(s);
}

async function encodeWithinLimit(bitmap: ImageBitmap, cut: SourceCut): Promise<Blob> {
  for (const quality of OUTPUT_QUALITIES) {
    const blob = await cropDeps.encode(bitmap, cut, quality);
    if (blob.size <= OUTPUT_MAX_BYTES) return blob;
  }
  throw new Error("avatar-crop/too-big");
}

/** Escape, Android back and Cancel all come here through the dialog's data-dismiss button. */
function close(s: Session): void {
  if (s.closed || s.saving) return;
  s.closed = true;
  avatarModal(undefined);
  s.bitmap?.close();
  s.bitmap = undefined;
  s.host.remove();
}

function encodeJpeg(bitmap: ImageBitmap, cut: SourceCut, quality: number): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = OUTPUT_EDGE;
  canvas.height = OUTPUT_EDGE;
  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.reject(new Error("avatar-crop/no-canvas"));
  // JPEG has no transparency: see-through pixels go white, not black.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, OUTPUT_EDGE, OUTPUT_EDGE);
  ctx.drawImage(bitmap, cut.x, cut.y, cut.size, cut.size, 0, 0, OUTPUT_EDGE, OUTPUT_EDGE);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("avatar-crop/encode"))),
      "image/jpeg",
      quality,
    ),
  );
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
