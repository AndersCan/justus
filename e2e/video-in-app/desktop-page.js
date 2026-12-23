/**
 * Runs in the desktop app's page after `play-video.js`: brings a video into an album, plays it, and
 * tells the test what a person sees. The test writes `videoCheckOptions`: `add` is "upload" for a
 * finished video, and "pick" for one the app must take itself; `refusal` is what it may answer.
 */
(() => {
  const { port, add, refusal } = window.videoCheckOptions;
  /** How long a video may play without passing before the page tells what is wrong. */
  const PLAY_LIMIT_MS = 60_000;
  let lastSaid;
  let playsSince;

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
  function pick() {
    const input = document.querySelector("input[type=file]");
    const picked = new DataTransfer();
    picked.items.add(new File(["a video"], "waves.mp4", { type: "video/mp4" }));
    input.files = picked.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return document.body.innerText.includes(refusal) ? `refused, offered ${input.accept}` : "taken";
  }

  let isInAlbum = false;
  async function follow() {
    if (isInAlbum) return videoCheck.step();
    const at = videoCheck.openAlbum();
    if (at !== "in album" || !document.querySelector("input[type=file]")) return `page ${at}`;
    isInAlbum = true;
    if (add === "pick") return pick();
    return `upload ${await upload()}`;
  }

  /** True while a video plays and has not passed yet: saying so would stop its loading. */
  function isPlayingOn(said) {
    if (!document.querySelector("video")?.currentSrc || said.startsWith("done ")) return false;
    playsSince ??= Date.now();
    return Date.now() - playsSince < PLAY_LIMIT_MS;
  }

  async function run() {
    let said = await follow().catch((error) => `error ${error}`);
    if (isPlayingOn(said)) {
      setTimeout(run, 500);
      return;
    }
    if (playsSince && !said.startsWith("done ")) said = `error ${said}`;
    say(said);
    if (/^(done|error) /.test(said)) return;
    const isPress = said.startsWith("press ");
    // The same place is named again if the press did not reach the button.
    if (isPress) lastSaid = undefined;
    setTimeout(run, isPress ? 3000 : 500);
  }

  // The app's first page only logs in, and loads the app after that.
  setTimeout(run, 2000);
})();
