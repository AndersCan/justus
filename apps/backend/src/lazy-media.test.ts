import { describe, expect, test } from "vite-plus/test";
import { createLazyMedia, type MediaResponse, type RouteServer } from "./lazy-media";

type RouteHandler = (req: unknown, res: MediaResponse) => void;

type FakeResponse = {
  status: number;
  headers: Record<string, string>;
  body: string;
  ended: boolean;
  destroyed: boolean;
  headersSent: boolean;
  writeHead(status: number, headers: Record<string, string>): void;
  end(text?: string): void;
  destroy(): void;
  on(event: "close", listener: () => void): void;
};

interface FakeResponseOptions {
  /** Makes the 200 writeHead throw, as Node does for an invalid header value. */
  headFailure?: Error;
}

interface PipeDestination {
  end(): void;
}

interface LoadOptions {
  routes: Map<string, RouteHandler>;
  route: string;
  headFailure?: Error;
}

function makeResponse(options: FakeResponseOptions): FakeResponse {
  const response: FakeResponse = {
    status: 0,
    headers: {},
    body: "",
    ended: false,
    destroyed: false,
    headersSent: false,
    writeHead(status, headers) {
      if (options.headFailure && status === 200) throw options.headFailure;
      response.status = status;
      response.headers = headers;
      response.headersSent = true;
    },
    destroy() {
      response.destroyed = true;
    },
    on: () => {},
    end(text) {
      response.ended = true;
      if (text !== undefined) response.body = text;
    },
  };
  return response;
}

function summarize(response: FakeResponse) {
  return {
    status: response.status,
    headers: response.headers,
    body: response.body,
    ended: response.ended,
  };
}

function makeMedia() {
  const routes = new Map<string, RouteHandler>();
  const server: RouteServer = {
    registerRoute(_method, route, handler) {
      routes.set(route, handler);
    },
  };
  const files = {
    statSync: () => ({ size: 3 }),
    createReadStream: () => ({
      on() {},
      pipe(destination: PipeDestination) {
        destination.end();
      },
    }),
  };
  const media = createLazyMedia(server, files);
  return { media, routes };
}

/** Lets the route's async body run to its end: its awaits are all microtasks, so one macrotask turn is enough. */
async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

async function load(options: LoadOptions): Promise<FakeResponse> {
  const handler = options.routes.get(options.route);
  if (!handler) throw new Error(`no route ${options.route}`);
  const response = makeResponse({ headFailure: options.headFailure });
  handler({}, response);
  await settle();
  return response;
}

function sourceOf(mime: string) {
  return {
    mime,
    open: () => Promise.resolve("/spool/file"),
  };
}

function photoHeaders(contentType: string) {
  return {
    "Content-Type": contentType,
    "Content-Length": "3",
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "X-Content-Type-Options": "nosniff",
  };
}

describe("lazy photo route: served Content-Type", () => {
  test("serves a listed picture type as that type", async () => {
    const { media, routes } = makeMedia();
    media.serve("/photos/a/p.jpg", sourceOf("image/jpeg"));
    const response = await load({ routes, route: "/photos/a/p.jpg" });
    expect(summarize(response)).toEqual({
      status: 200,
      headers: photoHeaders("image/jpeg"),
      body: "",
      ended: true,
    });
  });

  test("serves every other member-chosen type as application/octet-stream", async () => {
    const { media, routes } = makeMedia();
    const mimes = ["text/html", "image/svg+xml", "application/javascript", "text/plain"];
    const paths = mimes.map((_mime, index) => `/photos/a/x${index}.bin`);
    for (const [index, mime] of mimes.entries()) media.serve(paths[index], sourceOf(mime));
    const responses = await Promise.all(paths.map((route) => load({ routes, route })));
    expect(responses.map((response) => response.headers["Content-Type"])).toEqual(
      mimes.map(() => "application/octet-stream"),
    );
  });

  test("a type with a newline is replaced and the response still ends", async () => {
    const { media, routes } = makeMedia();
    media.serve("/photos/a/newline.jpg", sourceOf("image/png\n"));
    const response = await load({ routes, route: "/photos/a/newline.jpg" });
    expect(summarize(response)).toEqual({
      status: 200,
      headers: photoHeaders("application/octet-stream"),
      body: "",
      ended: true,
    });
  });

  test("a type with a non-Latin-1 character is replaced and the response still ends", async () => {
    const { media, routes } = makeMedia();
    media.serve("/photos/a/wide.jpg", sourceOf("image/pngĀ"));
    const response = await load({ routes, route: "/photos/a/wide.jpg" });
    expect(summarize(response)).toEqual({
      status: 200,
      headers: photoHeaders("application/octet-stream"),
      body: "",
      ended: true,
    });
  });
});

describe("lazy photo route: a failing writeHead", () => {
  test("ends that response with a 500 instead of leaving it open", async () => {
    const { media, routes } = makeMedia();
    media.serve("/photos/a/broken.jpg", sourceOf("image/jpeg"));
    const failure = new TypeError("Invalid character in header content");
    const response = await load({ routes, route: "/photos/a/broken.jpg", headFailure: failure });
    expect(response.status).toBe(500);
    expect(response.ended).toBe(true);
  });
});
