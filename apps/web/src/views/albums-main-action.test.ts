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

/** A join box as the Sharing view renders it, with a request waiting or not. */
function joinBoxWith(requestWaits: boolean) {
  const scope = document.createElement("div");
  const marker = requestWaits ? "data-request-waits" : "";
  scope.innerHTML = `
    <div data-join-box ${marker}>
      <input data-join-input value="" />
      <button data-paste class="ui-btn-ghost">Paste</button>
      <button data-join-continue class="ui-btn-ghost">Ask</button>
    </div>`;
  return scope;
}

interface FilledOptions {
  selector: string;
}

function isFilled(scope: ParentNode, options: FilledOptions) {
  return scope.querySelector(options.selector)?.classList.contains("ui-btn-primary") ?? false;
}

describe("Paste waits while a request waits for your answer", () => {
  test("Paste is grey while a request waits", () => {
    const scope = joinBoxWith(true);
    applyPrimaryButtons(scope);
    expect(isFilled(scope, { selector: "[data-paste]" })).toBe(false);
  });

  test("Paste is filled again once the request is answered", () => {
    const scope = joinBoxWith(false);
    applyPrimaryButtons(scope);
    expect(isFilled(scope, { selector: "[data-paste]" })).toBe(true);
  });

  test("an invite link in the box keeps Ask to join filled while a request waits", () => {
    const scope = joinBoxWith(true);
    const input = scope.querySelector("[data-join-input]");
    const code = "a".repeat(64);
    const owner = "b".repeat(64);
    const link = `justus://join?i=${code}&o=${owner}`;
    if (input instanceof HTMLInputElement) {
      input.value = link;
    }
    applyPrimaryButtons(scope);
    expect(isFilled(scope, { selector: "[data-join-continue]" })).toBe(true);
  });
});
