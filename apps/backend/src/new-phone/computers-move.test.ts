import { beforeEach, expect, it } from "vite-plus/test";
import type { DeviceListText, ListedComputer } from "../devices/device-texts";
import type { KnownDevices } from "../devices/known-devices";
import { type ComputersMove, createComputersMove } from "./computers-move";

const OLD = "a".repeat(64);
const NEW = "b".repeat(64);
const MAC = "c".repeat(64);
const LAPTOP = "d".repeat(64);

interface PersonOptions {
  computers: string[];
  shutOut?: string[];
}

/** What a phone signed, with a word of each computer. */
function devicesOf(person: string, options: PersonOptions): KnownDevices {
  const { computers, shutOut = [] } = options;
  const signed = { text: "", publicKey: "", signature: "" };
  const listed: ListedComputer[] = computers.map((identity) => ({ identity, name: "Computer" }));
  const list = { v: 1, person, from: person, counter: 1, computers: listed, shutOut } as const;
  const words = [...computers, ...shutOut].map((from) => {
    return [from, { signed, said: { v: 1, person, from, counter: 1 } }] as const;
  });
  const said: DeviceListText = { ...list, shutOut };
  return {
    [person]: { lists: [{ signed, said }], words: Object.fromEntries(words), shutOut, proofs: [] },
  };
}

let own: string;
let known: KnownDevices;
let person: string;
let isShutOut: boolean;
let replaced: { old: string; computer: string } | undefined;
let speaker: string;
let lister: string;
let signed: string[][];
let words: string[];
let move: ComputersMove;

beforeEach(() => {
  own = NEW;
  known = devicesOf(OLD, { computers: [MAC, LAPTOP] });
  person = NEW;
  isShutOut = false;
  replaced = { old: OLD, computer: LAPTOP };
  speaker = NEW;
  lister = OLD;
  signed = [];
  words = [];
  move = createComputersMove({
    ownIdentity: () => own,
    devices: {
      known: () => known,
      whose: () => ({ person, isShutOut }),
      signList(next) {
        const list = next();
        if (typeof list === "string") return Promise.resolve(list);
        const computers = list.computers.map(({ identity }) => identity);
        signed.push(computers);
        known = { ...known, ...devicesOf(NEW, { computers, shutOut: [...list.shutOut] }) };
        move.mayMove();
        return Promise.resolve(undefined);
      },
    },
    replaced: () => replaced,
    listedBy: (phone) => (phone === NEW ? lister : phone),
    phoneNow: () => speaker,
    giveWord(phone) {
      words.push(phone);
      return Promise.resolve();
    },
    log() {},
  });
});

async function moved(): Promise<void> {
  move.mayMove();
  await new Promise((done) => setTimeout(done, 0));
}

it("puts the lost phone's computers on the new one's list, the one that named it first", async () => {
  await moved();
  expect(signed).toEqual([[LAPTOP, MAC]]);
});

it("takes none that the lost phone adds after it was replaced", async () => {
  await moved();
  known = { ...known, ...devicesOf(OLD, { computers: [MAC, LAPTOP, "e".repeat(64)] }) };
  await moved();
  expect(signed).toEqual([[LAPTOP, MAC]]);
});

it("does not take back one the new phone shut out, nor one the lost phone did", async () => {
  replaced = { old: OLD, computer: MAC };
  known = {
    ...devicesOf(OLD, { computers: [MAC], shutOut: [LAPTOP] }),
    ...devicesOf(NEW, { computers: [], shutOut: [MAC] }),
  };
  await moved();
  expect(signed).toEqual([]);
});

it("takes none before it took the lost phone's place", async () => {
  replaced = undefined;
  await moved();
  expect([signed, words]).toEqual([[], []]);
});

it("gives the new phone the computer's word once that one lists it", async () => {
  own = MAC;
  person = OLD;
  replaced = undefined;
  await moved();
  expect(words).toEqual([]);
  known = { ...known, ...devicesOf(NEW, { computers: [MAC] }) };
  await moved();
  expect(words).toEqual([NEW]);
  isShutOut = true;
  await moved();
  expect(words).toEqual([NEW]);
});

it("takes a computer that was off, and gave the lost phone no word yet", async () => {
  const listed = devicesOf(OLD, { computers: [MAC, LAPTOP] })[OLD];
  const heard = devicesOf(OLD, { computers: [LAPTOP] })[OLD];
  if (listed && heard) known = { [OLD]: { ...listed, words: heard.words } };
  await moved();
  expect(signed).toEqual([[LAPTOP, MAC]]);
});

it("takes each computer once when the lost phone signed two lists", async () => {
  const one = devicesOf(OLD, { computers: [MAC, LAPTOP] })[OLD];
  const two = devicesOf(OLD, { computers: [LAPTOP, MAC] })[OLD];
  if (one && two) known = { [OLD]: { ...one, lists: [...one.lists, ...two.lists] } };
  await moved();
  expect(signed).toEqual([[LAPTOP, MAC]]);
});

it("says which computers come later, until the new phone has a list with them", () => {
  known = devicesOf(OLD, { computers: [MAC], shutOut: [LAPTOP] });
  expect(move.toCome().map(({ identity }) => identity)).toEqual([MAC]);
  lister = NEW;
  expect(move.toCome()).toEqual([]);
});
