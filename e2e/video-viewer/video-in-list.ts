import type { Page } from "@playwright/test";
import type { Photo } from "../../packages/core/src/photos/types.ts";

/** Frame prefix: version, type, header length in 2 bytes, payload length in 3. */
const PREFIX_BYTES = 7;
const HEADER_LENGTH_AT = 2;

/**
 * Nobody can add a video yet, so the backend's own list gets one: every message that carries the
 * photo called `name` passes through `change` on its way to the page. All else is untouched.
 */
export async function changePhotoInList(
  page: Page,
  options: { name: string; change: Partial<Photo> },
): Promise<void> {
  const { name, change } = options;

  function changed(_key: string, value: unknown): unknown {
    const isThePhoto =
      value instanceof Object && "name" in value && value.name === name && "mime" in value;
    return isThePhoto ? Object.assign(value, change) : value;
  }

  function rewrite(frame: Buffer): Buffer {
    const headerEnd = PREFIX_BYTES + frame.readUInt16BE(HEADER_LENGTH_AT);
    const text = frame.toString("utf8", PREFIX_BYTES, headerEnd);
    if (!text.includes(JSON.stringify(name))) return frame;
    const header = Buffer.from(JSON.stringify(JSON.parse(text, changed)));
    const prefix = Buffer.from(frame.subarray(0, PREFIX_BYTES));
    prefix.writeUInt16BE(header.length, HEADER_LENGTH_AT);
    return Buffer.concat([prefix, header, frame.subarray(headerEnd)]);
  }

  await page.routeWebSocket(/.*/, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => {
      socket.send(typeof message === "string" ? message : rewrite(message));
    });
  });
}
