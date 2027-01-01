import { type P2pLog, short } from "../../p2p-log";
import { FULL_LADDER_MS, nextLook, RESTART_LADDER_MS } from "./look-ladder";

/** What the search for a topic needs from who asked for it. */
export interface Wanted {
  /** Whether the album's drive has a peer: then the search only watches. */
  hasPeer: () => boolean;
  /** For the log only. */
  info: { drive: string; peers?: () => number | undefined } | undefined;
}

export interface SearchLoopOptions {
  /** Looks the topic up once. It never throws. */
  lookUp(topic: string): void;
  /** Whether the topic is still joined; when not, its search ends. */
  isJoined(topic: string): boolean;
  /** Whether anything on the network answers. */
  isOnline(): boolean;
  log: P2pLog;
}

export interface SearchLoop {
  /** Remembers what is wanted for the topic and searches for its peers. */
  find(topic: string, wanted: Wanted): void;
  /** Ends the topic's search and forgets that it was wanted. */
  forget(topic: string): void;
  /** Searches again, from the first step, for every topic wanted, also those that gave up. */
  findAgain(): void;
  /** The network changed or came back: searches again, from a shorter ladder, where nobody is connected. */
  startOver(reason: string): void;
  /** How many timers run, for `debug()`. */
  timerCount(): number;
  /** Ends every search. Nothing runs after it. */
  stop(): void;
}

/**
 * Searches for peers, one timer per topic, and looks each topic up along a ladder of waits
 * until a peer shows up or the ladder runs out. A topic whose drive has a peer is only watched.
 * A caller must know that a topic whose ladder ran out is searched again only by `find`,
 * `findAgain` or `startOver`, and that `stop` ends everything for good.
 */
export function createSearchLoop(options: SearchLoopOptions): SearchLoop {
  const START_MS = 500;
  const WATCH_MS = 5000;

  interface Search {
    topic: string;
    wanted: Wanted;
    ladder: readonly number[];
    /** Index in `ladder` of the next lookup. */
    at: number;
    state: "searching" | "watching";
    /** Milliseconds until the next timer. */
    wait: number;
    timer: ReturnType<typeof setTimeout> | undefined;
  }

  interface BeginPlan {
    wanted: Wanted;
    ladder: readonly number[];
  }

  /** One timer per topic that is searching or watching; a topic that gave up has none. */
  const searches = new Map<string, Search>();
  /** The last `wanted` per topic, kept after its search ends, until `forget`. */
  const remembered = new Map<string, Wanted>();
  let phase: "open" | "stopped" = "open";

  function arm(search: Search) {
    clearTimeout(search.timer);
    search.timer = setTimeout(() => tick(search), search.wait);
  }

  function begin(topic: string, plan: BeginPlan) {
    const existing = searches.get(topic);
    if (existing) {
      existing.wanted = plan.wanted;
      existing.ladder = plan.ladder;
      existing.at = 0;
      existing.wait = START_MS;
      arm(existing);
      return;
    }
    const fresh: Search = {
      topic,
      wanted: plan.wanted,
      ladder: plan.ladder,
      at: 0,
      state: "searching",
      wait: START_MS,
      timer: undefined,
    };
    searches.set(topic, fresh);
    arm(fresh);
  }

  function find(topic: string, wanted: Wanted) {
    if (phase === "stopped") return;
    remembered.set(topic, wanted);
    const search = searches.get(topic);
    if (!search) {
      begin(topic, { wanted, ladder: FULL_LADDER_MS });
      return;
    }
    search.wanted = wanted;
    if (search.state === "searching") search.at = 0;
  }

  function findAgain() {
    if (phase === "stopped") return;
    for (const [topic, wanted] of remembered) find(topic, wanted);
  }

  function startOver(reason: string) {
    if (phase === "stopped") return;
    let topics = 0;
    for (const [topic, wanted] of remembered) {
      if (!options.isJoined(topic)) continue;
      if (searches.get(topic)?.state === "watching") continue;
      begin(topic, { wanted, ladder: RESTART_LADDER_MS });
      topics += 1;
    }
    if (topics > 0) options.log("rediscover.restart", { reason, topics });
  }

  function forget(topic: string) {
    if (phase === "stopped") return;
    remembered.delete(topic);
    const search = searches.get(topic);
    if (!search) return;
    clearTimeout(search.timer);
    searches.delete(topic);
  }

  function tick(search: Search) {
    if (!options.isJoined(search.topic)) {
      searches.delete(search.topic);
      return;
    }
    if (search.wanted.hasPeer()) {
      search.state = "watching";
      search.wait = WATCH_MS;
      arm(search);
      return;
    }
    if (search.state === "watching") {
      search.state = "searching";
      search.ladder = FULL_LADDER_MS;
      search.at = 0;
    }
    look(search);
  }

  function look(search: Search) {
    const { topic } = search;
    const { info } = search.wanted;
    options.log("rediscover.attempt", {
      drive: short(info?.drive),
      topic: short(topic),
      n: search.at + 1,
      peers: info?.peers?.(),
    });
    options.lookUp(topic);
    const next = nextLook(search.ladder, { done: search.at, isOnline: options.isOnline() });
    const delay = next === undefined ? undefined : search.ladder[next];
    if (next === undefined || delay === undefined) {
      options.log("rediscover.giveup", { drive: short(info?.drive), topic: short(topic) });
      searches.delete(topic);
      return;
    }
    search.at = next;
    search.wait = delay;
    arm(search);
  }

  function timerCount(): number {
    return searches.size;
  }

  function stop() {
    if (phase === "stopped") return;
    phase = "stopped";
    for (const search of searches.values()) clearTimeout(search.timer);
    searches.clear();
  }

  return { find, forget, findAgain, startOver, timerCount, stop };
}
