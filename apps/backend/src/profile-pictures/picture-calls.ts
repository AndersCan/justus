import type { ProfilePictures } from "@justus/core";
import { type CoreError, type Either, err, ok } from "@ekrooh/bare/core";
import { isPictureBytes } from "../adapters/peer-picture";
import type { LazyMedia } from "../lazy-media";
import { isDrawablePicture } from "./checked-pictures";
import type { PictureStore } from "./picture-store";
import type { createPictureSharing } from "./sharing";

export const PICTURE_BAD_VALUE = "justus.pictures/bad-value";

const DATA_URL_START = "data:image/jpeg;base64,";
const ROUTE = "/profile-pictures/";
const STAGED_ROUTE = "/picked-picture/";

export interface PictureCallsOptions {
  store: PictureStore;
  sharing: ReturnType<typeof createPictureSharing>;
  media: LazyMedia;
  origin(): Promise<string>;
  /** Hex digest of `text`: a new picture gets a new URL, so no screen shows the old one. */
  digest(text: string): string;
  decodeBase64(text: string): Uint8Array;
  /** Every member key of each identity, over all albums. */
  memberKeys(): Map<string, string[]>;
  /** The real file behind a path the phone's picker handed over; undefined when it is not one. */
  stagedFile(path: string): string | undefined;
  onChanged(): void;
}

interface ServeOptions {
  bytes: Uint8Array;
  file: string;
}

/**
 * The picture calls of the Web layer. A message to it holds 65,535 bytes, so it gets a loopback URL
 * for each picture, never the picture itself.
 */
export function createPictureCalls(options: PictureCallsOptions) {
  const { store, sharing, media } = options;
  let served = new Set<string>();
  let staged: string | undefined;

  return {
    async pictures(): Promise<ProfilePictures> {
      const origin = await options.origin();
      const shown: ReturnType<typeof sharing.all> = [];
      for (const person of sharing.all()) {
        // An earlier version kept them without a look at their size.
        if (await isDrawablePicture(person.picture)) shown.push(person);
      }
      const now = new Set<string>();
      function serve(picture: ServeOptions): string {
        const version = options.digest(Buffer.from(picture.bytes).toString("hex")).slice(0, 32);
        const route = `${ROUTE}${version}.jpg`;
        now.add(route);
        media.serve(route, { mime: "image/jpeg", open: () => Promise.resolve(picture.file) });
        return `${origin}${route}`;
      }
      const own = store.own();
      const keys = options.memberKeys();
      const answer: ProfilePictures = {
        ...(own ? { own: serve({ bytes: own, file: store.fileOf() }) } : {}),
        people: shown.map(({ identity, picture }) => ({
          identity,
          keys: keys.get(identity) ?? [],
          picture: serve({ bytes: picture, file: store.fileOf(identity) }),
        })),
      };
      for (const route of served) if (!now.has(route)) media.drop(route);
      served = now;
      return answer;
    },

    /** Saves this phone's picture and sends it on; without one, removes it everywhere it reached. */
    setPicture(picture?: string): Either<CoreError, Record<string, never>> {
      let bytes: Uint8Array | undefined;
      if (picture !== undefined) {
        if (!picture.startsWith(DATA_URL_START)) {
          return err(PICTURE_BAD_VALUE, "The picture is not a JPEG");
        }
        bytes = options.decodeBase64(picture.slice(DATA_URL_START.length));
        if (!isPictureBytes(bytes)) {
          return err(PICTURE_BAD_VALUE, "The picture is not a JPEG of the right size");
        }
      }
      const [saveErr, isChanged] = sharing.setOwn(bytes);
      if (saveErr) return [saveErr, null];
      if (isChanged) options.onChanged();
      return ok({});
    },

    /** A photo the phone's picker just handed over, for the crop sheet. One at a time. */
    async readStaged(path: string): Promise<Either<CoreError, { picture: string }>> {
      const file = options.stagedFile(path);
      if (file === undefined) return err(PICTURE_BAD_VALUE, "Not a photo picked on this phone");
      if (staged !== undefined) media.drop(staged);
      const name = options.digest(file).slice(0, 32);
      staged = `${STAGED_ROUTE}${name}.jpg`;
      media.serve(staged, { mime: "image/jpeg", open: () => Promise.resolve(file) });
      const origin = await options.origin();
      return ok({ picture: `${origin}${staged}` });
    },
  };
}
