import qrcode from "qrcode-generator";
import { expect, test } from "vite-plus/test";
import { terminalQr } from "./terminal-qr";

const LINK = "https://anderscan.github.io/justus/join/#c=5&m=c&n=Home%20Mac&v=1";
const HALVES: Record<string, [string, string] | undefined> = {
  " ": [".", "."],
  "▀": ["#", "."],
  "▄": [".", "#"],
  "█": ["#", "#"],
};

/** The modules a camera sees, a row per line. */
function seen(lines: string[]): string[] {
  return lines.flatMap((line) => {
    // oxlint-disable-next-line no-control-regex
    const shown = Array.from(line.replace(/\u001B\[[\d;]*m/g, ""));
    let upper = "";
    let lower = "";
    for (const mark of shown) {
      const [top, bottom] = HALVES[mark] ?? ["?", "?"];
      upper += top;
      lower += bottom;
    }
    return [upper, lower];
  });
}

test("a camera sees every module, with two light ones around them", () => {
  const code = qrcode(0, "L");
  code.addData(LINK);
  code.make();
  const size = code.getModuleCount();
  const light = ".".repeat(size + 4);
  const rows: string[] = [light, light];
  for (let row = 0; row < size; row += 1) {
    let modules = "";
    for (let column = 0; column < size; column += 1) {
      modules += code.isDark(row, column) ? "#" : ".";
    }
    rows.push(`..${modules}..`);
  }
  // The number of modules is odd, and a character shows two: one more light row at the end.
  rows.push(light, light, light);
  expect(seen(terminalQr(LINK))).toEqual(rows);
});
