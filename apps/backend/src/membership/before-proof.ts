/** The messages a connection sent before it proved whose it is. They wait on the connection, as text, and go with it. */

/** What a message counts for on top of its text, so that very many small ones are too much as well. */
const EACH = 1_000;
/**
 * The most that waits for one connection. An honest phone sends everything it owes in one burst, once it has our proof
 * and before we have its own. With every cap reached at once that is 1,000 albums for the own computer, as many
 * notes, 1,000 new phones, the computers of 500 people and 200 asks through a helper: about 4,000 messages and 7 MB of
 * text, so 11 million. A usual phone sends a few dozen. Photos never come this way, deleted ones neither.
 */
export const MAX_WAITING = 16_000_000;
/** The most that waits for all connections together: anybody can open many, each with a new key. */
export const MAX_WAITING_IN_ALL = 2 * MAX_WAITING;

export interface WaitingMessages {
  texts: string[];
  size: number;
}

export function noneWaiting(): WaitingMessages {
  return { texts: [], size: 0 };
}

export function addWaiting(waiting: WaitingMessages, message: unknown): void {
  const text = JSON.stringify(message);
  waiting.texts.push(text);
  waiting.size += EACH + text.length;
}

export function takeWaiting(waiting: WaitingMessages): unknown[] {
  const texts = waiting.texts.splice(0);
  waiting.size = 0;
  return texts.map((text): unknown => JSON.parse(text));
}

/** The connection to close when too much waits: the one with the most, so a flood goes before a friend. */
export function overWaitingLimit(
  all: Iterable<[number, { waiting: WaitingMessages }]>,
): number | undefined {
  let sum = 0;
  let most = 0;
  let fullest: number | undefined;
  for (const [conn, { waiting }] of all) {
    sum += waiting.size;
    if (waiting.size <= most) continue;
    most = waiting.size;
    fullest = conn;
  }
  return most > MAX_WAITING || sum > MAX_WAITING_IN_ALL ? fullest : undefined;
}
