import { Actor, event, machine, state } from "@mantaq/core";

/**
 * The IDs of other phones and computers: the six words the backend works out from an identity. They never change,
 * so each is kept once it was read.
 */

type DeviceIdsContext = { ids: Readonly<Record<string, string>> };

const noneRead: DeviceIdsContext = { ids: {} };

/** Each ID that was read shows beside its phone or computer. */
const keepingIds = state("keepingIds")();

/** The backend said the ID of a phone or computer. */
export const idRead = event("idRead")<{ identity: string; id: string }>();

interface DeviceOptions {
  identity: string;
}

/** The ID of a phone or computer; undefined while nobody read it. */
export function idIn(context: DeviceIdsContext, options: DeviceOptions): string | undefined {
  return context.ids[options.identity.toLowerCase()];
}

export const deviceIdsMachine = machine("deviceIds", {
  create: () =>
    Actor({
      inputs: [idRead],
      states: [keepingIds],
      initial: keepingIds,
      context: noneRead,
      setup: (m) => {
        m.state(keepingIds)
          /** Kept beside the others. */
          .on(idRead, {
            handler: (e, { context }) => {
              const { identity, id } = e.payload;
              context.set({ ids: { ...context.get().ids, [identity.toLowerCase()]: id } });
              return {};
            },
          });
      },
    }),
});
