import type { Page } from "@playwright/test";
import type { Photo } from "../../packages/core/src/photos/types.ts";

/** Frame prefix: version, type, header length in 2 bytes, payload length in 3. */
const PREFIX_BYTES = 7;
const HEADER_LENGTH_AT = 2;

/** A photo in the list by its name, and what changes in it. */
export interface PhotoChange {
  name: string;
  change: Partial<Photo>;
}

/** The photos to change, each with its name in the list. */
export interface ChangePhotosOptions {
  photos: PhotoChange[];
}

/**
 * Nobody can add a video yet, so the backend's own list gets one: every message that carries a
 * photo called `name` passes through its `change` on its way to the page. All else is untouched.
 */
export async function changePhotosInList(page: Page, options: ChangePhotosOptions): Promise<void> {
  // Changes that name the same photo are merged, the later one winning.
  const changes = new Map<string, Partial<Photo>>();
  for (const { name, change } of options.photos) {
    changes.set(name, { ...changes.get(name), ...change });
  }

  function changed(_key: string, value: unknown): unknown {
    const isAPhoto = value instanceof Object && "name" in value && "mime" in value;
    if (!isAPhoto) return value;
    const change = changes.get(String(value.name));
    return change === undefined ? value : Object.assign({}, value, change);
  }

  function rewrite(frame: Buffer): Buffer {
    const headerEnd = PREFIX_BYTES + frame.readUInt16BE(HEADER_LENGTH_AT);
    const text = frame.toString("utf8", PREFIX_BYTES, headerEnd);
    if (![...changes.keys()].some((name) => text.includes(JSON.stringify(name)))) return frame;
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
