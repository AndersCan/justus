import { afterEach, expect, test, vi } from "vite-plus/test";
import { bus, gateway } from "./gateway";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const file = new File(["bytes"], "beach.heic", { type: "image/heic" });

function answerWith(body: unknown, status = 200) {
  const post = vi.fn(async (_url: string, _init: RequestInit) => Response.json(body, { status }));
  vi.stubGlobal("fetch", post);
  return post;
}

test("a file this browser cannot draw is staged whole, then added by its staged path", async () => {
  const post = answerWith({ ok: true, path: "/staged/a.heic" });
  const invoke = vi.spyOn(bus, "invoke").mockResolvedValue([new Error("stop here"), null] as never);
  await gateway.uploadOriginal(file, "trip");
  const [url, init] = post.mock.calls[0];
  expect(url).toMatch(/\/photos\/original\?$/);
  expect(await new Response(init.body).text()).toBe("bytes");
  expect(invoke.mock.calls[0][0]).toMatchObject({
    event: "photos.addOriginal",
    args: { path: "/staged/a.heic", folderId: "trip", name: "beach.heic" },
  });
});

test("a refused upload adds nothing and says why", async () => {
  answerWith({ ok: false, why: "noSpace" }, 507);
  const invoke = vi.spyOn(bus, "invoke");
  const [error] = await gateway.uploadOriginal(file, "trip");
  expect(error?.message).toBe("noSpace");
  expect(invoke).not.toHaveBeenCalled();
});
