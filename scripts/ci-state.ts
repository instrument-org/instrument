// Says where CI stands on the branch a landing goes onto. scripts/land.sh
// prints it before its own checks and lands whatever it says: the landing
// session fixes a failure its branch touches and names the rest in its report.
//
//   node scripts/ci-state.ts <branch>
//
// The last finished run can be commits behind, since runs take minutes and a
// later push may have replaced one, so it says how far back that run is and
// what became of the newest push's. Under each failure it says since which
// run it has been red and, for a test, the commits in the push that turned
// it red that changed that test's file, so the session that broke it can tell.
// Without gh, the network or an answer within seconds it says so.
//
//   node scripts/ci-state.ts <branch> --after <sha>
//
// Waits for CI on a commit just pushed to the branch and says what it turned
// red: the failures its run has that none of the few finished runs before it had.
// scripts/land.sh prints it after a push, for the landing session to run in
// the background and fix what it names; what was red before is not its own.
//
//   node scripts/ci-state.ts <branch> --candidate <landing branch> <sha>
//
// Waits for CI on a landing's change, pushed as `sha` to its own branch before
// it lands (scripts/land-checks.sh ci), and exits nonzero when that run fails
// what none of the last few finished runs on <branch> failed. Jobs that fail
// run once more first, in case they flaked.
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

/** GitHub's answer to a GET of this path under the repo. */
type GitHub = (pathname: string) => Promise<unknown>;
type Run = {
  conclusion: null | string;
  event: string;
  head_sha: string;
  html_url: string;
  id: number;
  run_attempt?: number;
  status: string;
};
type Job = {
  conclusion: null | string;
  id: number;
  name: string;
  steps?: { conclusion: null | string; name: string }[];
};
type Annotation = {
  annotation_level: string;
  message: string;
  path: string;
  title: null | string;
};

/** How many finished runs before the last one are read to find where each failure began. */
const RUNS_READ_BACK = 25;

/** GitHub keeps this many of a step's errors as annotations and drops the rest. */
const ANNOTATIONS_KEPT = 10;

const plural = (count: number, one: string) =>
  `${count} ${one}${count === 1 ? "" : "s"}`;

/** A job's name without its shard, which tests move between. */
const jobFamily = (name: string) => name.replace(/ \d+\/\d+\)$/, ")");

/** What a failed job failed on: test files, Turbo tasks, or the steps themselves. */
async function failuresOf(github: GitHub, job: Job) {
  // `as`: GitHub's REST answers are untyped JSON; the types name the fields read.
  const annotations = (
    (await github(
      `check-runs/${job.id}/annotations?per_page=100`,
    )) as Annotation[]
  ).filter(({ annotation_level }) => annotation_level === "failure");
  const names = new Set<string>();
  const tasks = new Set<string>();
  for (const annotation of annotations) {
    const task = / run ([\w:-]+)(?: .*)? exited \(\d+\)/.exec(
      annotation.message,
    );
    if (task?.[1]) {
      tasks.add(task[1]);
    } else if (annotation.path !== ".github") {
      // The test file a title opens with, over the annotated line's own file,
      // which is a helper's when the test failed inside one. A title's path
      // starts at the package, so the package comes from the annotated path.
      const test = /(?:^|\s)(\S+\.test\.[cm]?[jt]sx?)(?:\s|$)/.exec(
        annotation.title ?? "",
      )?.[1];
      const owner = /^(.*?\/)?src\//.exec(annotation.path)?.[1] ?? "";
      names.add(test ? owner + test : annotation.path);
    }
  }
  if (names.size === 0) {
    for (const task of tasks) {
      names.add(task);
    }
  }
  if (names.size === 0) {
    for (const step of job.steps ?? []) {
      if (step.conclusion === "failure") {
        names.add(step.name);
      }
    }
  }
  return {
    failures: [...names].map((name) => `${jobFamily(job.name)}: ${name}`),
    truncated: annotations.length >= ANNOTATIONS_KEPT,
  };
}

async function failuresOfRun(github: GitHub, run: Run) {
  if (run.conclusion === "success") {
    return { failures: [], truncated: [] };
  }
  // A run whose failed jobs ran again lists them under its newest attempt.
  // Its own path keeps that read from the week-long copy of the first one.
  const attempt = run.run_attempt ?? 1;
  const { jobs } = (await github(
    attempt > 1
      ? `actions/runs/${run.id}/attempts/${attempt}/jobs?per_page=100`
      : `actions/runs/${run.id}/jobs?per_page=100`,
  )) as {
    jobs: Job[];
  };
  const failed = jobs.filter(
    ({ conclusion }) => conclusion === "failure" || conclusion === "timed_out",
  );
  const found = await Promise.all(
    failed.map(async (job) => ({
      family: jobFamily(job.name),
      ...(await failuresOf(github, job)),
    })),
  );
  return {
    failures: [...new Set(found.flatMap(({ failures }) => failures))].sort(),
    truncated: found.flatMap(({ family, truncated }) =>
      truncated ? [family] : [],
    ),
  };
}

/** The test file a failure names, as `Tests (Windows): <file>` does, if any. */
const fileOfFailure = (failure: string) =>
  /^[^:]+: (\S+\.test\.[cm]?[jt]sx?)$/.exec(failure)?.[1];

/** The branch's CI runs a landing reads, newest first: its pushes', and on a branch other than main its pull requests'. */
async function runsOf(github: GitHub, branch: string) {
  const { workflow_runs } = (await github(
    `actions/workflows/ci.yml/runs?branch=${encodeURIComponent(branch)}&per_page=50`,
  )) as { workflow_runs: Run[] };
  // A fork's pull request can come from a branch of main's name.
  return workflow_runs.filter(
    ({ conclusion, event }) =>
      conclusion !== "skipped" &&
      (event === "push" || (event === "pull_request" && branch !== "main")),
  );
}

/** Whether a run finished with an answer: passed, failed or timed out, not canceled. */
const isFinished = ({ conclusion, status }: Run) =>
  status === "completed" &&
  ["failure", "startup_failure", "success", "timed_out"].includes(
    conclusion ?? "",
  );

/** How many finished runs before a push's own `addedFailures` counts as what was red already. */
const RUNS_BEFORE = 5;

/** A run's failures, with a red run that named none as the run itself. */
async function namedFailures(github: GitHub, run: Run) {
  const { failures } = await failuresOfRun(github, run);
  return failures.length === 0 && run.conclusion !== "success"
    ? ["CI: the run itself"]
    : failures;
}

/**
 * What CI on `sha`, pushed to `branch`, turned red, or undefined while its
 * run has not finished. A run canceled for a later push is followed to that
 * push's, which carries the commits after `sha` as well.
 */
export async function addedFailures({
  branch,
  github,
  sha,
}: {
  branch: string;
  github: GitHub;
  sha: string;
}): Promise<string[] | undefined> {
  const runs = await runsOf(github, branch);
  const own = runs.findIndex(({ head_sha }) => head_sha === sha);
  if (own === -1) {
    return undefined;
  }
  let at = own;
  while (at > 0 && runs[at]?.conclusion === "cancelled") {
    at--;
  }
  const run = runs[at];
  if (!run || run.status !== "completed" || run.conclusion === "cancelled") {
    return undefined;
  }
  const lines: string[] = [];
  if (at !== own) {
    lines.push(
      `CI on ${sha.slice(0, 9)} was canceled for a later push; read the run on ${run.head_sha.slice(0, 9)}, which carries the commits after it too`,
    );
  }
  // A failure any of the last few runs had is older than this push, or a
  // flake: one run alone would hand each flake to whoever pushed next.
  const before = runs
    .slice(own + 1)
    .filter(isFinished)
    .slice(0, RUNS_BEFORE);
  const was = new Set(
    (
      await Promise.all(before.map((each) => namedFailures(github, each)))
    ).flat(),
  );
  const added = (await namedFailures(github, run)).filter(
    (failure) => !was.has(failure),
  );
  if (added.length === 0) {
    lines.push(
      run.conclusion === "success"
        ? `CI is green on ${run.head_sha.slice(0, 9)}`
        : `CI on ${run.head_sha.slice(0, 9)} turned nothing red; what fails there failed in the runs before it too`,
    );
    return lines;
  }
  lines.push(
    `CI on ${run.head_sha.slice(0, 9)} turned these red on ${branch}, so they are this landing's to fix: ${run.html_url}`,
    ...added.map((failure) => `  ${failure}`),
  );
  return lines;
}

/**
 * The finished run of CI on `sha`, pushed to the landing branch `candidate`,
 * and the failures it has that none of the last few finished runs on `branch`
 * had, or undefined while it has not finished.
 */
export async function candidateFailures({
  branch,
  candidate,
  github,
  sha,
}: {
  branch: string;
  candidate: string;
  github: GitHub;
  sha: string;
}): Promise<{ added: string[]; run: Run } | undefined> {
  const run = (await runsOf(github, candidate)).find(
    ({ head_sha }) => head_sha === sha,
  );
  if (!run || run.status !== "completed") {
    return undefined;
  }
  if (run.conclusion === "cancelled") {
    return { added: ["CI: the run was canceled"], run };
  }
  const before = (await runsOf(github, branch))
    .filter(isFinished)
    .slice(0, RUNS_BEFORE);
  const was = new Set(
    (
      await Promise.all(before.map((each) => namedFailures(github, each)))
    ).flat(),
  );
  const added = (await namedFailures(github, run)).filter(
    (failure) => !was.has(failure),
  );
  return { added, run };
}

export async function ciState({
  behind,
  branch,
  github,
  tip,
  touched = () => [],
}: {
  /** How many commits the branch has past a run's, or undefined for one git lacks. */
  behind: (sha: string) => number | undefined;
  branch: string;
  github: GitHub;
  /** The newest commit pushed to the branch. */
  tip: string;
  /** Each commit after `from` up to `to` that changed `file`, as its short sha and subject. */
  touched?: (from: string, to: string, file: string) => string[];
}): Promise<string[]> {
  const runs = await runsOf(github, branch);
  const finished = runs.filter(isFinished);
  const last = finished[0];
  const lines: string[] = [];

  const newest = runs.find(({ head_sha }) => head_sha === tip);
  if (!newest) {
    lines.push(`the newest push (${tip.slice(0, 9)}) has no CI run`);
  } else if (newest.status !== "completed") {
    lines.push(`CI is still running on the newest push (${tip.slice(0, 9)})`);
  } else if (newest !== last) {
    lines.push(
      `CI on the newest push (${tip.slice(0, 9)}) was ${newest.conclusion ?? "left unfinished"}`,
    );
  }
  if (!last) {
    lines.push(`no finished CI run on ${branch}`);
    return lines;
  }

  const back = behind(last.head_sha);
  const where = `${last.head_sha.slice(0, 9)}, ${
    back === undefined
      ? "a commit not here"
      : back === 0
        ? "the newest push"
        : `${plural(back, "commit")} back`
  }`;
  const { failures, truncated } = await failuresOfRun(github, last);
  if (failures.length === 0 && last.conclusion === "success") {
    lines.push(`CI is green on ${branch} (${where})`);
    return lines;
  }
  lines.push(`CI is red on ${branch} (${where}): ${last.html_url}`);
  // A run whose failed jobs named nothing is still red.
  // The runs before the last, newest first, read only for where each of its
  // failures began.
  // A run GitHub did not answer for ends the walk there.
  const read = await Promise.all(
    finished.slice(1, RUNS_READ_BACK + 1).map(async (run) => {
      const found = await failuresOfRun(github, run).catch(() => undefined);
      return found && { failures: new Set(found.failures), sha: run.head_sha };
    }),
  );
  const unread = read.indexOf(undefined);
  const earlier = (unread === -1 ? read : read.slice(0, unread)).filter(
    (run) => run !== undefined,
  );
  for (const failure of failures.length > 0
    ? failures
    : ["CI: the run itself"]) {
    lines.push(`  ${failure}`);
    const passed = earlier.findIndex((run) => !run.failures.has(failure));
    if (passed === 0) {
      continue;
    }
    const since = passed === -1 ? earlier.at(-1) : earlier[passed - 1];
    if (!since) {
      continue;
    }
    const red = `${since.sha.slice(0, 9)}, ${plural(passed === -1 ? earlier.length + 1 : passed + 1, "run")}`;
    const file = fileOfFailure(failure);
    const before = earlier[passed];
    const changed = file && before ? touched(before.sha, since.sha, file) : [];
    lines.push(
      passed === -1
        ? `    red at least since ${red}`
        : changed.length > 0
          ? `    red since ${red}, after ${changed.join("; ")}`
          : `    red since ${red}`,
    );
  }
  for (const family of truncated) {
    lines.push(
      `  ${family}: GitHub lists ${ANNOTATIONS_KEPT} errors a step, so more may be failing there`,
    );
  }
  return lines;
}

/** How often, and for how long, `--after` asks GitHub about the run. */
const AFTER_POLL_MS = 60_000;
const AFTER_WAIT_MS = 60 * 60_000;

/** Where CI on `sha` stands while it runs, as `CI on <sha>: 9 of 14 jobs done`. */
async function progressOf(github: GitHub, branch: string, sha: string) {
  const run = (await runsOf(github, branch)).find(
    ({ head_sha }) => head_sha === sha,
  );
  if (!run) {
    return `waiting for CI to start on ${sha.slice(0, 9)}`;
  }
  // `as`: GitHub's REST answers are untyped JSON; the types name the fields read.
  const { jobs } = (await github(
    `actions/runs/${run.id}/jobs?per_page=100`,
  )) as { jobs: Job[] };
  const done = jobs.filter(({ conclusion }) => conclusion !== null).length;
  return `CI on ${sha.slice(0, 9)}: ${done} of ${plural(jobs.length, "job")} done, ${run.html_url}`;
}

/**
 * Prints what CI on `sha` turned red once its run finishes, or that it never
 * did, and a line each time its progress changes before then, so whoever
 * reads the background task's output can see what it waits on.
 */
async function reportAfterPush(github: GitHub, branch: string, sha: string) {
  const deadline = Date.now() + AFTER_WAIT_MS;
  let lines: string[] | undefined;
  let progress: string | undefined;
  let limited: string | undefined;
  while (!lines && Date.now() < deadline) {
    // A failed read is asked again at the next poll, or once GitHub's rate
    // limit resets when that is what failed.
    let resetAt = 0;
    const failed = (error: unknown) => {
      if (error instanceof RateLimited) {
        resetAt = error.resetAt ?? 0;
        if (error.message !== limited) {
          console.log(`land: ${error.message}; waiting`);
          limited = error.message;
        }
      }
      return undefined;
    };
    lines = await addedFailures({ branch, github, sha }).catch(failed);
    if (!lines) {
      const now = resetAt
        ? undefined
        : await progressOf(github, branch, sha).catch(failed);
      if (now && now !== progress) {
        console.log(`land: ${now}`);
        progress = now;
      }
      const wait = Math.min(
        Math.max(AFTER_POLL_MS, resetAt - Date.now()),
        Math.max(0, deadline - Date.now()),
      );
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  for (const line of lines ?? [
    `CI on ${sha.slice(0, 9)} did not finish within ${AFTER_WAIT_MS / 60_000} minutes`,
  ]) {
    console.log(line.startsWith("  ") ? line : `land: ${line}`);
  }
}

/** How often, and for how long, `--candidate` asks GitHub about the run. */
const CANDIDATE_POLL_MS = 30_000;
const CANDIDATE_WAIT_MS = 45 * 60_000;

/**
 * Waits for CI on a landing's change and says whether it may land: true when
 * the run fails nothing the target's recent runs did not. A run that does gets
 * its failed jobs run once more, since a flake would otherwise stop the
 * landing, and is judged on that attempt.
 */
async function checkCandidate({
  branch,
  candidate,
  github,
  rerun,
  sha,
}: {
  branch: string;
  candidate: string;
  github: GitHub;
  /** Runs a finished run's failed jobs again. */
  rerun: (id: number) => Promise<void>;
  sha: string;
}) {
  const deadline = Date.now() + CANDIDATE_WAIT_MS;
  /** The attempt to judge, once the failed jobs ran again. */
  let awaited: number | undefined;
  let progress: string | undefined;
  while (Date.now() < deadline) {
    const found = await candidateFailures({
      branch,
      candidate,
      github,
      sha,
    }).catch(() => undefined);
    const attempt = found?.run.run_attempt ?? 1;
    if (found && (awaited === undefined || attempt >= awaited)) {
      const { added, run } = found;
      if (added.length === 0) {
        console.log(
          run.conclusion === "success"
            ? `land: CI passed on this change: ${run.html_url}`
            : `land: CI on this change fails only what ${branch} fails already, so it goes on; name those in your report: ${run.html_url}`,
        );
        return true;
      }
      if (awaited === undefined && run.conclusion !== "cancelled") {
        console.log(
          `land: CI on this change failed; running the failed jobs once more, in case they flaked: ${run.html_url}`,
        );
        for (const failure of added) {
          console.log(`  ${failure}`);
        }
        await rerun(run.id);
        awaited = attempt + 1;
        progress = undefined;
      } else {
        console.log(
          `land: CI on this change fails what ${branch} does not, so it does not land: ${run.html_url}`,
        );
        for (const failure of added) {
          console.log(`  ${failure}`);
        }
        return false;
      }
    } else {
      const now = await progressOf(github, candidate, sha).catch(
        () => undefined,
      );
      if (now && now !== progress) {
        console.log(`land: ${now}`);
        progress = now;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, CANDIDATE_POLL_MS));
  }
  console.log(
    `land: CI on ${sha.slice(0, 9)} did not finish within ${CANDIDATE_WAIT_MS / 60_000} minutes`,
  );
  return false;
}

/** GitHub refusing reads until its rate limit resets, at `resetAt` when known. */
class RateLimited extends Error {
  readonly resetAt?: number;
  constructor(resetAt?: number) {
    super(
      resetAt
        ? `GitHub's API rate limit is used up until ${new Date(resetAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
        : "GitHub's API rate limit is used up",
    );
    this.resetAt = resetAt;
  }
}

/** How long a read of a branch's runs, or of a run still going, is shared. */
const SHARED_READ_MS = 50_000;
/** How long a finished run's jobs and a job's annotations stay on disk. */
const KEPT_READ_MS = 7 * 24 * 60 * 60_000;
/** Reads in flight at once: a burst of parallel reads trips GitHub's secondary rate limit. */
const READS_AT_ONCE = 4;

/**
 * `get` with its answers shared through files in `dir`, so every landing and
 * every `--after` wait on this computer reads each answer from GitHub once:
 * a job's annotations and a run's jobs once all are done never change and are
 * kept for a week, anything else for SHARED_READ_MS. At most READS_AT_ONCE
 * reads go to GitHub at a time.
 */
export function sharedReads(get: GitHub, dir: string, now = Date.now): GitHub {
  fs.mkdirSync(dir, { recursive: true });
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    try {
      if (now() - fs.statSync(file).mtimeMs > KEPT_READ_MS) {
        fs.rmSync(file);
      }
    } catch {
      // Another process pruned it first.
    }
  }
  let inFlight = 0;
  const queued: (() => void)[] = [];
  return async (pathname) => {
    const file = path.join(dir, `${pathname.replace(/[^\w.-]+/g, "_")}.json`);
    try {
      // `as`: the file holds what this function wrote below.
      const kept = JSON.parse(fs.readFileSync(file, "utf8")) as {
        at: number;
        body: unknown;
        done: boolean;
      };
      if (kept.done || now() - kept.at < SHARED_READ_MS) {
        return kept.body;
      }
    } catch {
      // Not read yet, or written by a version that wrote something else.
    }
    while (inFlight >= READS_AT_ONCE) {
      await new Promise<void>((resolve) => queued.push(resolve));
    }
    inFlight++;
    let body: unknown;
    try {
      body = await get(pathname);
    } finally {
      inFlight--;
      queued.shift()?.();
    }
    // `as`: only the field that says whether a run's jobs are all done is read.
    const jobs = (body as { jobs?: { status?: string }[] }).jobs;
    const done =
      /^check-runs\/\d+\/annotations/.test(pathname) ||
      (/^actions\/runs\/\d+\/jobs/.test(pathname) &&
        Array.isArray(jobs) &&
        jobs.length > 0 &&
        jobs.every(({ status }) => status === "completed"));
    const temporary = `${file}.${process.pid}`;
    fs.writeFileSync(temporary, JSON.stringify({ at: now(), body, done }));
    fs.renameSync(temporary, file);
    return body;
  };
}

if (import.meta.main) {
  const [branch = "main", flag, flagArg, candidateSha] = process.argv.slice(2);
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  const run = promisify(execFile);
  const fromGitHub: GitHub = async (pathname) => {
    try {
      return JSON.parse(
        (
          await run("gh", ["api", `repos/{owner}/{repo}/${pathname}`], {
            maxBuffer: 1 << 28,
            timeout: 5000,
          })
        ).stdout,
      ) as unknown;
    } catch (error) {
      // `as`: execFile's error carries the command's stderr.
      if (/rate limit/i.test((error as { stderr?: string }).stderr ?? "")) {
        // Asking for the limit does not count against it.
        const reset = await run("gh", [
          "api",
          "rate_limit",
          "--jq",
          ".resources.core | select(.remaining == 0) | .reset",
        ]).then(
          ({ stdout }) => Number(stdout.trim()) * 1000,
          () => 0,
        );
        throw new RateLimited(reset || undefined);
      }
      throw error;
    }
  };
  let github = fromGitHub;
  try {
    github = sharedReads(
      fromGitHub,
      path.join(
        git("rev-parse", "--path-format=absolute", "--git-common-dir"),
        "ci-state-reads",
      ),
    );
  } catch {
    // Outside a checkout every read goes to GitHub.
  }
  if (flag === "--after" && flagArg) {
    // GitHub names a run by its full sha, and a short one matches no run.
    let sha = flagArg;
    try {
      sha = git("rev-parse", "--verify", `${flagArg}^{commit}`);
    } catch {
      // Not fetched here: only a full sha finds its run.
    }
    if (!/^[0-9a-f]{40}$/.test(sha)) {
      console.log(
        `land: no commit ${flagArg} here; fetch it or give the full sha`,
      );
      process.exit(1);
    }
    await reportAfterPush(github, branch, sha);
    process.exit(0);
  }
  if (flag === "--candidate" && flagArg && candidateSha) {
    const passed = await checkCandidate({
      branch,
      candidate: flagArg,
      github,
      rerun: async (id) => {
        await run("gh", ["run", "rerun", String(id), "--failed"]);
      },
      sha: candidateSha,
    });
    process.exit(passed ? 0 : 1);
  }
  let lines: string[];
  try {
    lines = await ciState({
      behind: (sha) => {
        try {
          return Number(
            git("rev-list", "--count", `${sha}..refs/remotes/origin/${branch}`),
          );
        } catch {
          return undefined;
        }
      },
      branch,
      github,
      tip: git("rev-parse", `refs/remotes/origin/${branch}`),
      touched: (from, to, file) => {
        try {
          return git(
            "log",
            "--format=%h %s",
            `${from}..${to}`,
            "--",
            `:(top)${file}`,
          )
            .split("\n")
            .filter(Boolean);
        } catch {
          return [];
        }
      },
    });
  } catch (error) {
    const why = error instanceof Error ? error.message.split("\n")[0] : "";
    lines = [`could not read CI on ${branch} (${why ?? ""})`];
  }
  for (const line of lines) {
    console.log(line.startsWith("  ") ? line : `land: ${line}`);
  }
}
