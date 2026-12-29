// @vitest-environment happy-dom
import { render } from "lit-html";
import { expect, test, vi } from "vite-plus/test";

vi.mock("../gateway", () => {
  const any = (): unknown =>
    new Proxy(() => {}, {
      get: (_t, key) => (key === "then" ? undefined : any()),
      apply: () => Promise.resolve([null, {}]),
    });
  return { gateway: new Proxy({}, { get: () => any() }) };
});

test("Settings › Advanced links to the Logs page, and that page sits under Settings in the nav", async () => {
  const { settingsView } = await import("./settings");
  const { parsePath } = await import("../machines/router-machine");
  const { sectionOf } = await import("./nav-section");
  const host = document.createElement("div");
  document.body.append(host);
  render(settingsView(), host);
  const links = [...host.querySelectorAll("a")].filter(
    (a) => parsePath(a.getAttribute("href") ?? "")?.route === "logs",
  );
  expect(links).toHaveLength(1);
  expect(sectionOf({ route: "logs", params: {} })).toBe("settings");
  host.remove();
});
