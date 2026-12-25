import { Actor, event, machine, state } from "@mantaq/core";
import type { ProfilePictures } from "@justus/core";
import { gateway } from "../gateway";

/**
 * Profile pictures: this phone's own, and the ones its friends and album members have sent.
 * The backend holds them and pushes a change; the list is read again on each push.
 * A picture is a URL on this phone's own loopback server. "No picture" is a missing field.
 */

export type PicturesContext = {
  own?: string;
  /** Picture by member key. */
  byKey: Record<string, string>;
  /** Picture by proven identity. */
  byIdentity: Record<string, string>;
};

/** Holds the pictures; nothing is in flight here, reads and saves run in the commands below. */
const holdingPictures = state("holdingPictures")();

/** The backend's pictures were read; they replace what is held. */
const picturesLoaded = event("PICTURES_LOADED")<ProfilePictures>();
/** This phone's own picture was saved; undefined means it was removed. */
const ownSaved = event("OWN_SAVED")<{ picture?: string }>();

const initialContext: PicturesContext = { byKey: {}, byIdentity: {} };

export const picturesMachine = machine("pictures", {
  create: () => {
    return Actor({
      inputs: [picturesLoaded, ownSaved],
      internal: [],
      outputs: [],
      states: [holdingPictures],
      initial: holdingPictures,
      context: initialContext,
      setup: (m) => {
        m.any()
          /** The backend's list replaces the held pictures, and its own picture with it. */
          .on(picturesLoaded, {
            handler: (e, options) => {
              const byKey: Record<string, string> = {};
              const byIdentity: Record<string, string> = {};
              for (const person of e.payload.people) {
                byIdentity[person.identity] = person.picture;
                for (const key of person.keys) byKey[key] = person.picture;
              }
              options.context.set({ own: e.payload.own, byKey, byIdentity });
              return {};
            },
          })
          /** This phone's picture is replaced, or removed when undefined. Other pictures stay. */
          .on(ownSaved, {
            handler: (e, options) => {
              options.context.set({ ...options.context.get(), own: e.payload.picture });
              return {};
            },
          });
      },
    });
  },
});

export const picturesActor = picturesMachine.create();

/** The picture calls the commands make. Tests replace it with fakes. */
export type PicturesPort = Pick<typeof gateway, "pictures" | "setPicture">;

interface PicturesOptions {
  port: PicturesPort;
}

/**
 * Reads and saves pictures through the port and feeds the actor.
 * An answer to a read that began before a newer read, or before a save ended, may be old, so it is
 * dropped; the backend's push after a save reads again. A failed read keeps what is held.
 */
export function picturesCommands(actor: typeof picturesActor, options: PicturesOptions) {
  const { port } = options;
  let latest = 0;

  return {
    /** Reads everyone's pictures and replaces the held ones. */
    async load(): Promise<void> {
      latest += 1;
      const asked = latest;
      const [error, reply] = await port.pictures();
      if (asked !== latest) return;
      if (error || !reply) {
        console.error("pictures: could not load", error);
        return;
      }
      actor.send(picturesLoaded.create(reply));
    },

    /** Saves this phone's picture, a JPEG data URL; undefined removes it. Returns whether it was saved. */
    async setOwn(picture?: string): Promise<boolean> {
      const [error] = await port.setPicture(picture);
      if (error) {
        console.error("pictures: could not save", error);
        return false;
      }
      latest += 1;
      actor.send(ownSaved.create({ picture }));
      return true;
    },
  };
}

export const pictures = picturesCommands(picturesActor, { port: gateway });
