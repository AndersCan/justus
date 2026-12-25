/** The numbers behind a finger that moves the open photo or video: where it goes, and what letting go means. */

/** A finger moves this far before it counts as a drag and not a tap. */
const DRAG_START_PX = 10;

/** Faster than this at the release is a flick, in px per ms. */
const FLICK_SPEED = 0.3;

/** A flick shorter than this is a tap that slipped. */
const FLICK_MIN_PX = 24;

/** The speed is read over the last moment before the release, so a finger that rests first has none. */
const SPEED_WINDOW_MS = 100;

/** How much of the finger's way the picture still follows where there is nothing to go to. */
const RESISTANCE = 0.55;

/** The part of the size a resisted picture never gets past, so the way back to the finger stays a number. */
const MOST_FOLLOWED = 0.9;

export interface Move {
  x: number;
  y: number;
}

/** Where the finger was, and when. */
export interface Sample extends Move {
  at: number;
}

/** What a drag does, settled by the way it starts: sideways to the next picture, down to close. */
export type DragKind = "sideways" | "down" | "none";

/** The kind of drag this move starts; undefined while it may still be a tap. */
export function dragKind(move: Move): DragKind | undefined {
  const across = Math.abs(move.x);
  const along = Math.abs(move.y);
  if (Math.max(across, along) < DRAG_START_PX) {
    return undefined;
  }
  if (across > along) {
    return "sideways";
  }
  return move.y > 0 ? "down" : "none";
}

/** The part of a drag's first move that went by before it counted as one. */
export function beforeDrag(move: Move): Move {
  return { x: beforeStart(move.x), y: beforeStart(move.y) };
}

function beforeStart(way: number): number {
  return Math.max(-DRAG_START_PX, Math.min(DRAG_START_PX, way));
}

/** How far the picture follows where there is nothing to go to: less with every px, never the whole `size`. */
export function resisted(distance: number, size: number): number {
  const pulled = Math.abs(distance) * RESISTANCE;
  const followed = size === 0 ? 0 : (pulled * size) / (pulled + size);
  return Math.sign(distance) * followed;
}

/** How fast the picture follows there, as a part of the finger's speed. */
export function resistedPace(distance: number, size: number): number {
  const pulled = Math.abs(distance) * RESISTANCE;
  return size === 0 ? 0 : RESISTANCE * (size / (pulled + size)) ** 2;
}

/** The other way round: how far the finger has gone when the picture has followed this far. */
export function pullBehind(followed: number, size: number): number {
  const shown = Math.min(Math.abs(followed), size * MOST_FOLLOWED);
  const pulled = size === 0 ? 0 : (shown * size) / (size - shown);
  return Math.sign(followed) * (pulled / RESISTANCE);
}

/** The speed at the last sample, in px per ms, each way. */
export function speedOf(samples: readonly Sample[]): Move {
  const last = samples.at(-1);
  if (last === undefined) {
    return { x: 0, y: 0 };
  }
  const first = samples.find((sample) => last.at - sample.at <= SPEED_WINDOW_MS) ?? last;
  const elapsed = Math.max(1, last.at - first.at);
  return { x: (last.x - first.x) / elapsed, y: (last.y - first.y) / elapsed };
}

/** A slower glide than this, against its average speed, would feel stuck when the finger lets go. */
const SLOWEST_START = 1.5;

/** The part of the glide's time in which it leaves that speed, and the part from which it lands. */
const LEAVE_PART = 0.25;
const LAND_PART = 0.35;

export interface Glide {
  /** How far the picture still has to go. */
  distance: number;
  /** The picture's speed that way as the finger let go, in px per ms; negative when it moved the other way. */
  speed: number;
  /** In ms. */
  duration: number;
}

/** A curve that starts at the speed the picture had, so letting go is not felt, and slows down to land. */
export function glideEasing(glide: Glide): string {
  const { distance, speed, duration } = glide;
  const start = distance === 0 ? 0 : (speed * duration) / distance;
  const slope = Math.max(SLOWEST_START, start);
  const leave = Math.min(LEAVE_PART, 1 / slope);
  const points = [leave.toFixed(3), (leave * slope).toFixed(3), LAND_PART, 1];
  return `cubic-bezier(${points.join(",")})`;
}

export interface Release {
  /** How far the finger is from its start, with its direction. */
  travel: number;
  speed: number;
  /** Past this the picture goes on without a flick. */
  limit: number;
}

/** Whether the picture goes on after the release; else it springs back. A flick back always springs back. */
export function goesOn(release: Release): boolean {
  const { travel, speed, limit } = release;
  const distance = Math.abs(travel);
  const onward = speed * Math.sign(travel);
  if (onward <= -FLICK_SPEED) {
    return false;
  }
  return distance > limit || (onward >= FLICK_SPEED && distance > FLICK_MIN_PX);
}
