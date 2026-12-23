/** What `play-video.ts` needs from the system it runs on: where the built app is, a press, a picture. */
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { tool } from "../../../e2e/video-encoder/clips.ts";

/** A place in the page, and the page's height: all in points. */
export interface Press {
  x: number;
  y: number;
  pageHeight: number;
}

/** The app as someone starts it who never had it before. */
export interface NewPerson {
  host: string;
  env: NodeJS.ProcessEnv;
  /** Removes what the web view kept outside the test's folder. */
  forget: () => void;
}

export interface System {
  /** The built app's resources. */
  resources: string;
  /** `folder` is the test's own, with a name that no other run has. */
  asNewPerson(folder: string): NewPerson;
  /** A real press in the window of the app with this process number. */
  press(pid: number, at: Press): void;
  takeScreenshot(file: string): void;
  /** What the system noted about the web view since then, for a failed run. */
  readLog?(since: Date): string;
}

const dist = path.resolve(import.meta.dirname, "../dist");
const linuxApp = path.join(dist, `justus-linux-${process.arch}`);

const linux: System = {
  resources: path.join(linuxApp, "resources"),
  asNewPerson(folder) {
    const env = {
      ...process.env,
      XDG_DATA_HOME: path.join(folder, "data"),
      XDG_CACHE_HOME: path.join(folder, "cache"),
    };
    return { host: path.join(linuxApp, "bin/justus"), env, forget: () => undefined };
  },
  press(_pid, at) {
    const place = [at.x, at.y].map((part) => String(Math.round(part)));
    const find = ["search", "--onlyvisible", "--name", "^Justus$"];
    const move = ["mousemove", "--window", "%1", ...place];
    execFileSync("xdotool", [...find, ...move, "click", "1"]);
  },
  takeScreenshot(file) {
    const grab = ["-f", "x11grab", "-i", process.env.DISPLAY ?? "", "-frames:v", "1"];
    execFileSync(tool("ffmpeg"), ["-v", "error", "-y", ...grab, file], { stdio: "inherit" });
  },
};

/** Runs in `osascript`. The page fills the window below its title bar. */
const PRESS_ON_MAC = `
ObjC.import("CoreGraphics");
function run([pid, x, y, pageHeight]) {
  const app = Application("System Events").processes.whose({ unixId: Number(pid) })[0];
  app.frontmost = true;
  delay(0.5);
  const [left, top] = app.windows[0].position();
  const [width, height] = app.windows[0].size();
  const at = { x: left + Number(x), y: top + height - Number(pageHeight) + Number(y) };
  for (const kind of [$.kCGEventMouseMoved, $.kCGEventLeftMouseDown, $.kCGEventLeftMouseUp]) {
    const event = $.CGEventCreateMouseEvent($(), kind, at, $.kCGMouseButtonLeft);
    $.CGEventPost($.kCGHIDEventTap, event);
    delay(0.05);
  }
  return JSON.stringify({ at, window: { left, top, width, height }, isInFront: app.frontmost() });
}`;

/** The web view plays in processes of its own, which write only to the system's log. */
const WEB_VIEW_LOG = [
  '(process BEGINSWITH "com.apple.WebKit" OR process == "justus")',
  '(subsystem IN {"com.apple.WebKit", "com.apple.coremedia"} OR messageType >= error)',
].join(" AND ");

const macContents = path.join(dist, "Justus.app/Contents");
/** Where macOS keeps an app's web view data, each in a folder named after the app's identifier. */
const MAC_WEB_VIEW_DATA = ["WebKit", "Caches", "HTTPStorages"];

const mac: System = {
  resources: path.join(macContents, "Resources"),
  // A copy with an identifier of its own: the data of an installed app is neither read nor touched.
  asNewPerson(folder) {
    const run = path.basename(folder);
    const id = `app.justus.desktop.${run}`;
    const app = path.join(folder, "Justus.app");
    const contents = path.join(app, "Contents");
    mkdirSync(contents, { recursive: true });
    for (const part of ["MacOS", "Info.plist"]) {
      cpSync(path.join(macContents, part), path.join(contents, part), { recursive: true });
    }
    const setId = ["-replace", "CFBundleIdentifier", "-string", id];
    execFileSync("plutil", [...setId, path.join(contents, "Info.plist")]);
    execFileSync("codesign", ["--force", "--sign", "-", app], { stdio: "inherit" });
    return {
      host: path.join(contents, "MacOS/justus"),
      env: process.env,
      forget: () => {
        for (const kind of MAC_WEB_VIEW_DATA) {
          rmSync(path.join(homedir(), "Library", kind, id), { recursive: true, force: true });
        }
      },
    };
  },
  press(pid, at) {
    const args = [pid, at.x, at.y, at.pageHeight].map(String);
    const script = ["-l", "JavaScript", "-e", PRESS_ON_MAC, ...args];
    const pressed = execFileSync("osascript", script, { encoding: "utf8", timeout: 20_000 });
    console.log("pressed:", pressed.trim());
  },
  takeScreenshot(file) {
    execFileSync("screencapture", ["-x", file], { stdio: "inherit", timeout: 20_000 });
  },
  readLog(since) {
    const seconds = Math.ceil((Date.now() - since.getTime()) / 1000);
    const show = ["show", "--last", `${seconds}s`, "--info", "--style", "compact"];
    return execFileSync("log", [...show, "--predicate", WEB_VIEW_LOG], {
      encoding: "utf8",
      timeout: 90_000,
      maxBuffer: 512 * 1024 * 1024,
    });
  },
};

export const system = process.platform === "darwin" ? mac : linux;
