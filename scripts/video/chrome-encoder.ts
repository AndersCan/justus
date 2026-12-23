/** The web app's own encoder in a real Google Chrome, for scripts that measure what it makes. */
import { chromium } from "@playwright/test";
import { VIDEO_KEYFRAME_SECONDS, VIDEO_PROFILES } from "../../packages/core/src/video/profiles.ts";
import { shrinkFile } from "../../e2e/video-encoder/encoder-page.ts";

const PAGE_URL = "http://127.0.0.1:8096/";

interface ChromeRequest {
  /** H.264: Chrome on Linux cannot read HEVC. */
  from: string;
  /** Of the file it makes, without an extension. */
  name: string;
  profile: keyof typeof VIDEO_PROFILES;
}

export interface ChromeEncoder {
  /** Answers the path of the shrunk file. */
  shrink(request: ChromeRequest): Promise<string>;
}

/** Needs the encoder tests' page to be built. Its server and Chrome run until the script exits. */
export async function openChromeEncoder(executablePath: string): Promise<ChromeEncoder> {
  await import("../../e2e/video-encoder/serve.ts");
  const browser = await chromium.launch({ executablePath });
  const page = await browser.newPage();
  await page.goto(PAGE_URL);
  return {
    async shrink(request) {
      const profile = VIDEO_PROFILES[request.profile];
      const args = {
        width: profile.longSide,
        height: profile.shortSide,
        videoBitrate: profile.videoBitrate,
        audioBitrate: profile.audioBitrate,
        maxFps: profile.framesPerSecond,
        keyframeSeconds: VIDEO_KEYFRAME_SECONDS,
      };
      const made = await shrinkFile(page, { file: request.from, name: request.name, args });
      return made.video;
    },
  };
}
