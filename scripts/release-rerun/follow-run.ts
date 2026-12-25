/**
 * Decides whether a run that ended may be run again, and follows it until there is nothing left to
 * run again. The one good reason: GitHub had no free runner for a job.
 */

/** The first run counts as one. GitHub gives up on a runner after about 15 minutes. */
export const MAX_ATTEMPTS = 6;
/** GitHub's words on a job it dropped because no runner took it. */
const NO_RUNNER = "was not acquired by Runner";

export interface Run {
  status: string;
  /** Empty while the run is going. */
  conclusion: string;
  attempt: number;
}

export interface Job {
  id: string;
  conclusion: string;
  name: string;
}

export interface FailedJob {
  name: string;
  /** What GitHub wrote on the job. */
  messages: string[];
}

export interface Verdict {
  shouldRerun: boolean;
  reason: string;
}

export interface RunPorts {
  readRun: () => Run;
  readJobs: () => Job[];
  readMessages: (jobId: string) => string[];
  rerunFailedJobs: () => void;
  wait: () => Promise<void>;
  log: (line: string) => void;
}

interface JudgeOptions {
  failed: FailedJob[];
}

function foundNoRunner(job: FailedJob): boolean {
  return job.messages.some((message) => message.includes(NO_RUNNER));
}

function namesOf(jobs: FailedJob[]): string {
  const names = jobs.map((job) => job.name);
  return names.join(", ");
}

/** Decides on a run that has ended. */
export function judge(run: Run, options: JudgeOptions): Verdict {
  const { failed } = options;
  if (run.conclusion === "success") return { shouldRerun: false, reason: "the run passed" };
  if (run.conclusion === "cancelled") {
    return { shouldRerun: false, reason: "somebody cancelled the run" };
  }
  if (failed.length === 0) return { shouldRerun: false, reason: "no failed job found" };

  const broken = failed.filter((job) => !foundNoRunner(job));
  if (broken.length > 0) {
    return { shouldRerun: false, reason: `a real failure: ${namesOf(broken)}` };
  }
  if (run.attempt >= MAX_ATTEMPTS) {
    return {
      shouldRerun: false,
      reason: `no runner after ${run.attempt} attempts: ${namesOf(failed)}`,
    };
  }
  return { shouldRerun: true, reason: `no runner for: ${namesOf(failed)}` };
}

function readFailedJobs(ports: RunPorts): FailedJob[] {
  const failed: FailedJob[] = [];
  for (const job of ports.readJobs()) {
    if (job.conclusion === "success" || job.conclusion === "skipped") continue;
    failed.push({ name: job.name, messages: ports.readMessages(job.id) });
  }
  return failed;
}

/**
 * Judges a run that has ended and runs its dropped jobs again. Returns undefined when GitHub did
 * not answer: nothing is decided then, so the same attempt can be judged again.
 */
function judgeAndRerun(run: Run, ports: RunPorts): Verdict | undefined {
  try {
    const verdict = judge(run, { failed: readFailedJobs(ports) });
    ports.log(`attempt ${run.attempt}: ${verdict.reason}`);
    if (verdict.shouldRerun) ports.rerunFailedJobs();
    return verdict;
  } catch {
    ports.log("GitHub did not answer; looking again later");
    return undefined;
  }
}

/** Runs the dropped jobs again until the run passes or stops for another reason. Returns the last verdict. */
export async function followRun(ports: RunPorts): Promise<Verdict> {
  let judgedAttempt = 0;
  for (;;) {
    const run = ports.readRun();
    // Right after a re-run is asked for, GitHub can still show the attempt before it.
    if (run.status !== "completed" || run.attempt === judgedAttempt) {
      await ports.wait();
      continue;
    }
    const verdict = judgeAndRerun(run, ports);
    if (!verdict) {
      await ports.wait();
      continue;
    }
    if (!verdict.shouldRerun) return verdict;
    judgedAttempt = run.attempt;
  }
}
