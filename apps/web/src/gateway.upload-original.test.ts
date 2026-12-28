import { afterEach, expect, test, vi } from "vite-plus/test";
import { bus, gateway } from "./gateway";
import { refusalLines } from "./views/originals";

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

test.each([
  ["noSpace", 507, ["1 photo not added. This phone is out of space."]],
  ["tooLarge", 413, ["1 file not added. Justus can't open it."]],
  ["writeFailed", 500, []],
])("an upload refused as %s adds nothing and tells the person why", async (why, status, lines) => {
  answerWith({ ok: false, why }, status);
  const invoke = vi.spyOn(bus, "invoke");
  const [error] = await gateway.uploadOriginal(file, "trip");
  expect(error).toBeInstanceOf(Error);
  expect(refusalLines([error as { code?: string }])).toEqual(lines);
  expect(invoke).not.toHaveBeenCalled();
});
