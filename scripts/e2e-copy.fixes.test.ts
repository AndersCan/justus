import { expect, test } from "vite-plus/test";
import { copyText } from "../e2e/copy.ts";

test("a misspelled param throws instead of leaving the placeholder in the text", () => {
  expect(() => copyText("gallery.view", { nmae: "x.png" })).toThrow("needs param: name");
});
