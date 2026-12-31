import type { Reply } from "../actor-utils";

/** How long after a question that got no answer the next read follows: the backend can still be starting. */
const READ_AGAIN_MS = 3_000;

interface AskLastOptions<Summary> {
  read: () => Promise<Reply<Summary>>;
  /** Shows how things stand. */
  tell: (summary: Summary, options: AskOptions) => void;
}

interface AskOptions {
  /** It is asked again soon anyway: one that gets no answer is not followed by a read. */
  isRepeated?: boolean;
}

/**
 * Asks the backend something, and shows how things stand after it. Only the answer to the last question
 * counts: an older one can say what was put away since. The answer is false when it was not done.
 */
export function askLast<Summary>(options: AskLastOptions<Summary>) {
  const { read, tell } = options;
  let lastAsked = 0;

  return async function ask(
    question: () => Promise<Reply<Summary>>,
    how: AskOptions = {},
  ): Promise<boolean> {
    lastAsked += 1;
    const asked = lastAsked;
    const answer = await question().catch((error: unknown) => {
      console.error("computers: could not ask", error);
    });
    const isLast = asked === lastAsked;
    if (answer === undefined || answer[0]) {
      // It can have been done all the same, and an answer before this one was not shown.
      if (isLast && !how.isRepeated) setTimeout(() => void ask(read), READ_AGAIN_MS);
      return false;
    }
    if (isLast) tell(answer[1], how);
    return true;
  };
}
