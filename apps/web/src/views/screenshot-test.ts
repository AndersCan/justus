import { lightboxActor } from "../machines/lightbox-machine";

interface ScreenshotHandler {
  postMessage(mode: string): Promise<string>;
}

interface FieldOptions {
  key: string;
}

function fieldOf(value: unknown, options: FieldOptions): unknown {
  const hasField = typeof value === "object" && value !== null && options.key in value;
  return hasField ? Reflect.get(value, options.key) : undefined;
}

function isScreenshotHandler(value: unknown): value is ScreenshotHandler {
  return typeof fieldOf(value, { key: "postMessage" }) === "function";
}

/** The native handler the iOS test build installs, if this page has one. */
function screenshotHandler(): ScreenshotHandler | undefined {
  const webkit = fieldOf(window, { key: "webkit" });
  const messageHandlers = fieldOf(webkit, { key: "messageHandlers" });
  const handler = fieldOf(messageHandlers, { key: "screenshotTest" });
  return isScreenshotHandler(handler) ? handler : undefined;
}

type Mode = "web" | "window" | "off";

const NEXT: Record<Mode, Mode> = { web: "window", window: "off", off: "web" };
const NAME: Record<Mode, string> = { web: "Test A", window: "Test B", off: "Test off" };

let mode: Mode = "web";
let reply = "";
let isOpen = false;
let isWatching = false;
let button: HTMLButtonElement | undefined;

function render() {
  if (button) button.textContent = `${NAME[mode]}: ${reply}`;
}

async function post(next: Mode) {
  const native = screenshotHandler();
  if (native === undefined) return;
  mode = next;
  reply = "";
  render();
  const answer = await native.postMessage(next);
  if (mode === next) {
    reply = String(answer);
    render();
  }
}

function show() {
  if (button) return;
  const el = document.createElement("button");
  el.type = "button";
  el.style.cssText =
    "position:fixed;top:env(safe-area-inset-top);left:50%;transform:translateX(-50%);" +
    "z-index:31;min-height:44px;padding:0 16px;background:#fff;color:#000;font:14px sans-serif;";
  el.addEventListener("pointerdown", (event) => event.stopPropagation());
  el.addEventListener("click", (event) => {
    event.stopPropagation();
    void post(NEXT[mode]);
  });
  document.body.append(el);
  button = el;
  render();
}

function hide() {
  button?.remove();
  button = undefined;
}

/** iOS screenshot probe: posts the photo state to the native handler; does nothing without it. */
export function watchScreenshotTest(): void {
  if (isWatching) return;
  isWatching = true;
  lightboxActor.on("change", {
    fn: (s) => {
      if (screenshotHandler() === undefined) return;
      const photo = s.context.photo;
      if (photo && !isOpen) {
        isOpen = true;
        mode = "web";
        show();
        void post("web");
      } else if (!photo && isOpen) {
        isOpen = false;
        hide();
        void post("off");
      }
    },
  });
}
