import type { ShownFormat } from "@justus/core";

/** One tiny picture of each format, to find out which ones this page can draw. */
const SAMPLES: Record<ShownFormat, string> = {
  jpeg: "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAAQABABAREA/8QAFQABAQAAAAAAAAAAAAAAAAAAAAP/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAA/AJAP/9k=",
  heic: "AAAAHGZ0eXBoZWljAAAAAG1pZjFoZWljbWlhZgAAAT9tZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAAA5waXRtAAAAAAABAAAAImlsb2MAAAAAREAAAQABAAAAAAFjAAEAAAAAAAAAFgAAACNpaW5mAAAAAAABAAAAFWluZmUCAAAAAAEAAGh2YzEAAAAAv2lwcnAAAAChaXBjbwAAAHVodmNDAQNwAAAAAAAAAAAAHvAA/P34+AAADwMgAAEAGEABDAH//wNwAAADAJAAAAMAAAMAHroCQCEAAQAoQgEBA3AAAAMAkAAAAwAAAwAeoCCBBZbqSSmubAgAAAMACAAAAwAIQCIAAQAHRAHBcrAiQAAAABRpc3BlAAAAAAAAAEAAAABAAAAAEHBpeGkAAAAAAwgICAAAABZpcG1hAAAAAAAAAAEAAQOBAoMAAAAebWRhdAAAABIoAa8TgOWW0c//JUfzC9uiptg=",
  png: "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAAAAAA6mKC9AAAABGdBTUEAALGPC/xhBQAAAAJiS0dEAP+Hj8y/AAAAB3RJTUUH6gwbByADMCHMRgAAABFJREFUGNNjrGNABUwMI1oAAJdyAJ4KjgHrAAAAJXRFWHRkYXRlOmNyZWF0ZQAyMDI2LTEyLTI3VDA3OjMyOjAzKzAwOjAwl/fDjgAAACV0RVh0ZGF0ZTptb2RpZnkAMjAyNi0xMi0yN1QwNzozMjowMyswMDowMOaqezIAAAAASUVORK5CYII=",
  webp: "UklGRiQAAABXRUJQVlA4IBgAAABQAQCdASoQABAAAgA0JaQABHQAAP5oAAA=",
};

const FORMATS: readonly ShownFormat[] = ["jpeg", "heic", "png", "webp"];

/** Inside its address: the page's security policy loads no picture from a `blob:` one. */
function sampleUrl(format: ShownFormat): string {
  return `data:image/${format};base64,${SAMPLES[format]}`;
}

/** Draws in an `<img>`, as the viewer does. */
async function canDraw(url: string): Promise<boolean> {
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
    return image.naturalWidth > 0;
  } catch {
    return false;
  }
}

/** The photo formats this page can draw. */
export async function readShownFormats(draws = canDraw): Promise<ShownFormat[]> {
  const results = await Promise.all(FORMATS.map((format) => draws(sampleUrl(format))));
  return FORMATS.filter((_, index) => results[index]);
}
