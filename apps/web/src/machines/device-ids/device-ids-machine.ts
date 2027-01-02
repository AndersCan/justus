import { Actor, event, machine, state } from "@mantaq/core";

/**
 * The IDs of other phones and computers: the six words the backend works out from an identity. They never change,
 * so each is kept once it was read. `unread` holds the ones the last attempt did not read yet.
 */

type DeviceIdsContext = {
  ids: Readonly<Record<string, string>>;
  unread: Readonly<Record<string, true>>;
};

const noneRead: DeviceIdsContext = { ids: {}, unread: {} };

/** Each ID that was read shows beside its phone or computer. */
const keepingIds = state("keepingIds")();

/** The backend said the ID of a phone or computer. */
export const idRead = event("idRead")<{ identity: string; id: string }>();

/** The backend did not say the ID of a phone or computer this time. */
export const idNotRead = event("idNotRead")<{ identity: string }>();

interface DeviceOptions {
  identity: string;
}

/** The ID of a phone or computer; undefined while nobody read it. */
export function idIn(context: DeviceIdsContext, options: DeviceOptions): string | undefined {
  return context.ids[options.identity.toLowerCase()];
}

/** True after an attempt to read the ID of a phone or computer failed, until one reads it. */
export function isUnread(context: DeviceIdsContext, options: DeviceOptions): boolean {
  return context.unread[options.identity.toLowerCase()] === true;
}

export const deviceIdsMachine = machine("deviceIds", {
  create: () =>
    Actor({
      inputs: [idRead, idNotRead],
      states: [keepingIds],
      initial: keepingIds,
      context: noneRead,
      setup: (m) => {
        m.state(keepingIds)
          /** Kept beside the others. */
          .on(idRead, {
            handler: (e, { context }) => {
              const { identity, id } = e.payload;
              const key = identity.toLowerCase();
              const { [key]: _, ...unread } = context.get().unread;
              context.set({ ids: { ...context.get().ids, [key]: id }, unread });
              return {};
            },
          })
          /** Marked unread, so the question says its ID could not be read. */
          .on(idNotRead, {
            handler: (e, { context }) => {
              const key = e.payload.identity.toLowerCase();
              context.set({ ...context.get(), unread: { ...context.get().unread, [key]: true } });
              return {};
            },
          });
      },
    }),
});
