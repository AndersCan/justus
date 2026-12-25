/** Reads a workflow run through GitHub's API, and asks for its failed jobs again. */
import type { Job, Run, RunPorts } from "./follow-run.ts";

export interface GitHubRunOptions {
  repo: string;
  runId: string;
  /** Calls `gh api` with these arguments and returns what it prints. Throws when the call fails. */
  callGitHub: (args: string[]) => string;
  log: (line: string) => void;
}

type GitHubRun = Pick<RunPorts, "readRun" | "readJobs" | "readMessages" | "rerunFailedJobs">;

export function createGitHubRun(options: GitHubRunOptions): GitHubRun {
  const { repo, runId, callGitHub, log } = options;
  const runPath = `repos/${repo}/actions/runs/${runId}`;

  /** A run is watched for hours, so one failed look only means looking again later. */
  function readRun(): Run {
    const filter = '[.status, (.conclusion // "none"), .run_attempt] | join(" ")';
    try {
      const line = callGitHub([runPath, "--jq", filter]).trim();
      const [status = "", conclusion = "", attempt = ""] = line.split(" ");
      return { status, conclusion, attempt: Number(attempt) };
    } catch {
      log("GitHub did not answer; looking again later");
      return { status: "unknown", conclusion: "none", attempt: 0 };
    }
  }

  function readJobs(): Job[] {
    const filter = '.jobs[] | [(.id | tostring), (.conclusion // "none"), .name] | join(" ")';
    const output = callGitHub([`${runPath}/jobs?filter=latest&per_page=100`, "--jq", filter]);
    const jobs: Job[] = [];
    for (const line of output.trim().split("\n")) {
      const [id = "", conclusion = "", ...name] = line.split(" ");
      jobs.push({ id, conclusion, name: name.join(" ") });
    }
    return jobs;
  }

  function readMessages(jobId: string): string[] {
    const path = `repos/${repo}/check-runs/${jobId}/annotations`;
    return callGitHub([path, "--jq", ".[].message"]).trim().split("\n");
  }

  function rerunFailedJobs(): void {
    callGitHub(["-X", "POST", `${runPath}/rerun-failed-jobs`]);
  }

  return { readRun, readJobs, readMessages, rerunFailedJobs };
}
