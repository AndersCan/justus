/** Blocks from `start` up to, not including, `end`. */
export type Run = { start: number; end: number };

export type MarkerCore = {
  length: number;
  setUserData(key: string, value: Uint8Array): Promise<unknown>;
  getUserData(key: string): Promise<Uint8Array | undefined>;
};

type Claim = { writer: object; run: Run };
type Release = { writer: object; left?: Run };
type ForgetOptions = { runs: Run[] };
type State = {
  /** The blocks of each write under way in this process. */
  open: Map<object, Run>;
  /** Blocks of writes that are over but could not clean up. Undefined until read from disk. */
  left: Run[] | undefined;
  /** Saves run one after another, so an older list never replaces a newer one. */
  saves: Promise<unknown>;
};

// Local-only marker, never replicated: the runs of every write that has not ended, as JSON.
const MARKER_KEY = "justus/open-writes";
/** By core: an own drive is opened by one Hyperdrive at a time, which has one blob core. */
const states = new WeakMap<MarkerCore, State>();

/** Saves that `writer` owns `run`. Call it before the append, so a kill during it is found later. */
export async function claimRun(core: MarkerCore, claim: Claim): Promise<void> {
  await leftRuns(core);
  stateOf(core).open.set(claim.writer, claim.run);
  await save(core);
}

/** The writer is over. `left` is what it wrote and could not clear; the next sweep does. */
export async function releaseWriter(core: MarkerCore, options: Release): Promise<void> {
  const state = stateOf(core);
  if (!state.open.delete(options.writer)) return;
  if (options.left) state.left?.push(options.left);
  await save(core);
}

/** Runs of writes that never ended. A write still under way in this process is not one of them. */
export async function leftRuns(core: MarkerCore): Promise<Run[]> {
  const state = stateOf(core);
  if (state.left === undefined) {
    /**
     * A run is saved before its append, so it can end past the core. Blocks added from here on
     * are not its own.
     */
    const { length } = core;
    const saved = await readMarker(core);
    state.left ??= saved.map((run) => ({ start: run.start, end: Math.min(run.end, length) }));
  }
  return [...state.left];
}

export async function forgetRuns(core: MarkerCore, options: ForgetOptions): Promise<void> {
  const state = stateOf(core);
  state.left = state.left?.filter((run) => !options.runs.includes(run));
  await save(core);
}

function stateOf(core: MarkerCore): State {
  const known = states.get(core);
  if (known) return known;
  const fresh: State = { open: new Map(), left: undefined, saves: Promise.resolve() };
  states.set(core, fresh);
  return fresh;
}

function save(core: MarkerCore): Promise<void> {
  const state = stateOf(core);
  const saving = state.saves.then(async () => {
    const runs = [...(state.left ?? []), ...state.open.values()];
    const marker = runs.length === 0 ? "" : JSON.stringify(runs);
    await core.setUserData(MARKER_KEY, Buffer.from(marker));
  });
  state.saves = saving.catch(() => undefined);
  return saving;
}

/** A marker that is not a list of runs counts as empty: it must not stop every later write. */
async function readMarker(core: MarkerCore): Promise<Run[]> {
  const saved = await core.getUserData(MARKER_KEY);
  if (!saved || saved.length === 0) return [];
  const runs = parseJson(Buffer.from(saved).toString());
  return Array.isArray(runs) ? runs.filter(isRun) : [];
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isRun(run: unknown): run is Run {
  if (typeof run !== "object" || run === null) return false;
  if (!("start" in run) || !("end" in run)) return false;
  return Number.isInteger(run.start) && Number.isInteger(run.end);
}
