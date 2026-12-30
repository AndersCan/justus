// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { html, nothing, render } from "lit-html";
import { ref } from "lit-html/directives/ref.js";
import { modalDialog } from "./modal-dialog";
import { toast } from "./toast";

const tick = () => new Promise((r) => setTimeout(r, 0));

function sheet(
  host: HTMLElement,
  cb: (el?: Element) => void,
  onDismiss: () => void,
  disabled = false,
) {
  render(
    html`<dialog aria-label="Sheet" ${ref(cb)}>
      <div><button data-dismiss ?disabled=${disabled} @click=${onDismiss}>Cancel</button></div>
    </dialog>`,
    host,
  );
}

/** A pointerdown on `dialog` stamped at `timeStamp`, on the `performance.now()` clock. */
function press(dialog: Element, timeStamp: number) {
  const event = new Event("pointerdown", { bubbles: true });
  Object.defineProperty(event, "timeStamp", { value: timeStamp });
  dialog.dispatchEvent(event);
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("modalDialog", () => {
  it("closes before lit removes it and puts focus back on the opener", async () => {
    const opener = document.body.appendChild(document.createElement("button"));
    opener.focus();
    const host = document.body.appendChild(document.createElement("div"));
    const cb = modalDialog();
    sheet(host, cb, () => {});
    await tick();
    const dialog = host.querySelector("dialog")!;
    expect(dialog.open).toBe(true);
    let wasConnected = false;
    dialog.addEventListener("close", () => (wasConnected = dialog.isConnected));
    render(null, host);
    expect(wasConnected).toBe(true);
    expect(dialog.open).toBe(false);
    await tick();
    expect(document.activeElement).toBe(opener);
  });

  describe("a sheet that goes to its next step", () => {
    interface StepOptions {
      modal: (el?: Element) => void;
      body: unknown;
    }

    function step(host: HTMLElement, { modal, body }: StepOptions) {
      render(html`<dialog ${ref(modal)}><div>${body}</div></dialog>`, host);
    }

    function firstStep(more: unknown = nothing) {
      return html`<h3>One</h3>
        <button id="next">Next</button>${more}`;
    }

    function focusSoon(el?: Element) {
      queueMicrotask(() => el instanceof HTMLElement && el.focus());
    }

    const close = html`<button data-dismiss>Close</button>`;

    it.each([
      { gets: "the heading", body: html`<h3>Two</h3>${close}`, focused: "Two" },
      { gets: "the way out of one without a heading", body: close, focused: "Close" },
      {
        gets: "what it focuses itself",
        body: html`<h3>Two</h3><a href="#mine" ${ref(focusSoon)}>Mine</a>`,
        focused: "Mine",
      },
    ])("focuses $gets when the focused button goes", async ({ body, focused }) => {
      const host = document.body.appendChild(document.createElement("div"));
      const modal = modalDialog();
      step(host, { modal, body: firstStep() });
      await tick();
      host.querySelector<HTMLElement>("#next")?.focus();
      step(host, { modal, body });
      await tick();
      expect(document.activeElement?.textContent).toBe(focused);
    });

    it("leaves focus alone while its button is still there", async () => {
      const host = document.body.appendChild(document.createElement("div"));
      const modal = modalDialog();
      step(host, { modal, body: firstStep() });
      await tick();
      const button = host.querySelector<HTMLElement>("#next");
      button?.focus();
      step(host, { modal, body: firstStep(html`<p>More</p>`) });
      await tick();
      expect(document.activeElement).toBe(button);
      button?.blur();
      step(host, { modal, body: firstStep() });
      await tick();
      expect(document.activeElement).toBe(document.body);
    });

    it("brings focus back at the next step after one that came under a dialog above", async () => {
      const host = document.body.appendChild(document.createElement("div"));
      const modal = modalDialog();
      step(host, { modal, body: firstStep() });
      await tick();
      host.querySelector<HTMLElement>("#next")?.focus();
      const above = document.body.appendChild(document.createElement("button"));
      above.focus();
      step(host, { modal, body: html`<h3>Two</h3>` });
      await tick();
      expect(document.activeElement).toBe(above);
      above.remove();
      step(host, { modal, body: html`<h3>Three</h3>` });
      await tick();
      expect(document.activeElement?.textContent).toBe("Three");
    });
  });

  it("Escape presses the dismiss button", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    let pressed = 0;
    sheet(host, modalDialog(), () => pressed++);
    await tick();
    const cancel = new Event("cancel", { cancelable: true });
    host.querySelector("dialog")!.dispatchEvent(cancel);
    expect(pressed).toBe(1);
    expect(cancel.defaultPrevented).toBe(true);
  });

  it("Escape does nothing while the dismiss button is disabled", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    let pressed = 0;
    sheet(host, modalDialog(), () => pressed++, true);
    await tick();
    host.querySelector("dialog")!.dispatchEvent(new Event("cancel", { cancelable: true }));
    expect(pressed).toBe(0);
  });

  it("a dialog the browser closed by itself counts as dismissed", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    let pressed = 0;
    sheet(host, modalDialog(), () => {
      pressed++;
      render(null, host);
    });
    await tick();
    host.querySelector("dialog")!.close();
    await tick();
    expect(pressed).toBe(1);
    expect(host.querySelector("dialog")).toBeNull();
  });

  it("a dialog the browser closed is not shown again while the app takes a moment to remove it", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    const removed = new Promise<void>((resolve) => {
      sheet(host, modalDialog(), () => {
        setTimeout(() => {
          render(null, host);
          resolve();
        }, 5);
      });
    });
    await tick();
    const dialog = host.querySelector("dialog");
    if (dialog === null) throw new Error("no dialog");
    const shown = vi.spyOn(dialog, "showModal");
    dialog.close();
    const isOpenMeanwhile = dialog.open;
    await removed;
    expect({ isOpenMeanwhile, shownAgain: shown.mock.calls.length }).toEqual({
      isOpenMeanwhile: false,
      shownAgain: 0,
    });
  });

  it("a sheet that closes and removes itself is dismissed no second time", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    let pressed = 0;
    sheet(host, modalDialog(), () => pressed++);
    await tick();
    const dialog = host.querySelector("dialog");
    // Browsers send the close event after the sheet's own code has run.
    host.remove();
    dialog?.close();
    expect({ pressed, isOpen: dialog?.open }).toEqual({ pressed: 0, isOpen: false });
  });

  it("a dialog the browser closed comes back while it cannot be dismissed", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    sheet(host, modalDialog(), () => {}, true);
    await tick();
    host.querySelector("dialog")!.close();
    await tick();
    expect(host.querySelector("dialog")!.open).toBe(true);
  });

  it("a sheet that closes and removes itself is dismissed no second time", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    let pressed = 0;
    sheet(host, modalDialog(), () => pressed++);
    await tick();
    const dialog = host.querySelector("dialog");
    // Browsers send the close event after the sheet's own code has run.
    host.remove();
    dialog?.close();
    expect({ pressed, isOpen: dialog?.open }).toEqual({ pressed: 0, isOpen: false });
  });

  it("a tap on the dim area dismisses", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    let pressed = 0;
    sheet(host, modalDialog(), () => pressed++);
    await tick();
    const dialog = host.querySelector("dialog")!;
    // Long enough after the sheet opened to be a tap of its own.
    press(dialog, performance.now() + 1000);
    dialog.dispatchEvent(new Event("click", { bubbles: true }));
    expect(pressed).toBe(1);
  });

  describe("a second tap that lands as the sheet opens", () => {
    // The clock event times use is the one open() reads, so these stamps are read against the moment it opened.
    function openedAt(at: number) {
      vi.spyOn(performance, "now").mockReturnValue(at);
    }

    it("under 300 ms after it opened keeps the sheet", async () => {
      openedAt(1000);
      const host = document.body.appendChild(document.createElement("div"));
      let pressed = 0;
      sheet(host, modalDialog(), () => pressed++);
      await tick();
      const dialog = host.querySelector("dialog")!;
      press(dialog, 1100);
      dialog.dispatchEvent(new Event("click", { bubbles: true }));
      expect(pressed).toBe(0);
    });

    it("300 ms or more after it opened dismisses it", async () => {
      openedAt(1000);
      const host = document.body.appendChild(document.createElement("div"));
      let pressed = 0;
      sheet(host, modalDialog(), () => pressed++);
      await tick();
      const dialog = host.querySelector("dialog")!;
      press(dialog, 1300);
      dialog.dispatchEvent(new Event("click", { bubbles: true }));
      expect(pressed).toBe(1);
    });

    it("pressed before it opened keeps the sheet", async () => {
      openedAt(1000);
      const host = document.body.appendChild(document.createElement("div"));
      let pressed = 0;
      sheet(host, modalDialog(), () => pressed++);
      await tick();
      const dialog = host.querySelector("dialog")!;
      press(dialog, 900);
      dialog.dispatchEvent(new Event("click", { bubbles: true }));
      expect(pressed).toBe(0);
    });

    afterEach(() => vi.restoreAllMocks());
  });

  it("a press that starts in the panel and ends outside keeps it open", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    let pressed = 0;
    sheet(host, modalDialog(), () => pressed++);
    await tick();
    const dialog = host.querySelector("dialog")!;
    dialog.querySelector("div")!.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    dialog.dispatchEvent(new Event("click", { bubbles: true }));
    expect(pressed).toBe(0);
  });

  it("a toast shown while a sheet is open is inside the sheet, and stays after it closes", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    sheet(host, modalDialog(), () => {});
    await tick();
    const dialog = host.querySelector("dialog")!;
    toast("Asked Kari to join");
    expect(dialog.querySelector("[data-toast-host]")?.textContent).toContain("Asked Kari");
    render(null, host);
    expect(document.body.querySelector("[data-toast-host]")?.textContent).toContain("Asked Kari");
  });

  it("a toast host made before the sheet opened moves into the sheet for the next toast", async () => {
    toast("Saved");
    expect(document.body.querySelector(":scope > [data-toast-host]")).not.toBeNull();
    const host = document.body.appendChild(document.createElement("div"));
    sheet(host, modalDialog(), () => {});
    await tick();
    const dialog = host.querySelector("dialog")!;
    toast("Asked Kari to join");
    expect(dialog.querySelector("[data-toast-host]")?.textContent).toContain("Asked Kari");
  });

  it("returnFocus names where focus goes on close, over the opener", async () => {
    const opener = document.body.appendChild(document.createElement("button"));
    const other = document.body.appendChild(document.createElement("button"));
    opener.focus();
    const host = document.body.appendChild(document.createElement("div"));
    sheet(
      host,
      modalDialog(() => other),
      () => {},
    );
    await tick();
    render(null, host);
    await tick();
    expect(document.activeElement).toBe(other);
  });

  it("waits for a disabled opener to be enabled, then focuses it", async () => {
    const opener = document.body.appendChild(document.createElement("button"));
    opener.focus();
    const host = document.body.appendChild(document.createElement("div"));
    sheet(host, modalDialog(), () => {});
    await tick();
    opener.blur(); // a browser drops focus from a button that becomes disabled
    opener.disabled = true;
    render(null, host);
    await tick();
    opener.disabled = false;
    await tick();
    expect(document.activeElement).toBe(opener);
  });

  it("gives focus back again when the opener is disabled for a moment after the sheet closed", async () => {
    const opener = document.body.appendChild(document.createElement("button"));
    opener.focus();
    const host = document.body.appendChild(document.createElement("div"));
    sheet(host, modalDialog(), () => {});
    await tick();
    render(null, host);
    await tick();
    expect(document.activeElement).toBe(opener);
    opener.disabled = true;
    opener.blur(); // a browser drops focus from a button that becomes disabled
    await tick();
    opener.disabled = false;
    await tick();
    expect(document.activeElement).toBe(opener);
  });

  it("leaves focus alone when it moved elsewhere while the opener was disabled", async () => {
    const opener = document.body.appendChild(document.createElement("button"));
    const other = document.body.appendChild(document.createElement("button"));
    opener.focus();
    const host = document.body.appendChild(document.createElement("div"));
    sheet(host, modalDialog(), () => {});
    await tick();
    opener.disabled = true;
    render(null, host);
    await tick();
    other.focus();
    opener.disabled = false;
    await tick();
    expect(document.activeElement).toBe(other);
  });

  async function closeWithDisabledOpener() {
    const opener = document.body.appendChild(document.createElement("button"));
    opener.focus();
    const host = document.body.appendChild(document.createElement("div"));
    sheet(host, modalDialog(), () => {});
    await Promise.resolve();
    await Promise.resolve();
    opener.blur();
    opener.disabled = true;
    render(null, host);
    await Promise.resolve();
    return opener;
  }

  it("still focuses an opener enabled just before 5 s", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const opener = await closeWithDisabledOpener();
      vi.advanceTimersByTime(4999);
      opener.disabled = false;
      await Promise.resolve();
      expect(document.activeElement).toBe(opener);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops waiting for a disabled opener after 5 s", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const opener = await closeWithDisabledOpener();
      vi.advanceTimersByTime(5000);
      opener.disabled = false;
      await Promise.resolve();
      expect(document.activeElement).toBe(document.body);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stands above the on-screen keyboard until it closes", async () => {
    const area = Object.assign(new EventTarget(), { height: 800, offsetTop: 0, scale: 1 });
    Object.defineProperty(window, "visualViewport", { configurable: true, value: area });
    const page = document.documentElement;
    Object.defineProperty(page, "clientHeight", { configurable: true, value: 800 });
    function showVisible(height: number) {
      area.height = height;
      area.dispatchEvent(new Event("resize"));
    }
    try {
      const host = document.body.appendChild(document.createElement("div"));
      sheet(host, modalDialog(), () => {});
      await tick();
      const dialog = host.querySelector("dialog");
      if (dialog === null) throw new Error("no dialog");
      showVisible(450);
      const whileOpen = dialog.style.height;
      render(nothing, host);
      showVisible(300);
      expect({ whileOpen, afterClose: dialog.style.height }).toEqual({
        whileOpen: "450px",
        afterClose: "450px",
      });
    } finally {
      Reflect.deleteProperty(window, "visualViewport");
      Reflect.deleteProperty(page, "clientHeight");
    }
  });
});
