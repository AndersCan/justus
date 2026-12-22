import type { LoopbackRouteHandler } from "@ekrooh/bare/runtime";

export type Client = {
  left(): boolean;
  onLeave(listener: () => void): void;
  /** Resolves when the client can take more, or when it left. */
  send(bytes: Uint8Array): Promise<void>;
};

/** Follows whether the other end of `response` is still there and can take bytes. */
export function watchClient(response: Parameters<LoopbackRouteHandler>[1]): Client {
  let left = false;
  const listeners: (() => void)[] = [];
  let resume = () => {};
  response.on("close", () => {
    left = true;
    resume();
    for (const listener of listeners) listener();
  });
  response.on("drain", () => resume());
  // The client went away mid-answer: expected. Unhandled, it would end the backend.
  response.on("error", () => {});
  return {
    left: () => left,
    onLeave(listener) {
      listeners.push(listener);
    },
    send(bytes) {
      if (left) return Promise.resolve();
      return new Promise((resolve) => {
        resume = resolve;
        if (response.write(bytes)) resolve();
      });
    },
  };
}
