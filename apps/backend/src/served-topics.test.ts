import { expect, it } from "vite-plus/test";
import { createServedTopics, type TopicPorts } from "./served-topics";

type Connections = ReturnType<TopicPorts["connections"]>;

function served(connections: Connections = []) {
  const calls: string[] = [];
  const looks = new Map<string, () => boolean>();
  const topics = createServedTopics({
    connections: () => connections,
    serveTopic(topic, { hasPeer }) {
      calls.push(`serve ${topic}`);
      looks.set(topic, hasPeer);
    },
    leaveTopic: (topic) => calls.push(`leave ${topic}`),
  });
  return { topics, calls, looks };
}

function topicsOf(...names: string[]): Map<string, () => boolean> {
  return new Map(names.map((name) => [name, () => name === "found"]));
}

it("joins only what is new, and leaves what is gone", () => {
  const { topics, calls } = served();
  topics.serve(topicsOf("a", "b"));
  topics.serve(topicsOf("b", "c"));
  topics.serve(topicsOf("b", "c"));
  expect(calls).toEqual(["serve a", "serve b", "leave a", "serve c"]);
});

it("joins a topic again after leaving it", () => {
  const { topics, calls } = served();
  topics.serve(topicsOf("a"));
  topics.serve(topicsOf());
  topics.serve(topicsOf("a"));
  expect(calls).toEqual(["serve a", "leave a", "serve a"]);
});

it("passes on whether each topic found its peer", () => {
  const { topics, looks } = served();
  topics.serve(topicsOf("found", "sought"));
  expect(looks.get("found")?.()).toBe(true);
  expect(looks.get("sought")?.()).toBe(false);
});

it("counts only a connection that proved who it is", () => {
  const { topics } = served([
    { identity: "ada", isProven: true },
    { identity: "bob", isProven: false },
  ]);
  const isConnected = ["ada", "bob", "cleo"].map((identity) => topics.isConnected(identity));
  expect(isConnected).toEqual([true, false, false]);
});
