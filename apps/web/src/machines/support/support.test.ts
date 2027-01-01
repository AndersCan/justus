// @vitest-environment happy-dom
import { expect, test } from "vite-plus/test";
import { gateway } from "../../gateway";
import { open } from "../router-machine";
import { closeSupportWithPage, support, supportActor } from "./support";

test("the sheet closes when another page comes, as on Back", () => {
  gateway.peers.report = () => new Promise(() => {});
  closeSupportWithPage();
  open("/help");
  support.open();
  const before = supportActor.snapshot().path[0];
  open("/settings");
  const after = supportActor.snapshot().path[0];
  expect({ before, after }).toEqual({ before: "reading", after: "closed" });
});
