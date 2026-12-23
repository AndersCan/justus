import type { VideoEncoder } from "@justus/core";
import { describe, expect, test } from "vite-plus/test";
import { type BrowserHostOptions, createBrowserHost } from "./browser-host";
import { createPhoneHost, PHONE_PROGRESS_EVENT, type VideoAlbumCalls } from "./phone-host";
import { phoneClip, settle } from "./testing-add-video";
import type { SaveRequest } from "./video-host";

function saveRequest(signal = new AbortController().signal): SaveRequest {
  return {
    video: { id: "a", name: "a.mov", folderId: "home" },
    picked: phoneClip("a", { takenAt: "2026-07-01T10:00:00" }),
    file: { path: "a.mp4", posterPath: "a.jpg", encoder: "fake" },
    quality: "high",
    jobId: "job",
    signal,
  };
}

/** A browser host whose uploads go to `answer`. */
function browserHost(answer: typeof fetch, options: Partial<BrowserHostOptions> = {}) {
  return createBrowserHost({
    createEncoder: ({ chooseFiles }): VideoEncoder => ({
      async pickVideos(request) {
        const files = await chooseFiles(request.limit);
        return { items: files.map((file) => phoneClip(`id-${file.name}`, { name: file.name })) };
      },
      shrinkVideo: () => Promise.resolve({ error: "failed" }),
      cancelVideo: () => Promise.resolve(),
      releaseVideo: () => Promise.resolve(),
      onVideoProgress: () => () => {},
    }),
    openFile: (path) => Promise.resolve(new File([path], path)),
    fetch: answer,
    baseUrl: () => "http://here",
    cancelAddVideo: () => Promise.resolve(),
    ...options,
  });
}

/** Never answered; it ends when the page hangs up. */
function endlessUpload(_url: unknown, init?: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new Error("hung up")));
  });
}

describe("browser", () => {
  test("the page can read a picked file until it is released", async () => {
    const host = browserHost(fetch);
    await host.pick({ limit: 5, files: [new File(["one"], "1"), new File(["three"], "2")] });
    const bytes = await host.openSource("id-2")?.read(1, 3);
    await host.encoder.releaseVideo({ id: "id-2" });
    expect([new TextDecoder().decode(bytes), host.openSource("id-2")]).toEqual(["hre", undefined]);
  });

  test("the poster goes first, then the video, and the query describes the picked file", async () => {
    let sent: { url: string; body: string } | undefined;
    const host = browserHost(async (url, init) => {
      sent = { url: String(url), body: await new Response(init?.body).text() };
      return Response.json({ ok: true, id: "entry" });
    });
    const landed = await host.save(saveRequest());
    const { pathname, searchParams } = new URL(sent?.url ?? "");
    expect({ landed, pathname, body: sent?.body, ...Object.fromEntries(searchParams) }).toEqual({
      landed: { id: "entry" },
      pathname: "/photos/video",
      body: "a.jpga.mp4",
      folder: "home",
      job: "job",
      poster: "5",
      quality: "high",
      name: "a.mov",
      sha256: "sha-a",
      size: "120000000",
      codec: "hevc",
      takenAt: "2026-07-01T10:00:00",
      encoder: "fake",
    });
  });

  test("a file the backend finds damaged is one that cannot be read", async () => {
    const refusal = { ok: false, code: "justus.photos/video-damaged", error: "truncated" };
    const host = browserHost(() => Promise.resolve(Response.json(refusal, { status: 422 })));
    expect(await host.save(saveRequest())).toEqual({ reason: "cannotRead" });
  });

  test("a refusal and a lost connection become reasons", async () => {
    const refusal = { ok: false, code: "justus.photos/video-duplicate", error: "duplicate" };
    const refused = browserHost(() => Promise.resolve(Response.json(refusal, { status: 409 })));
    const lost = browserHost(() => Promise.reject(new TypeError("network")));
    expect([await refused.save(saveRequest()), await lost.save(saveRequest())]).toEqual([
      { reason: "alreadyThere" },
      { reason: "writeFailed" },
    ]);
  });

  test("a cancel names the upload to the backend, which may hold the video already", async () => {
    const cancelled: string[] = [];
    const page = new AbortController();
    const host = browserHost(endlessUpload, {
      cancelAddVideo(jobId) {
        cancelled.push(jobId);
        return Promise.resolve();
      },
    });
    const save = host.save(saveRequest(page.signal));
    await settle();
    page.abort();
    expect([await save, cancelled]).toEqual([{ reason: "cancelled" }, ["job"]]);
  });

  test("an upload whose answer never came is cancelled before it is called failed", async () => {
    const steps: string[] = [];
    const host = browserHost(() => Promise.reject(new Error("connection lost")), {
      cancelAddVideo: (jobId) => Promise.resolve().then(() => steps.push(`cancelled ${jobId}`)),
    });
    const { signal } = new AbortController();
    const landed = await host.save(saveRequest(signal));
    expect([steps, landed]).toEqual([["cancelled job"], { reason: "writeFailed" }]);
  });

  test("a cancel hangs up before the answer; after it, the id is still read", async () => {
    const early = new AbortController();
    const hangsUp = browserHost(endlessUpload);
    const cancelled = hangsUp.save(saveRequest(early.signal));
    await settle();
    early.abort();
    const late = new AbortController();
    const answered = browserHost((_url, init) => {
      const response = Response.json({ ok: true, id: "entry" });
      response.json = () => {
        late.abort();
        const isHungUp = init?.signal?.aborted === true;
        return isHungUp ? Promise.reject(new Error("hung up")) : Promise.resolve({ id: "entry" });
      };
      return Promise.resolve(response);
    });
    expect([await cancelled, await answered.save(saveRequest(late.signal))]).toEqual([
      { reason: "cancelled" },
      { id: "entry" },
    ]);
  });
});

/** A phone whose album answers with `album`. */
function phoneHost(album: VideoAlbumCalls, page = new EventTarget()) {
  return createPhoneHost({
    invoke: () => Promise.resolve([{ code: "TIMEOUT" }, null]),
    album,
    page,
  });
}

describe("phone", () => {
  test("the album gets the two paths and the facts of the picked file", async () => {
    const calls: unknown[] = [];
    const host = phoneHost({
      addVideo(args) {
        calls.push(args);
        return Promise.resolve([null, { id: "entry" }]);
      },
      cancelAddVideo: () => Promise.resolve([null, { cancelled: false }]),
    });
    expect([await host.save(saveRequest()), calls]).toEqual([
      { id: "entry" },
      [
        {
          path: "a.mp4",
          poster: "a.jpg",
          quality: "high",
          name: "a.mov",
          sha256: "sha-a",
          size: 120_000_000,
          folderId: "home",
          jobId: "job",
          codec: "hevc",
          takenAt: "2026-07-01T10:00:00",
          encoder: "fake",
        },
      ],
    ]);
  });

  test("a cancel that comes too late still answers the id, so the entry can be removed", async () => {
    const controller = new AbortController();
    const cancelled: string[] = [];
    const host = phoneHost({
      async addVideo() {
        await settle();
        return [null, { id: "entry" }];
      },
      cancelAddVideo(jobId) {
        cancelled.push(jobId);
        return Promise.resolve([null, { cancelled: false }]);
      },
    });
    const saving = host.save(saveRequest(controller.signal));
    controller.abort();
    expect([await saving, cancelled]).toEqual([{ id: "entry" }, ["job"]]);
  });

  test("a shrink that loses its connection was interrupted, so it can be tried again", async () => {
    const host = createPhoneHost({
      invoke: () => Promise.resolve([{ code: "TRANSPORT_ERROR" }, null]),
      album: {
        addVideo: () => Promise.resolve([null, { id: "entry" }]),
        cancelAddVideo: () => Promise.resolve([null, { cancelled: true }]),
      },
      page: new EventTarget(),
    });
    const size = { id: "a", mode: "encode", width: 2, height: 2 } as const;
    const rates = { videoBitrate: 1, audioBitrate: 1, maxFps: 30, keyframeSeconds: 2 };
    expect(await host.encoder.shrinkVideo({ ...size, ...rates })).toEqual({
      error: "interrupted",
      detail: "TRANSPORT_ERROR",
    });
  });

  test("a call the app does not answer is a failure, not a rejection", async () => {
    const album: VideoAlbumCalls = {
      addVideo: () => Promise.resolve([{ code: "TIMEOUT" }, null]),
      cancelAddVideo: () => Promise.resolve([null, { cancelled: true }]),
    };
    const host = phoneHost(album);
    const args = { id: "a", mode: "encode", width: 2, height: 2 } as const;
    const rates = { videoBitrate: 1, audioBitrate: 1, maxFps: 30, keyframeSeconds: 2 };
    expect([
      await host.pick({ limit: 1 }),
      await host.encoder.shrinkVideo({ ...args, ...rates }),
      await host.save(saveRequest()),
    ]).toEqual([
      { failure: "TIMEOUT" },
      { error: "failed", detail: "TIMEOUT" },
      { reason: "writeFailed" },
    ]);
  });

  test("shared batches are asked for by id, and a busy phone is a failure", async () => {
    const asked: unknown[] = [];
    const host = createPhoneHost({
      invoke(envelope) {
        asked.push(envelope.args);
        return Promise.resolve([null, JSON.parse('{ "error": "busy" }')]);
      },
      album: {
        addVideo: () => new Promise<never>(() => {}),
        cancelAddVideo: () => new Promise<never>(() => {}),
      },
      page: new EventTarget(),
    });
    expect(await host.pick({ limit: 10, shared: ["b1"] })).toEqual({ failure: "busy" });
    expect(asked).toEqual([{ limit: 10, maxDurationMs: 600_000, shared: ["b1"] }]);
  });

  test("progress comes as events on the page, until nobody listens", () => {
    const page = new EventTarget();
    function never() {
      return new Promise<never>(() => {});
    }
    const host = phoneHost({ addVideo: never, cancelAddVideo: never }, page);
    const seen: unknown[] = [];
    const stop = host.encoder.onVideoProgress((progress) => seen.push(progress));
    const send = (detail: unknown) =>
      page.dispatchEvent(new CustomEvent(PHONE_PROGRESS_EVENT, { detail }));
    send({ id: "a", percent: 7 });
    send("nonsense");
    stop();
    send({ id: "a", percent: 8 });
    expect(seen).toEqual([{ id: "a", percent: 7 }]);
  });
});
