import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

const CLIP = readFileSync(new URL("../fixtures/video/clip.mp4", import.meta.url));
const POSTER = readFileSync(new URL("../fixtures/video/poster.jpg", import.meta.url));

/** Four times the clip's own rate: play never starves, and a cut comes before the whole file is sent. */
const CHUNK_BYTES = 3_200;
const CHUNK_EVERY_MS = 50;

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };

/** The committed clip: 20 seconds of a test picture in H.264 with a tone in AAC. */
export const clip = { bytes: CLIP.length, durationMs: 20_000, width: 320, height: 180 };

export interface MediaServer {
  url: string;
  posterUrl: string;
  /** The first byte each request for the video asked for, in order. */
  starts: number[];
  /** Cuts what is being sent and answers 503 from now on. */
  goAway: () => void;
  /** Cuts what is being sent and answers 507 from now on, as a phone without space for the video does. */
  fillUp: () => void;
  comeBack: () => void;
  close: () => Promise<void>;
}

/** Serves the clip in byte ranges, as the phone does, on a port of its own. */
export async function startMediaServer(): Promise<MediaServer> {
  const sending = new Set<ServerResponse>();
  const starts: number[] = [];
  let isAway = false;
  let isFull = false;

  function answer(request: IncomingMessage, response: ServerResponse): void {
    if (request.method === "OPTIONS") {
      response.writeHead(204, CORS).end();
      return;
    }
    if (request.url === "/poster.jpg") {
      response.writeHead(200, { ...CORS, "Content-Type": "image/jpeg" }).end(POSTER);
      return;
    }
    const range = /bytes=(\d+)-(\d*)/.exec(request.headers.range ?? "bytes=0-");
    const from = Number(range?.[1] ?? 0);
    const last = range?.[2] ? Math.min(Number(range[2]), CLIP.length - 1) : CLIP.length - 1;
    starts.push(from);
    if (isAway || isFull) {
      response.writeHead(isFull ? 507 : 503, CORS).end();
      return;
    }
    if (from >= CLIP.length) {
      response.writeHead(416, { ...CORS, "Content-Range": `bytes */${CLIP.length}` }).end();
      return;
    }
    response.writeHead(206, {
      ...CORS,
      "Content-Type": "video/mp4",
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-store",
      "Content-Range": `bytes ${from}-${last}/${CLIP.length}`,
      "Content-Length": last - from + 1,
    });
    send(response, CLIP.subarray(from, last + 1));
  }

  function send(response: ServerResponse, part: Buffer): void {
    let at = 0;
    sending.add(response);
    const timer = setInterval(() => {
      response.write(part.subarray(at, at + CHUNK_BYTES));
      at += CHUNK_BYTES;
      if (at >= part.length) {
        clearInterval(timer);
        response.end();
      }
    }, CHUNK_EVERY_MS);
    response.on("close", () => {
      clearInterval(timer);
      sending.delete(response);
    });
  }

  const server = createServer(answer);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string")
    throw new Error("The media server has no port");

  const origin = `http://127.0.0.1:${address.port}`;
  return {
    url: `${origin}/clip.mp4`,
    posterUrl: `${origin}/poster.jpg`,
    starts,
    goAway() {
      isAway = true;
      for (const response of sending) response.destroy();
    },
    fillUp() {
      isFull = true;
      for (const response of sending) response.destroy();
    },
    comeBack() {
      isAway = false;
      isFull = false;
    },
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
