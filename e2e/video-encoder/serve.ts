import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { pipeline } from "node:stream/promises";

/**
 * Serves the built encoder page with the policy the app is served with, and stores the outputs
 * the page sends back.
 */
const PORT = 8096;
const ROOT = path.resolve(import.meta.dirname, "../../test-results/video-page");
const SAVED = path.resolve(import.meta.dirname, "../../test-results/video-out");
/** The worklet's policy (`@ekrooh/bare` runtime), so a worker it would block fails here too. */
const POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html",
  ".js": "text/javascript",
};

await mkdir(SAVED, { recursive: true });
createServer((request, response) => {
  answer(request, response).catch((error: unknown) => {
    response.writeHead(500).end(String(error));
  });
}).listen(PORT, "127.0.0.1");

async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const { pathname } = new URL(request.url ?? "/", "http://127.0.0.1");
  if (request.method === "PUT") {
    await pipeline(request, createWriteStream(path.join(SAVED, path.basename(pathname))));
    response.writeHead(204).end();
    return;
  }
  if (request.method === "POST" && pathname === "/photos/video") {
    await receiveVideo(request, response);
    return;
  }
  const file = path.join(ROOT, pathname === "/" ? "index.html" : pathname);
  if (!existsSync(file)) {
    response.writeHead(404).end();
    return;
  }
  response.setHeader("content-type", TYPES[path.extname(file)] ?? "application/octet-stream");
  response.setHeader("content-security-policy", POLICY);
  await pipeline(createReadStream(file), response);
}

/** Stands in for the backend's upload route: the poster's bytes first, then the MP4. */
async function receiveVideo(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const { searchParams } = new URL(request.url ?? "/", "http://127.0.0.1");
  const parts: Buffer[] = [];
  for await (const part of request) {
    parts.push(part);
  }
  const body = Buffer.concat(parts);
  const posterBytes = Number(searchParams.get("poster"));
  const id = `${searchParams.get("folder")}-${searchParams.get("name")}`;
  await writeFile(path.join(SAVED, `${id}.jpg`), body.subarray(0, posterBytes));
  await writeFile(path.join(SAVED, `${id}.mp4`), body.subarray(posterBytes));
  await writeFile(path.join(SAVED, `${id}.json`), JSON.stringify(Object.fromEntries(searchParams)));
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify({ ok: true, id }));
}
