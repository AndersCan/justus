/**
 * Runs in the desktop app's page after `play-video.js`: brings a video into an album, plays it, and
 * tells the test what a person sees. The test writes `videoCheckOptions`: `add` is "upload" for a
 * finished video, "shrink" for one the app must take and shrink itself, and "pick" for one it must
 * refuse. `refusal` and `added` are the app's own words for the last two.
 */
(() => {
  const { port, add, refusal, added } = window.videoCheckOptions;
  /** How long a video may play without passing before the page tells what is wrong. */
  const PLAY_LIMIT_MS = 60_000;
  /** How long the app may take to shrink and save a video. The Macs in CI need up to 83 seconds. */
  const ADD_LIMIT_MS = 120_000;
  /** How long the page may stay as it is before the test ends with what it shows. */
  const STUCK_LIMIT_MS = 30_000;
  /** How long a press may take to arrive. The test gives up on it after 20 seconds. */
  const PRESS_LIMIT_MS = 25_000;
  let lastSaid;
  let lastChange;
  let playsSince;
  let hasAskedForPlay = false;
  let isPressed = false;

  /**
   * The page may load nothing from another origin, so it navigates. "204 No Content" leaves it as it is, but the web
   * view stops every load of the page meanwhile, also the bytes that a jump asks for.
   */
  function say(text) {
    if (text === lastSaid) return;
    lastSaid = text;
    location.href = `http://127.0.0.1:${port}/?${encodeURIComponent(text)}`;
  }

  async function read(path) {
    const answer = await fetch(path);
    return answer.arrayBuffer();
  }

  async function upload() {
    const [video, poster] = [await read("/long-clip.mp4"), await read("/poster.jpg")];
    return videoCheck.upload({ video, poster, name: "waves.mp4" });
  }

  /** Hands a file to the app as the system's file picker does. */
  function handOver(bytes) {
    const input = document.querySelector("input[type=file]");
    const picked = new DataTransfer();
    picked.items.add(new File([bytes], "waves.mp4", { type: "video/mp4" }));
    input.files = picked.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return input;
  }

  function pick() {
    const input = handOver("a video");
    return document.body.innerText.includes(refusal) ? `refused, offered ${input.accept}` : "taken";
  }

  /** What the app says about the video it is adding, without the numbers that count up. */
  function rowText() {
    const state = document.querySelector("[data-video-row] p + p");
    return state ? state.innerText.replaceAll(/\d+/g, "#") : "no row";
  }

  /** Waits for the app to add a video. Saying something meanwhile would stop its saving. */
  async function shrink() {
    handOver(await read("/clip-to-shrink.mp4"));
    const startedAt = Date.now();
    const told = [];
    let text;
    while (text !== added) {
      const ms = Date.now() - startedAt;
      if (text !== rowText()) told.push(`${ms} ms: ${rowText()}`);
      text = rowText();
      if (text.startsWith("Not added") || ms > ADD_LIMIT_MS) throw new Error(told.join(" > "));
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return told.join(" > ");
  }

  let isInAlbum = false;
  async function follow() {
    if (isInAlbum) return videoCheck.step();
    const at = videoCheck.openAlbum();
    if (at !== "in album" || !document.querySelector("input[type=file]")) return `page ${at}`;
    isInAlbum = true;
    if (add === "pick") return pick();
    if (add === "shrink") {
      const told = await shrink();
      return `added ${told}`;
    }
    return `upload ${await upload()}`;
  }

  /** True while a video plays and has not passed yet: saying so would stop its loading. */
  function isPlayingOn(said) {
    if (!document.querySelector("video")?.currentSrc || said.startsWith("done ")) return false;
    playsSince ??= Date.now();
    return Date.now() - playsSince < PLAY_LIMIT_MS;
  }

  /** True once the page has shown the same for too long: nothing more will happen. */
  function isStuck(said) {
    if (said !== lastChange?.said) lastChange = { said, at: Date.now() };
    return Date.now() - lastChange.at > STUCK_LIMIT_MS;
  }

  /**
   * Waits until a press has arrived and had time to work. Nothing may be said meanwhile: a navigation that is open
   * while the press starts the video stops the video's loading.
   */
  async function pressArrived() {
    const until = Date.now() + PRESS_LIMIT_MS;
    while (!isPressed && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }

  /** A person presses play once, so the page asks for it once. */
  async function askForPlay(place) {
    if (hasAskedForPlay) {
      const arrived = isPressed ? "arrived" : "never arrived";
      say(`error the first press on play did nothing, it ${arrived}: ${videoCheck.state()}`);
      return;
    }
    hasAskedForPlay = true;
    say(`${place} ${window.innerHeight}`);
    await pressArrived();
    void run();
  }

  async function run() {
    let said = await follow().catch((error) => `error ${error}`);
    if (isPlayingOn(said)) {
      setTimeout(run, 500);
      return;
    }
    if (playsSince && !said.startsWith("done ")) said = `error ${said}`;
    else if (isStuck(said)) said = `error stuck at: ${said}`;
    if (said.startsWith("press ")) {
      await askForPlay(said);
      return;
    }
    say(said);
    if (/^(done|error) /.test(said)) return;
    setTimeout(run, 500);
  }

  window.addEventListener("click", (event) => (isPressed ||= event.isTrusted), { capture: true });
  // The app's first page only logs in, and loads the app after that.
  setTimeout(run, 2000);
})();
