// @vitest-environment happy-dom
import { describe, expect, test } from "vite-plus/test";
import { applyPrimaryButtons } from "./albums";

/** A start-screen scope with the same button hooks the views render. */
function scopeWith(name: string) {
  const scope = document.createElement("div");
  scope.innerHTML = `
    <input data-join-input value="" />
    <input data-album-name value="${name}" />
    <button data-paste class="ui-btn-ghost">Paste</button>
    <button data-join-continue class="ui-btn-ghost">Ask</button>
    <wa-button data-create-album variant="neutral" appearance="filled"></wa-button>`;
  return scope;
}

describe("only the main action is filled", () => {
  test("Create is not filled while Paste is the main action", () => {
    const scope = scopeWith("");
    applyPrimaryButtons(scope);
    expect(scope.querySelector("[data-create-album]")!.getAttribute("appearance")).not.toBe(
      "filled",
    );
  });

  test("Create is the filled brand button once a name is typed", () => {
    const scope = scopeWith("Summer");
    applyPrimaryButtons(scope);
    const create = scope.querySelector("[data-create-album]")!;
    expect(create.getAttribute("variant")).toBe("brand");
    expect(create.hasAttribute("appearance")).toBe(false);
  });
});
