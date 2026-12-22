import { describe, expect, it } from "vite-plus/test";
import { createProgressReporter } from "./progress-reporter";

function setup() {
  const clock = { now: 0 };
  const seen: number[] = [];
  const reporter = createProgressReporter({
    now: () => clock.now,
    onPercent: (percent) => seen.push(percent),
  });
  return { reporter, seen, clock };
}

describe("createProgressReporter", () => {
  it("reports whole percents that only rise", () => {
    const { reporter, seen, clock } = setup();
    clock.now = 0;
    reporter.update(0.1);
    clock.now = 300;
    reporter.update(0.1005);
    clock.now = 600;
    reporter.update(0.3);
    clock.now = 900;
    reporter.update(0.2);
    clock.now = 1200;
    reporter.update(0.4);
    expect(seen).toEqual([10, 30, 40]);
  });

  it("waits at least 250 ms between reports", () => {
    const { reporter, seen, clock } = setup();
    clock.now = 0;
    reporter.update(0.1);
    clock.now = 100;
    reporter.update(0.2);
    clock.now = 249;
    reporter.update(0.3);
    clock.now = 250;
    reporter.update(0.4);
    expect(seen).toEqual([10, 40]);
  });

  it("never reports 100 before finish", () => {
    const { reporter, seen, clock } = setup();
    clock.now = 0;
    reporter.update(1);
    clock.now = 500;
    reporter.update(2);
    expect(seen).toEqual([99]);
  });

  it("finish reports 100 even inside the interval", () => {
    const { reporter, seen, clock } = setup();
    clock.now = 0;
    reporter.update(0.99);
    clock.now = 10;
    reporter.finish();
    expect(seen).toEqual([99, 100]);
  });
});
