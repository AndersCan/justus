/** The frame the join drawing is measured against, in px. */
export const frame = { width: 632, height: 464 };

/**
 * Screens a drawing covers: its `clamp(floor, 100%, cap)` width against the frame, at its aspect ratio.
 * Unrounded: the bar compares this value, and only a message may round it.
 * Rem and em are sized at `pixelsPerRem`, because the browser's root font decides how wide the drawing is.
 */
export function screensCovered(options: {
  style: string;
  svgWidth: number;
  svgHeight: number;
  pixelsPerRem: number;
}): number {
  const { style, svgWidth, svgHeight, pixelsPerRem } = options;
  /** The px value of a `--name: <n>rem|em` custom property in the drawing's style. */
  function lengthIn(name: string): number {
    const match = new RegExp(`--${name}:\\s*([\\d.]+)(rem|em)`).exec(style);
    if (match === null) throw new Error(`no --${name} in the drawing's style`);
    return Number(match[1]) * pixelsPerRem;
  }
  const width = Math.max(lengthIn("graph-floor"), Math.min(frame.width, lengthIn("graph-cap")));
  const height = (width * svgHeight) / svgWidth;
  return (width * height) / (frame.width * frame.height);
}

/**
 * Keys a Context panel lists against the keys of a runtime context: a key the panel lacks, or one it
 * shows that the context does not hold. Both sides come from the same running machine, so a field
 * added to the initial literal shows up here even if the type never changed.
 */
export function contextKeyDiff(
  runtimeContext: object,
  shown: readonly string[],
): { missing: string[]; extra: string[] } {
  const keys = Object.keys(runtimeContext);
  return {
    missing: keys.filter((key) => !shown.includes(key)).sort(),
    extra: shown.filter((name) => !keys.includes(name)).sort(),
  };
}
