import { left, right } from "../screens/either.ts";
import type { Either } from "../screens/either.ts";

export interface CommitStatus {
  context: string;
  state: string;
  /** Milliseconds since the epoch. */
  createdAt: number;
  description: string;
  login: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Reads one entry of the statuses API. Any missing or wrongly typed field refuses the whole list. */
export function readStatus(value: unknown): Either<string, CommitStatus> {
  if (!isRecord(value)) return left("a status is not an object");
  const { context, state, created_at: createdAt, description, creator } = value;
  if (typeof context !== "string" || typeof state !== "string") {
    return left("a status has no context or state");
  }
  if (typeof createdAt !== "string" || Number.isNaN(Date.parse(createdAt))) {
    return left(`a status has no usable created_at: ${String(createdAt)}`);
  }
  const hasDescription = description !== undefined && description !== null;
  if (hasDescription && typeof description !== "string") {
    return left("a status description is not text");
  }
  const hasCreator = creator !== undefined && creator !== null;
  if (hasCreator && !isRecord(creator)) {
    return left("a status creator is not an object");
  }
  const login = isRecord(creator) ? creator.login : undefined;
  const hasLogin = login !== undefined && login !== null;
  if (hasLogin && typeof login !== "string") {
    return left("a status creator login is not text");
  }
  return right({
    context,
    state,
    createdAt: Date.parse(createdAt),
    description: typeof description === "string" ? description : "",
    login: typeof login === "string" ? login : "",
  });
}

/** Parses the statuses API response: a JSON list of statuses. Any bad entry gives a `left`. */
export function parseStatuses(text: string): Either<string, CommitStatus[]> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return left("the statuses response is not JSON");
  }
  if (!Array.isArray(parsed)) return left("the statuses response is not a list");
  const statuses: CommitStatus[] = [];
  for (const entry of parsed) {
    const status = readStatus(entry);
    if (!status.ok) return left(status.error);
    statuses.push(status.value);
  }
  return right(statuses);
}
