import c from "compact-encoding";
import Protomux from "protomux";
import type { ChannelMessage } from "../membership/records.ts";

/** Protomux protocol carrying an Admin's answer to a join ask. */
export const ANSWER_PROTOCOL = "justus/answer/v1";

interface PeerConnection {
  destroy(): void;
}

/**
 * Opens the answer channel on `conn` (call after `corestore.replicate(conn)` so
 * both share one muxer). `onAnswer` gets the raw decoded value: the caller
 * validates it with `parseAnswer` and ties it to the connection's identity.
 * `send` returns false when the channel is not open yet or is closed.
 * A message that cannot be read closes the connection.
 */
export function openAnswers(
  conn: PeerConnection,
  onAnswer: (value: unknown) => void,
): { send(message: ChannelMessage): boolean } {
  const mux = Protomux.from(conn);
  let message: { send(value: unknown): boolean } | null = null;
  let open = false;
  const channel = mux.createChannel({
    protocol: ANSWER_PROTOCOL,
    unique: true,
    onopen() {
      open = true;
    },
    onclose() {
      open = false;
    },
  });
  // Already open on this connection.
  if (!channel) return { send: () => false };
  message = channel.addMessage({
    // The same bytes as `c.json`, parsed here.
    encoding: c.string,
    onmessage(text: string) {
      try {
        onAnswer(JSON.parse(text));
      } catch {
        conn.destroy();
      }
    },
  });
  channel.open();
  return {
    send(value) {
      if (!open || message === null) return false;
      // Its false only says that the stream is full for now: the message is on its way all the same.
      message.send(JSON.stringify(value));
      return true;
    },
  };
}
