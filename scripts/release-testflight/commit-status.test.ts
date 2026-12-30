import { expect, test } from "vite-plus/test";
import { left, right } from "../screens/either.ts";
import type { Either } from "../screens/either.ts";
import type { Check, GhRun } from "./commit-status.ts";
import { checkOf, checkStatus, POLL_MS, readStatusesWith, WAIT_MS } from "./commit-status.ts";
import { readConfig } from "./config.ts";
import type { ReleaseConfig } from "./config.ts";

const START = Date.parse("2026-12-28T12:00:00Z");
const SECOND = 1000;
const MINUTE = 60 * SECOND;

const env = {
  REPO: "AndersCan/justus",
  SHA: "a3c89ba0000000000000000000000000000000ff",
  OWNER: "AndersCan",
  VERSION: "2.0.0",
};

interface Row {
  context: string;
  state: string;
  createdAt: number;
  description: string;
  login: string;
}

function json(rows: Row[]): string {
  const entries = rows.map((row) => ({
    context: row.context,
    state: row.state,
    created_at: new Date(row.createdAt).toISOString(),
    description: row.description,
    creator: { login: row.login },
  }));
  return JSON.stringify(entries);
}

/** One status context under test: its check, and rows that pass, fail or (testflight only) mismatch. */
interface Kind {
  name: string;
  check: Check;
  passing: (createdAt: number) => Row;
  failing: (createdAt: number, state: string, login?: string) => Row;
  /** A success that is not for this version and test marker: testflight only. */
  mismatched?: (createdAt: number) => Row;
}

const TESTFLIGHT: Kind = {
  name: "mac/testflight",
  check: { context: "mac/testflight", owner: "AndersCan", version: "2.0.0", testBuild: false },
  passing: (createdAt) => ({
    context: "mac/testflight",
    state: "success",
    createdAt,
    description: "build 12 version 2.0.0",
    login: "AndersCan",
  }),
  failing: (createdAt, state, login = "AndersCan") => ({
    context: "mac/testflight",
    state,
    createdAt,
    description: "build 12 version 2.0.0",
    login,
  }),
  mismatched: (createdAt) => ({
    context: "mac/testflight",
    state: "success",
    createdAt,
    description: "build 12 version 1.9.0",
    login: "AndersCan",
  }),
};

const SIMULATOR: Kind = {
  name: "mac/simulator",
  check: { context: "mac/simulator", owner: "AndersCan", version: "2.0.0", testBuild: false },
  passing: (createdAt) => ({
    context: "mac/simulator",
    state: "success",
    createdAt,
    description: "",
    login: "AndersCan",
  }),
  failing: (createdAt, state, login = "AndersCan") => ({
    context: "mac/simulator",
    state,
    createdAt,
    description: "",
    login,
  }),
};

const KINDS = [TESTFLIGHT, SIMULATOR];

interface Script {
  read: () => Either<string, string>;
  reads: () => number;
}

/** Returns each step in turn, then repeats the last one. A step is a statuses list or a read error. */
function scripted(steps: Array<Either<string, string>>): Script {
  let index = 0;
  return {
    read: () => {
      const step = steps[Math.min(index, steps.length - 1)];
      index += 1;
      if (step === undefined) return left("no step");
      return step;
    },
    reads: () => index,
  };
}

function list(rows: Row[]): Either<string, string> {
  return right(json(rows));
}

interface Run {
  passed: boolean;
  buildNumber: string;
  warning: string;
  elapsed: number;
  reads: number;
  lines: string[];
}

interface RunOptions {
  steps: Array<Either<string, string>>;
  /** Defaults to true, the WAIT_FOR_STATUSES behaviour. */
  wait?: boolean;
}

/** Runs the check with a fake clock: sleep moves time on, and no real time passes. */
async function run(check: Check, options: RunOptions): Promise<Run> {
  let now = START;
  const script = scripted(options.steps);
  const lines: string[] = [];
  const outcome = await checkStatus({
    check,
    wait: options.wait ?? true,
    read: script.read,
    clock: {
      now: () => now,
      sleep: (ms) => {
        now += ms;
        return Promise.resolve();
      },
    },
    log: (line) => lines.push(line),
  });
  return { ...outcome, elapsed: now - START, reads: script.reads(), lines };
}

for (const kind of KINDS) {
  test(`${kind.name}: a passing status passes on the first read, even an older one`, async () => {
    const result = await run(kind.check, { steps: [list([kind.passing(START - MINUTE)])] });
    expect(result).toMatchObject({ passed: true, elapsed: 0, reads: 1, warning: "" });
  });

  test(`${kind.name}: a newer failure by the owner fails at once, while waiting`, async () => {
    const states = ["failure", "error"];
    const results = await Promise.all(
      states.map((state) =>
        run(kind.check, { steps: [list([]), list([kind.failing(START + 10 * SECOND, state)])] }),
      ),
    );
    expect(results.map((result) => result.warning)).toEqual(
      states.map((state) => `newest ${kind.name} status is ${state}`),
    );
    expect(results.map(({ passed, elapsed, reads }) => ({ passed, elapsed, reads }))).toEqual(
      states.map(() => ({ passed: false, elapsed: POLL_MS, reads: 2 })),
    );
  });

  test(`${kind.name}: 90 minutes without a passing status give passed=false`, async () => {
    const result = await run(kind.check, { steps: [list([])] });
    expect(result).toMatchObject({ passed: false, elapsed: WAIT_MS, reads: WAIT_MS / POLL_MS + 1 });
    expect(result.warning).toBe(
      `no passing ${kind.name} status within 90 minutes; last seen: no status yet`,
    );
  });

  test(`${kind.name}: an older failure keeps waiting, then a pass ends it`, async () => {
    const steps = [
      list([kind.failing(START - MINUTE, "failure")]),
      list([kind.failing(START - MINUTE, "failure")]),
      list([kind.passing(START + MINUTE)]),
    ];
    const result = await run(kind.check, { steps });
    expect(result).toMatchObject({ passed: true, elapsed: 2 * POLL_MS, reads: 3 });
  });

  test(`${kind.name}: a newer failure by someone else keeps waiting`, async () => {
    const steps = [
      list([kind.failing(START + 10 * SECOND, "failure", "someone-else")]),
      list([kind.passing(START + MINUTE)]),
    ];
    const result = await run(kind.check, { steps });
    expect(result).toMatchObject({ passed: true, reads: 2 });
  });

  test(`${kind.name}: no status keeps waiting, and a read error keeps waiting`, async () => {
    const steps = [
      list([]),
      left("gh api exited 1: HTTP 502"),
      list([kind.passing(START + MINUTE)]),
    ];
    const result = await run(kind.check, { steps });
    expect(result).toMatchObject({ passed: true, elapsed: 2 * POLL_MS, reads: 3 });
  });

  test(`${kind.name}: one log line per change of state, not one per read`, async () => {
    const steps = [
      list([]),
      list([]),
      left("boom"),
      left("boom"),
      list([kind.passing(START + MINUTE)]),
    ];
    const result = await run(kind.check, { steps });
    expect(result.lines).toEqual([
      `${kind.name}: waiting, no status yet`,
      `${kind.name}: waiting, could not read the statuses: boom`,
      `${kind.name}: passed`,
    ]);
  });

  test(`${kind.name}: without WAIT_FOR_STATUSES one read decides, and a pending status is not passed`, async () => {
    const steps = [list([kind.failing(START - MINUTE, "pending")])];
    const result = await run(kind.check, { steps, wait: false });
    expect(result).toMatchObject({ passed: false, elapsed: 0, reads: 1, warning: "" });
  });

  test(`${kind.name}: without WAIT_FOR_STATUSES a read error is a warning and one read`, async () => {
    const result = await run(kind.check, {
      steps: [left("gh api exited 1: HTTP 404")],
      wait: false,
    });
    expect(result).toMatchObject({
      passed: false,
      reads: 1,
      warning: "gh api exited 1: HTTP 404",
    });
  });
}

test("testflight: another version or test marker keeps waiting", async () => {
  const steps = [
    list([TESTFLIGHT.mismatched?.(START + 10 * SECOND) ?? TESTFLIGHT.passing(START)]),
    list([TESTFLIGHT.passing(START + MINUTE)]),
  ];
  const result = await run(TESTFLIGHT.check, { steps });
  expect(result).toMatchObject({ passed: true, buildNumber: "12", reads: 2 });
  expect(result.lines[0]).toBe(
    "mac/testflight: waiting, newest mac/testflight status is success by AndersCan",
  );
});

test("testflight: a status with another test marker keeps waiting", async () => {
  const marked: Row = {
    ...TESTFLIGHT.passing(START + 10 * SECOND),
    description: "build 12 version 2.0.0 test",
  };
  const steps = [list([marked]), list([TESTFLIGHT.passing(START + MINUTE)])];
  const result = await run(TESTFLIGHT.check, { steps });
  expect(result).toMatchObject({ passed: true, reads: 2 });
});

test("the wait reads the newest status of its context, not the newest of any", async () => {
  const other: Row = {
    ...SIMULATOR.passing(START + 20 * SECOND),
    context: "mac/other",
    state: "failure",
  };
  const result = await run(SIMULATOR.check, { steps: [list([SIMULATOR.passing(START), other])] });
  expect(result).toMatchObject({ passed: true, reads: 1 });
});

test("the simulator wait reads the owner's success, not a success from someone else", async () => {
  const steps = [
    list([SIMULATOR.failing(START, "success", "someone-else")]),
    list([SIMULATOR.passing(START + MINUTE)]),
  ];
  const result = await run(SIMULATOR.check, { steps });
  expect(result).toMatchObject({ passed: true, reads: 2 });
});

test("a bad statuses response is not a pass, and waiting keeps reading", async () => {
  const steps = [right("<html>"), list([TESTFLIGHT.passing(START + MINUTE)])];
  const result = await run(TESTFLIGHT.check, { steps });
  expect(result).toMatchObject({ passed: true, reads: 2 });
  expect(result.lines[0]).toBe(
    "mac/testflight: waiting, could not read the statuses: the statuses response is not JSON",
  );
});

test("testflight: a passed status gives passed and its build number", async () => {
  const result = await run(TESTFLIGHT.check, {
    steps: [list([TESTFLIGHT.passing(START)])],
    wait: false,
  });
  expect(result).toMatchObject({ passed: true, buildNumber: "12", warning: "" });
});

interface ReadOnceOptions {
  read: (options: { repo: string; sha: string }) => Either<string, string>;
}

/** Reads once from the configuration in `vars`, as the workflow step does. */
function readOnceFor(
  vars: Record<string, string | undefined>,
  options: ReadOnceOptions,
): Promise<{ passed: boolean; buildNumber: string; warning: string }> {
  const config = readConfig(vars);
  if (!config.ok) return Promise.resolve({ passed: false, buildNumber: "", warning: config.error });
  const current: ReleaseConfig = config.value;
  return checkStatus({
    check: checkOf(current),
    wait: false,
    read: () => options.read({ repo: current.repo, sha: current.sha }),
    clock: { now: () => START, sleep: () => Promise.resolve() },
    log: () => {},
  });
}

test("bad JSON gives passed=false and a warning, without a throw", async () => {
  const outcome = await readOnceFor(env, { read: () => right("<html>") });
  expect(outcome).toEqual({
    passed: false,
    buildNumber: "",
    warning: "the statuses response is not JSON",
  });
});

test("a gh that cannot start gives passed=false, without a throw", async () => {
  function fakeGh(): GhRun {
    return { error: "spawn gh ENOENT", status: undefined, stdout: "", stderr: "" };
  }
  const outcome = await readOnceFor(env, { read: readStatusesWith(fakeGh) });
  expect(outcome).toEqual({ passed: false, buildNumber: "", warning: "spawn gh ENOENT" });
});

test("a gh that exits non-zero gives passed=false with its stderr, without a throw", async () => {
  function fakeGh(): GhRun {
    return { error: undefined, status: 1, stdout: "", stderr: " HTTP 404 \n" };
  }
  const outcome = await readOnceFor(env, { read: readStatusesWith(fakeGh) });
  expect(outcome).toEqual({
    passed: false,
    buildNumber: "",
    warning: "gh api exited 1: HTTP 404",
  });
});

test("missing environment gives passed=false and never reads the statuses", async () => {
  let read = false;
  const outcome = await readOnceFor(
    { REPO: "AndersCan/justus" },
    {
      read: () => {
        read = true;
        return right("[]");
      },
    },
  );
  expect(outcome).toEqual({
    passed: false,
    buildNumber: "",
    warning: "not set: SHA, OWNER, VERSION",
  });
  expect(read).toBe(false);
});

test("the simulator context needs no version", () => {
  const config = readConfig({
    CONTEXT: "mac/simulator",
    REPO: "AndersCan/justus",
    SHA: "a3c89ba",
    OWNER: "AndersCan",
  });
  expect(config).toMatchObject({ ok: true, value: { context: "mac/simulator", wait: false } });
});

test("an unknown context is refused by name", () => {
  expect(readConfig({ ...env, CONTEXT: "mac/other" })).toEqual({
    ok: false,
    error: "unknown status context: mac/other",
  });
});

test("WAIT_FOR_STATUSES is on only when it says true", () => {
  expect(readConfig({ ...env, WAIT_FOR_STATUSES: "true" })).toMatchObject({
    value: { wait: true },
  });
  expect(readConfig({ ...env, WAIT_FOR_STATUSES: "yes" })).toMatchObject({
    value: { wait: false },
  });
  expect(readConfig(env)).toMatchObject({ value: { wait: false } });
});

test("a read error from the reader itself gives passed=false", async () => {
  const outcome = await readOnceFor(env, { read: () => left("boom") });
  expect(outcome).toEqual({ passed: false, buildNumber: "", warning: "boom" });
});
