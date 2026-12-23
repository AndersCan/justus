/** Browsers count two taps within half a second as a double tap. */
const DOUBLE_TAP_MS = 500;
/** How far a finger strays between the two taps of a double tap. */
const DOUBLE_TAP_PX = 24;

interface Press {
  /** The thing the pressed button acts on. */
  id: string;
  at: number;
  x: number;
  y: number;
}

/**
 * For a button whose press takes its row away, so that the next row slides under the finger.
 * Answers false for the rest of a double tap, or of a held key, that lands on that next row.
 */
export function pressFilter(): (press: Press) => boolean {
  let last: Press | undefined;
  return (press) => {
    const isRepeat = last !== undefined && last.id !== press.id && isSameTap(last, press);
    // A repeat keeps the first row's id: a held key goes on for as long as it is held.
    last = isRepeat && last !== undefined ? { ...press, id: last.id } : press;
    return !isRepeat;
  };
}

function isSameTap(first: Press, second: Press): boolean {
  const distance = Math.hypot(second.x - first.x, second.y - first.y);
  // The phone's clock may be set back between the two.
  return Math.abs(second.at - first.at) < DOUBLE_TAP_MS && distance <= DOUBLE_TAP_PX;
}
