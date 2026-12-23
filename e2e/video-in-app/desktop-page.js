/**
 * Runs in the desktop app's page after `play-video.js`: brings a video into an album, plays it, and
 * tells the test what a person sees. `videoCheckOptions` is written by the test; its `add` is
 * "upload" for a finished video and "pick" for one that the app must shrink itself.
 */
(() => {
  const { port, add } = window.videoCheckOptions;
  const MOVIE = { upload: "/long-clip.mp4", pick: "/full-hd.mp4" }[add];
  let lastSaid;

  /** The page may load nothing from another origin, so it navigates. "204 No Content" leaves it as it is. */
  function say(text) {
    if (text === lastSaid) return;
    lastSaid = text;
    location.href = `http://127.0.0.1:${port}/?${encodeURIComponent(text)}`;
  }

  async function read(path) {
    const answer = await fetch(path);
    if (!answer.ok) throw new Error(`${path}: ${answer.status}`);
    return answer.arrayBuffer();
  }

  async function upload() {
    const [video, poster] = [await read(MOVIE), await read("/poster.jpg")];
    return videoCheck.upload({ video, poster, name: "waves.mp4" });
  }

  async function probe() {
    const video = {
      codec: "avc1.640028",
      width: 1280,
      height: 720,
      bitrate: 2_500_000,
      framerate: 30,
    };
    const out = [];
    out.push(
      await VideoDecoder.isConfigSupported({ codec: "avc1.640028" }).then(
        (it) => `dec ${it.supported}`,
        String,
      ),
    );
    out.push(
      await VideoEncoder.isConfigSupported(video).then((it) => `enc ${it.supported}`, String),
    );
    out.push(
      await AudioEncoder.isConfigSupported({
        codec: "mp4a.40.2",
        sampleRate: 48000,
        numberOfChannels: 2,
        bitrate: 96000,
      }).then((it) => `aenc ${it.supported}`, String),
    );
    out.push(await navigator.storage.getDirectory().then(() => "opfs", String));
    return out.join(", ");
  }

  /** Hands the file to the app as the system's file picker does. */
  async function pick() {
    const input = document.querySelector("input[type=file]");
    const picked = new DataTransfer();
    picked.items.add(new File([await read(MOVIE)], "waves.mp4", { type: "video/mp4" }));
    input.files = picked.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return `picked ${await probe()}`;
  }

  function rowText() {
    const rows = [...document.querySelectorAll("li")];
    return rows.find((row) => row.innerText.includes("waves.mp4"))?.innerText ?? "none yet";
  }

  /** Undefined once the picked video is in the album. */
  function waitForRow() {
    if (add === "upload" || document.querySelector('[aria-label^="View video "]')) return;
    return `row ${rowText()}`;
  }

  let isInAlbum = false;
  async function follow() {
    if (!isInAlbum) {
      const at = videoCheck.openAlbum();
      if (at !== "in album" || !document.querySelector("input[type=file]")) return `page ${at}`;
      isInAlbum = true;
      const result = await (add === "upload" ? upload() : pick());
      return `${add} ${result}`;
    }
    return waitForRow() ?? videoCheck.step();
  }

  async function run() {
    const said = await follow().catch((error) => `error ${error}`);
    say(said);
    if (said.startsWith("press ")) {
      // Ask again if the press did not reach the button.
      lastSaid = undefined;
      setTimeout(run, 3000);
    } else if (!/^(done|error) /.test(said)) setTimeout(run, 500);
  }

  // The app's first page only logs in, and loads the app after that.
  setTimeout(run, 2000);
})();
