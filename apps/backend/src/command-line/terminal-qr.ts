import qrcode from "qrcode-generator";

/** Light modules around the code. Phones read it with two; the standard asks for four. */
const QUIET_ZONE = 2;
/** Black on white by their fixed numbers: a terminal's own black and white can be any colours. */
const BLACK_ON_WHITE = "\u001B[38;5;16;48;5;231m";
const RESET = "\u001B[0m";

interface HalvesOptions {
  isBottomDark: boolean;
}

/** One character shows two modules, one above the other: characters are about twice as high as wide. */
function halves(isTopDark: boolean, options: HalvesOptions): string {
  const { isBottomDark } = options;
  if (isTopDark) return isBottomDark ? "█" : "▀";
  return isBottomDark ? "▄" : " ";
}

/** The QR code for `text` as the lines a terminal shows. */
export function terminalQr(text: string): string[] {
  // The least error correction: a screen has no stains, and a small code fits in a window.
  const code = qrcode(0, "L");
  code.addData(text);
  code.make();
  const size = code.getModuleCount();
  function isDark(row: number, column: number): boolean {
    const isInside = row >= 0 && column >= 0 && row < size && column < size;
    return isInside && code.isDark(row, column);
  }
  const lines: string[] = [];
  for (let row = -QUIET_ZONE; row < size + QUIET_ZONE; row += 2) {
    let line = "";
    for (let column = -QUIET_ZONE; column < size + QUIET_ZONE; column += 1) {
      line += halves(isDark(row, column), { isBottomDark: isDark(row + 1, column) });
    }
    lines.push(`${BLACK_ON_WHITE}${line}${RESET}`);
  }
  return lines;
}
