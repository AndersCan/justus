/**
 * Every order of what a phone can learn about Ben, on the machine the app runs.
 * The Admin's word is a row of numbered notes; each phone hears any of them, in
 * any order, more than once, with restarts in between.
 */
import { expect, it } from "vite-plus/test";
import {
  isGivenAlbum,
  NOBODY,
  parseStanding,
  type PersonActor,
  personInAlbumMachine,
  type Standing,
  standingOf,
} from "./person-in-album-machine";

type Input = Parameters<PersonActor["send"]>[0];

/** What the Admin did in the end: let Ben in (1), out (2), in again (3), out again (4). */
const NOTES = [1, 2, 3, 4].map((counter) => ({
  counter,
  says: counter % 2 === 1 ? ("in" as const) : ("out" as const),
}));

type Source = "note" | "lists";

interface Step {
  name: string;
  input: Input;
  source: Source;
  /** Which of the Admin's words it comes from. */
  word: number;
  /** Being off the lists has no number, so the phone cannot tell how new that is. */
  isNumbered: boolean;
}

/** What a phone that is not the Admin's can hear about one word: the note, and the lists as they were then. */
function stepsOf({ counter, says }: (typeof NOTES)[number]): Step[] {
  const word = counter;
  const note: Step = {
    name: `note ${says} ${word}`,
    input: { type: "noteHeard", payload: { says, counter } },
    source: "note",
    word,
    isNumbered: true,
  };
  const lists = { source: "lists", word } as const;
  if (says === "in") {
    const input = { type: "listsRead", payload: { says: "listed" } } as const;
    return [note, { ...lists, name: `lists ${word}: listed`, input, isNumbered: false }];
  }
  const out = { type: "listsRead", payload: { says: "removed", counter } } as const;
  const off = { type: "listsRead", payload: { says: "absent" } } as const;
  return [
    note,
    { ...lists, name: `lists ${word}: removed`, input: out, isNumbered: true },
    { ...lists, name: `lists ${word}: not there`, input: off, isNumbered: false },
  ];
}

/** What the phone has heard so far. The numbers name the Admin's words; 0 for none. */
interface Place {
  standing: Standing;
  /** The newest word that came with its number. */
  newest: number;
  /** The newest note. */
  note: number;
  /** The lists read last: a phone never reads an older version than before. */
  lists: number;
  path: string[];
}

/** Saved and loaded, as at an app start. */
function restart(standing: Standing): Standing {
  const loaded = parseStanding(JSON.parse(JSON.stringify(standing)));
  if (loaded === undefined) throw new Error("a saved standing did not load");
  return loaded;
}

/** What is wrong in this place, if anything. */
function faultOf({ standing, newest, note, lists }: Place): string | undefined {
  const isGiven = isGivenAlbum(standing.name);
  const isOut = newest > 0 && newest % 2 === 0;
  if (isOut && isGiven) return "gets the album, and the newest word is out";
  const isHeardInFull = newest % 2 === 1 && note === newest && lists === newest;
  if (isHeardInFull && !isGiven) return "is refused, and the note and the lists say in";
  return undefined;
}

function after(place: Place, step: Step): Place {
  const actor = personInAlbumMachine.create({ start: restart(place.standing) });
  actor.send(step.input);
  const { source, word, isNumbered, name } = step;
  return {
    standing: standingOf(actor),
    newest: isNumbered ? Math.max(place.newest, word) : place.newest,
    note: source === "note" ? Math.max(place.note, word) : place.note,
    lists: source === "lists" ? word : place.lists,
    path: [...place.path, name],
  };
}

it("Ben gets the album only while the newest word a phone heard is in, in every order of hearing", () => {
  const steps = NOTES.flatMap(stepsOf);
  const wrong: string[] = [];
  const seen = new Set<string>();
  const start: Place = { standing: NOBODY, newest: 0, note: 0, lists: 0, path: [] };
  const queue = [start];
  for (let place = queue.shift(); place !== undefined; place = queue.shift()) {
    const { path, ...rest } = place;
    const key = JSON.stringify(rest);
    if (seen.has(key)) continue;
    seen.add(key);
    const fault = faultOf(place);
    if (fault !== undefined) {
      wrong.push(`${path.join(" > ")}: Ben ${fault}`);
      continue;
    }
    for (const step of steps) {
      if (step.source === "lists" && step.word < place.lists) continue;
      queue.push(after(place, step));
    }
  }
  expect(wrong).toEqual([]);
  // Fewer means that the search no longer gets anywhere.
  expect(seen.size).toBeGreaterThan(50);
});
