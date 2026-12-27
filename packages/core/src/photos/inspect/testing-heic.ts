import { ascii, joined, type Size, u16, u32, u8 } from "./testing-photo";

/** Small HEIC files built in code, for the tests of this folder. */

export function box(type: string, ...body: Uint8Array[]): Uint8Array {
  const content = joined(...body);
  return joined(u32(content.length + 8), ascii(type), content);
}

function fullBox(type: string, ...body: Uint8Array[]): Uint8Array {
  return box(type, u32(0), ...body);
}

function countBits(value: number): string {
  const digits = (value + 1).toString(2);
  return "0".repeat(digits.length - 1) + digits;
}

/** An hvcC box with one sequence header that codes this size. */
export function hvcC(size: Size): Uint8Array {
  const start = `${"0".repeat(7)}1${"0".repeat(96)}`;
  const counts = [0, 1, size.width, size.height].map(countBits).join("");
  const bits = `${start}${counts}1`;
  const bytes: number[] = [];
  let zeros = 0;
  for (let at = 0; at < bits.length; at += 8) {
    const byte = Number.parseInt(bits.slice(at, at + 8).padEnd(8, "0"), 2);
    if (zeros >= 2 && byte <= 3) {
      bytes.push(3);
      zeros = 0;
    }
    bytes.push(byte);
    zeros = byte === 0 ? zeros + 1 : 0;
  }
  const unit = joined(u8(0x42, 1), Uint8Array.from(bytes));
  return box("hvcC", new Uint8Array(22), u8(1, 33), u16(1, unit.length), unit);
}

export function ispe(size: Size): Uint8Array {
  return fullBox("ispe", u32(size.width, size.height));
}

/** Shows a part of this size from the middle. */
export function clap(size: Size): Uint8Array {
  return box("clap", u32(size.width, 1, size.height, 1, 0, 1, 0, 1));
}

export function auxC(purpose: string): Uint8Array {
  return fullBox("auxC", ascii(`${purpose}\0`));
}

export interface TestItem {
  id: number;
  type: string;
  properties: Uint8Array[];
  /** Data kept in the header, as grids do. */
  inline?: Uint8Array;
}

export interface TestReference {
  type: string;
  from: number;
  to: number[];
}

export interface HeicOptions {
  items: TestItem[];
  references?: TestReference[];
  /** Names one property, by its number, this many times more for the first item. */
  repeat?: { property: number; times: number };
  brands?: string[];
  /** Boxes after the picture data. */
  after?: Uint8Array[];
}

export function photoItem(id: number, size: Size): TestItem {
  return { id, type: "hvc1", properties: [ispe(size), hvcC(size)] };
}

export function gridItem(id: number, options: Size & { rows: number; columns: number }): TestItem {
  const inline = joined(
    u8(0, 0, options.rows - 1, options.columns - 1),
    u16(options.width, options.height),
  );
  return { id, type: "grid", properties: [ispe(options)], inline };
}

/** The first item is the main picture. Items that hold the very same property share it in the file. */
export function heic(options: HeicOptions): Uint8Array {
  const { items, references = [], brands = ["heic", "mif1", "heic"], after = [], repeat } = options;
  const [main, ...others] = brands;
  const infes: Uint8Array[] = [];
  const properties: Uint8Array[] = [];
  const assigned: Uint8Array[] = [];
  const places: Uint8Array[] = [];
  const inline: Uint8Array[] = [];
  let inlineBytes = 0;
  for (const { id, type, properties: own, inline: data } of items) {
    infes.push(box("infe", u8(2, 0, 0, 0), u16(id, 0), ascii(type), u8(0)));
    for (const property of own) if (!properties.includes(property)) properties.push(property);
    const numbers = own.map((property) => properties.indexOf(property) + 1);
    assigned.push(u16(id), u8(own.length), Uint8Array.from(numbers));
    if (data === undefined) continue;
    places.push(joined(u16(id, 1, 0, 1), u32(inlineBytes, data.length)));
    inline.push(data);
    inlineBytes += data.length;
  }
  const lists = [joined(u32(items.length), ...assigned)];
  if (repeat !== undefined) {
    const entry = joined(
      u16(items[0]?.id ?? 0),
      u8(255),
      new Uint8Array(255).fill(repeat.property),
    );
    const count = Math.ceil(repeat.times / 255);
    lists.push(joined(u32(count), ...Array.from({ length: count }, () => entry)));
  }
  const ipmas = lists.map((list) => fullBox("ipma", list));
  const refs = references.map(({ type, from, to }) => box(type, u16(from, to.length, ...to)));
  const meta = fullBox(
    "meta",
    fullBox("pitm", u16(items[0]?.id ?? 0)),
    fullBox("iinf", u16(items.length), ...infes),
    box("iprp", box("ipco", ...properties), ...ipmas),
    fullBox("iref", ...refs),
    box("iloc", u8(1, 0, 0, 0, 0x44, 0), u16(places.length), ...places),
    box("idat", ...inline),
  );
  const ftyp = box("ftyp", ascii(main ?? ""), u32(0), ascii(others.join("")));
  return joined(ftyp, meta, box("mdat", u8(1, 2, 3)), ...after);
}
