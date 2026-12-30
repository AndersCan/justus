/** The topics this device is on to be found by one other device each, such as the one with its code. */
export interface TopicPorts {
  connections(): readonly { identity: string; isProven: boolean }[];
  serveTopic(topic: string, options: { hasPeer: () => boolean }): void;
  leaveTopic(topic: string): void;
}

export interface ServedTopics {
  /** Joins the new ones, leaves the others. By topic: whether whoever is looked for there is found. */
  serve(topics: ReadonlyMap<string, () => boolean>): void;
  /** Whether somebody is connected who proved to be `identity`. */
  isConnected(identity: string): boolean;
}

export function createServedTopics(ports: TopicPorts): ServedTopics {
  const served = new Set<string>();

  return {
    serve(topics) {
      for (const topic of served) {
        if (topics.has(topic)) continue;
        served.delete(topic);
        ports.leaveTopic(topic);
      }
      for (const [topic, hasPeer] of topics) {
        if (served.has(topic)) continue;
        served.add(topic);
        ports.serveTopic(topic, { hasPeer });
      }
    },
    isConnected(identity) {
      return ports.connections().some((each) => each.isProven && each.identity === identity);
    },
  };
}
