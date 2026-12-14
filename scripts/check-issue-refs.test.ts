import { expect, test } from "vite-plus/test";
import {
  errorDetail,
  errorMessage,
  issueState,
  parseMarkers,
  stateOrUnknown,
} from "./check-issue-refs.ts";

test("parses ekrooh and local markers with line numbers", () => {
  const text = "a\n// WORKAROUND(ekrooh#45): x\nfoo LIMITATION(#12) bar\n";
  expect(parseMarkers(text)).toEqual([
    { line: 2, marker: "WORKAROUND(ekrooh#45)", repo: "AndersCan/ekrooh", number: 45 },
    { line: 3, marker: "LIMITATION(#12)", repo: "AndersCan/justus", number: 12 },
  ]);
});

test("ignores plain references and malformed markers", () => {
  expect(parseMarkers("see ekrooh#41\nWORKAROUND(foo)\nworkaround(#3)\nWORKAROUND(#)")).toEqual([]);
});

test("a failed gh call reports its stderr, else the error message", () => {
  expect(errorDetail(Object.assign(new Error("boom"), { stderr: Buffer.from(" nope\n") }))).toBe(
    "nope",
  );
  expect(errorDetail(Object.assign(new Error("boom"), { stderr: "" }))).toBe("boom");
  expect(errorDetail(new Error("boom"))).toBe("boom");
  expect(errorDetail("plain")).toBe("plain");
});

test("error messages come from Error objects or plain values", () => {
  expect(errorMessage(new Error("boom"))).toBe("boom");
  expect(errorMessage(42)).toBe("42");
});

test("issueState returns the state gh prints and the args it was called with", () => {
  const calls: string[][] = [];
  const result = issueState({
    repo: "AndersCan/justus",
    number: 12,
    runGh: (args) => {
      calls.push(args);
      return "OPEN\n";
    },
  });
  expect({ result, calls }).toEqual({
    result: { ok: true, state: "OPEN" },
    calls: [["issue", "view", "12", "-R", "AndersCan/justus", "--json", "state", "-q", ".state"]],
  });
});

test("issueState reports gh stderr when the call fails", () => {
  const result = issueState({
    repo: "AndersCan/ekrooh",
    number: 45,
    runGh: () => {
      throw Object.assign(new Error("Command failed"), {
        stderr: "Could not resolve to an Issue\n",
      });
    },
  });
  expect(result).toEqual({
    ok: false,
    message: "cannot read AndersCan/ekrooh#45: Could not resolve to an Issue",
  });
});

test("issueState falls back to the error message when stderr is empty", () => {
  const result = issueState({
    repo: "AndersCan/justus",
    number: 7,
    runGh: () => {
      throw new Error("spawn gh ENOENT");
    },
  });
  expect(result).toEqual({
    ok: false,
    message: "cannot read AndersCan/justus#7: spawn gh ENOENT",
  });
});

test("stateOrUnknown returns the state and reports nothing on success", () => {
  const lines: string[] = [];
  const state = stateOrUnknown({ ok: true, state: "OPEN" }, { report: (line) => lines.push(line) });
  expect({ state, lines }).toEqual({ state: "OPEN", lines: [] });
});

test("stateOrUnknown reports the failure message and returns UNKNOWN", () => {
  const lines: string[] = [];
  const state = stateOrUnknown(
    { ok: false, message: "cannot read o/r#1: boom" },
    { report: (line) => lines.push(line) },
  );
  expect({ state, lines }).toEqual({ state: "UNKNOWN", lines: ["ERROR cannot read o/r#1: boom"] });
});
