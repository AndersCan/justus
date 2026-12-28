import { gateway } from "../gateway";
import { isStoreApp } from "../utils/is-store-app";
import { toast } from "./toast";

export async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}

export interface TextToShare {
  title: string;
  /** The whole message, with the link in it. */
  text: string;
  /** What is copied where there is no share menu. */
  link: string;
  copied: string;
  notCopied: string;
}

/** Opens the phone's share menu, or copies the link where there is none or it failed. */
export async function shareText(message: TextToShare): Promise<void> {
  const { title, text, link } = message;
  if (isStoreApp()) {
    // Closing the sheet looks like sending from it; the Copy button is the fallback.
    await gateway.share.send(text);
    return;
  }
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title, text });
      return;
    } catch (error) {
      // Closing the menu sends nothing and needs no word.
      if (error instanceof Error && error.name === "AbortError") return;
      // failed: fall through to copy
    }
  }
  toast((await copyText(link)) ? message.copied : message.notCopied);
}
