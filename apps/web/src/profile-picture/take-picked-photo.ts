import type { PickedMedia } from "@justus/core";
import { gateway } from "../gateway";

export interface TakePort extends Pick<typeof gateway, "readStaged" | "discardStaged"> {
  fetch: typeof fetch;
}

const appPort: TakePort = {
  readStaged: gateway.readStaged,
  discardStaged: gateway.discardStaged,
  fetch: (input, init) => fetch(input, init),
};

async function read(path: string, port: TakePort): Promise<Blob | undefined> {
  const [, staged] = await port.readStaged(path);
  if (!staged) return undefined;
  const response = await port.fetch(staged.picture);
  return response.ok ? response.blob() : undefined;
}

/**
 * The bytes of a photo picked on the phone; undefined when they cannot be read. The files the phone made
 * for the pick are deleted either way: the original can hold the place it was taken.
 */
export async function takePickedPhoto(
  picked: PickedMedia,
  port: TakePort = appPort,
): Promise<Blob | undefined> {
  const photo = await read(picked.path, port).catch(() => undefined);
  const files = [picked.path, picked.thumb, picked.original].filter((file) => file !== undefined);
  const [error] = await port.discardStaged(files);
  if (error) console.error("picked photo: could not delete its files", error);
  return photo;
}
