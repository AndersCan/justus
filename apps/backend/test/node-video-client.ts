import http from "node:http";
import type { AddressInfo } from "node:net";
import type { LoopbackRouteHandler } from "@ekrooh/bare/runtime";
import type { VideoAnswer, VideoRequest } from "./contracts/video-media.contract.ts";

export type NodeRouteServer = {
  origin: string;
  registerRoute(method: string, route: string, handler: LoopbackRouteHandler): void;
  get(route: string, request?: VideoRequest): Promise<VideoAnswer>;
  /** Connections the server has not closed. */
  open(): number;
  close(): Promise<void>;
};

/** Reads one answer the way `request` says. */
function ask(url: string, request: VideoRequest = {}): Promise<VideoAnswer> {
  const { range, leaveAfter, pause } = request;
  return new Promise((resolve, reject) => {
    const sent = http.get(url, { headers: range ? { range } : {}, agent: false }, (res) => {
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      let paused = false;
      const finish = (end: VideoAnswer["end"]) =>
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers as VideoAnswer["headers"],
          body: new Uint8Array(Buffer.concat(chunks)),
          end,
        });
      res.on("data", (chunk: Uint8Array) => {
        chunks.push(chunk);
        bytes += chunk.length;
        if (leaveAfter !== undefined && bytes >= leaveAfter) {
          finish("left");
          sent.destroy();
          return;
        }
        if (!pause || paused || bytes < pause.at) return;
        paused = true;
        res.pause();
        pause.onPaused?.();
        void pause.until.then(() => res.resume());
      });
      res.on("end", () => finish("whole"));
      res.on("error", () => finish("cut"));
    });
    sent.on("error", reject);
  });
}

/** Node's own http server with the loopback server's `registerRoute`. */
export async function nodeRouteServer(): Promise<NodeRouteServer> {
  const routes = new Map<string, LoopbackRouteHandler>();
  const server = http.createServer((req, res) => {
    const handler = routes.get(req.url ?? "");
    if (handler) return handler(req as never, res as never);
    res.writeHead(404);
    res.end();
  });
  let open = 0;
  server.on("connection", (socket) => {
    open++;
    socket.on("close", () => open--);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    registerRoute: (_method, route, handler) => void routes.set(route, handler),
    get: (route, request) => ask(origin + route, request),
    open: () => open,
    close: async () => {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    },
  };
}
