/**
 * Moving and zooming a photo behind a fixed circular frame. All sizes are CSS px
 * except the photo size, which is in source px. Pure: no DOM.
 */

export interface Crop {
  zoom: number;
  x: number;
  y: number;
}

export interface PhotoSize {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface SourceCut {
  x: number;
  y: number;
  size: number;
}

export const MAX_ZOOM = 4;
export const MIN_CUT_PX = 128;

export interface ClampCropOptions {
  crop: Crop;
  photo: PhotoSize;
  frame: number;
}

export interface MoveCropOptions {
  crop: Crop;
  by: Point;
  photo: PhotoSize;
  frame: number;
}

export interface ZoomCropOptions {
  crop: Crop;
  to: number;
  around: Point;
  photo: PhotoSize;
  frame: number;
}

export interface PinchCropOptions {
  start: Crop;
  from: [Point, Point];
  now: [Point, Point];
  photo: PhotoSize;
  frame: number;
}

export interface CutOfOptions {
  crop: Crop;
  photo: PhotoSize;
  frame: number;
}

interface ScaleOptions {
  frame: number;
  zoom: number;
}

interface FiniteOrOptions {
  fallback: number;
}

interface BoundsOptions {
  low: number;
  high: number;
}

export function startCrop(): Crop {
  return { zoom: 1, x: 0, y: 0 };
}

export function clampCrop(options: ClampCropOptions): Crop {
  const { crop, photo, frame } = options;
  const zoom = clampTo(finiteOr(crop.zoom, { fallback: 1 }), {
    low: 1,
    high: maxZoomFor(photo),
  });
  const scale = cssPerSourcePx(photo, { frame, zoom });
  const limitX = Math.max(0, (photo.width * scale - frame) / 2);
  const limitY = Math.max(0, (photo.height * scale - frame) / 2);
  return {
    zoom,
    x: clampTo(finiteOr(crop.x, { fallback: 0 }), { low: -limitX, high: limitX }),
    y: clampTo(finiteOr(crop.y, { fallback: 0 }), { low: -limitY, high: limitY }),
  };
}

export function moveCrop(options: MoveCropOptions): Crop {
  const { crop, by, photo, frame } = options;
  return clampCrop({
    crop: { zoom: crop.zoom, x: crop.x + by.x, y: crop.y + by.y },
    photo,
    frame,
  });
}

/** Keeps the photo point under `around` in place; clamping can still move it. */
export function zoomCrop(options: ZoomCropOptions): Crop {
  const { crop, to, around, photo, frame } = options;
  const current = clampCrop({ crop, photo, frame });
  const zoom = clampTo(finiteOr(to, { fallback: current.zoom }), {
    low: 1,
    high: maxZoomFor(photo),
  });
  const ratio = zoom / current.zoom;
  return clampCrop({
    crop: {
      zoom,
      x: around.x - (around.x - current.x) * ratio,
      y: around.y - (around.y - current.y) * ratio,
    },
    photo,
    frame,
  });
}

/**
 * Two fingers: zoom by the change in distance between them, about the frame's centre,
 * then move by the change of their midpoint. Zero distance at the start leaves the zoom alone.
 */
export function pinchCrop(options: PinchCropOptions): Crop {
  const { start, from, now, photo, frame } = options;
  const before = distance(from);
  const after = distance(now);
  const factor = before > 0 ? finiteOr(after / before, { fallback: 1 }) : 1;
  const firstMiddle = midpoint(from);
  const secondMiddle = midpoint(now);
  const zoomed = zoomCrop({
    crop: start,
    to: start.zoom * factor,
    around: firstMiddle,
    photo,
    frame,
  });
  return moveCrop({
    crop: zoomed,
    by: { x: secondMiddle.x - firstMiddle.x, y: secondMiddle.y - firstMiddle.y },
    photo,
    frame,
  });
}

/** The square of source px that the frame shows. Always inside the photo. */
export function cutOf(options: CutOfOptions): SourceCut {
  const { photo, frame } = options;
  const crop = clampCrop(options);
  const size = Math.min(photo.width, photo.height) / crop.zoom;
  const scale = cssPerSourcePx(photo, { frame, zoom: crop.zoom });
  const centreX = photo.width / 2 - crop.x / scale;
  const centreY = photo.height / 2 - crop.y / scale;
  return {
    x: clampTo(centreX - size / 2, { low: 0, high: photo.width - size }),
    y: clampTo(centreY - size / 2, { low: 0, high: photo.height - size }),
    size,
  };
}

/** How far this photo zooms: less than MAX_ZOOM when it is small. */
export function maxZoomFor(photo: PhotoSize): number {
  const shortSide = Math.min(photo.width, photo.height);
  return Math.max(1, Math.min(MAX_ZOOM, shortSide / MIN_CUT_PX));
}

// CSS px per source px. At zoom 1 the short side spans the whole frame.
function cssPerSourcePx(photo: PhotoSize, options: ScaleOptions): number {
  return (options.frame / Math.min(photo.width, photo.height)) * options.zoom;
}

function finiteOr(value: number, options: FiniteOrOptions): number {
  return Number.isFinite(value) ? value : options.fallback;
}

function clampTo(value: number, options: BoundsOptions): number {
  return Math.min(options.high, Math.max(options.low, value));
}

function distance(pair: [Point, Point]): number {
  return Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y);
}

function midpoint(pair: [Point, Point]): Point {
  return { x: (pair[0].x + pair[1].x) / 2, y: (pair[0].y + pair[1].y) / 2 };
}
