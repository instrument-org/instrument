/**
 * The #releases card while a release builds: posted as soon as the tag is
 * pushed, then redrawn as each platform's build moves along, until the
 * publish job turns it into the release card (`release-summary.ts post
 * --channel --ts`). It never posts a mention, since Slack notifies only on a
 * new message and the build can still fail; the release card's thread reply
 * asks for whatever needs a person.
 *
 *   node release-progress.ts announce --tag <tag> [--output <file>]
 *   node release-progress.ts watch --tag <tag> --channel <id> --ts <ts> [--settle]
 *   node release-progress.ts preview --tag <tag> --run <id>   (prints the card for a past run)
 *
 * Each card estimates from the timings of the last release that went through
 * (`runTimings`). `announce` posts the card and appends its `channel` and
 * `ts` to `--output` (a job's `$GITHUB_OUTPUT`). `watch` reads the run's jobs every 20 seconds
 * and redraws the card when they change, and returns once every other job is
 * done or the publish job starts posting the release card. `--settle` waits
 * at most a minute for the jobs to finish, for the step that runs when the
 * run is canceled while its jobs wind down. A run that ends with a job
 * failed or canceled leaves `watch` exiting 1, which puts its job among the
 * ones "Re-run failed jobs" runs again, so the card follows the retry. Both
 * read the run from the Actions environment (GITHUB_API_URL,
 * GITHUB_REPOSITORY, GITHUB_RUN_ID,
 * GITHUB_SERVER_URL) with GH_TOKEN, and post with SLACK_BOT_TOKEN and
 * SLACK_RELEASE_CHANNEL. A failure logs a warning and exits cleanly, so the
 * card can never hold up a release.
 */
import { appendFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import { slackApi, versionName } from "./release-summary.ts";

/** A job of a workflow run, as GitHub's jobs API lists it. */
export type RunJob = {
  completed_at: string | null;
  conclusion: string | null;
  html_url: string;
  name: string;
  started_at: string | null;
  status: string;
  steps?: {
    completed_at?: string | null;
    conclusion: string | null;
    name: string;
    started_at?: string | null;
    status: string;
  }[];
};

/**
 * How long a job took in the last release that went through: its length and
 * each step's start and end, in ms from the job's start, by step name.
 */
type JobTiming = {
  steps: Record<string, { end: number; start: number }>;
  total: number;
};

/** Each job's usual timing, by job name. */
export type RunTimings = Record<string, JobTiming>;

/** Release jobs in `release.yml` that are not a platform's build, by their `name:`. */
const NEWER_JOB = "Check for a Newer Release";
const PUBLISH_JOB = "Publish GitHub Release";
/** The publish job's step that turns this card into the release card. */
const PUBLISH_SLACK_STEP = "Post to Slack";
const CARD_JOBS = new Set(["Post the Slack card", "Update the Slack card"]);

/** Build job names (`<matrix.os> <matrix.arch>`) as people say them, in card order. */
const PLATFORMS: Record<string, string> = {
  "macos arm64": "Mac (Apple silicon)",
  "macos x64": "Mac (Intel)",
  "windows-latest x64": "Windows",
  "ubuntu-latest x64": "Linux x64",
  "ubuntu-latest arm64": "Linux arm64",
  [PUBLISH_JOB]: "Publishing",
};

/** Step names that read poorly on the card, as a person would say them. */
const STEP_NAMES: Record<string, string> = {
  "Run ./.github/actions/prepare": "Installing dependencies",
  "Run ./.github/actions/setup-binary-caches": "Restoring caches",
  "Set up job": "Starting",
};

function isBuild(job: RunJob) {
  return (
    job.name !== NEWER_JOB &&
    job.name !== PUBLISH_JOB &&
    !CARD_JOBS.has(job.name)
  );
}

function platformOrder(job: RunJob) {
  const index = Object.keys(PLATFORMS).indexOf(job.name);
  return index === -1 ? Number.MAX_SAFE_INTEGER : index;
}

function stepName(name: string) {
  return (
    STEP_NAMES[name] ?? name.replace(/^Run (?:\S+\/)?([^/@\s]+)@\S+$/, "$1")
  );
}

/** The usual timing of each job in a finished run, for estimating the next one. */
export function runTimings(jobs: RunJob[]): RunTimings {
  const timings: RunTimings = {};
  for (const job of jobs) {
    if (job.conclusion !== "success" || !job.started_at || !job.completed_at) {
      continue;
    }
    const start = Date.parse(job.started_at);
    const steps: JobTiming["steps"] = {};
    for (const step of job.steps ?? []) {
      if (step.started_at && step.completed_at) {
        steps[step.name] = {
          end: Date.parse(step.completed_at) - start,
          start: Date.parse(step.started_at) - start,
        };
      }
    }
    // The card is the publish job's until it starts posting the release card.
    const handOver =
      job.name === PUBLISH_JOB ? steps[PUBLISH_SLACK_STEP]?.start : undefined;
    timings[job.name] = {
      steps,
      total: handOver ?? Date.parse(job.completed_at) - start,
    };
  }
  return timings;
}

/**
 * How long a step may run past its usual length before the card says the run
 * is taking longer than usual. Most steps usually take a few seconds, and a
 * runner that takes a few more is not news.
 */
const OVERDUE_GRACE_MS = 2 * 60_000;

/**
 * How far a running job is through its usual timing: the usual time of the
 * steps it has finished plus the time in its current step, up to that step's
 * usual length, so a slow step holds the bar rather than running it out.
 */
function jobProgress(job: RunJob, timing: JobTiming, now: number) {
  if (!job.started_at) {
    return { done: 0, elapsed: 0, overdue: false, total: timing.total };
  }
  let done = 0;
  let overdue = false;
  for (const step of job.steps ?? []) {
    const usual = timing.steps[step.name];
    if (!usual) {
      continue;
    }
    if (step.status === "completed") {
      done = Math.max(done, usual.end);
    } else if (step.status === "in_progress" && step.started_at) {
      const inStep = Math.max(0, now - Date.parse(step.started_at));
      overdue = inStep > usual.end - usual.start + OVERDUE_GRACE_MS;
      done = Math.max(
        done,
        usual.start + Math.min(inStep, usual.end - usual.start),
      );
    }
  }
  return {
    done: Math.min(done, timing.total),
    elapsed: Math.max(0, now - Date.parse(job.started_at)),
    overdue,
    total: timing.total,
  };
}

const BAR_CELLS = 10;

/** A bar of filled cells for the share done, never full while the job runs. */
function progressBar(done: number, total: number) {
  const filled = Math.min(
    BAR_CELLS - 1,
    Math.floor((total > 0 ? done / total : 0) * BAR_CELLS),
  );
  return "▰".repeat(filled) + "▱".repeat(BAR_CELLS - filled);
}

/**
 * About how long the run has left by the usual timings, "running longer than
 * usual" while a step is well past its usual length, or undefined without them.
 */
function timeLeft(jobs: RunJob[], timings: RunTimings, now: number) {
  const overdue = jobs.some((job) => {
    const timing = timings[job.name];
    return (
      timing !== undefined &&
      job.status === "in_progress" &&
      jobProgress(job, timing, now).overdue
    );
  });
  if (overdue) {
    return "running longer than usual";
  }
  const left = (job: RunJob) => {
    const timing = timings[job.name];
    if (!timing) {
      return undefined;
    }
    if (job.status === "completed") {
      return 0;
    }
    const { done, total } = jobProgress(job, timing, now);
    return total - done;
  };
  const publish = jobs.find(({ name }) => name === PUBLISH_JOB);
  const publishLeft = publish ? left(publish) : timings[PUBLISH_JOB]?.total;
  const buildsLeft = jobs.filter(isBuild).map(left);
  if (publishLeft === undefined || buildsLeft.includes(undefined)) {
    return undefined;
  }
  const whole = Math.ceil(
    (Math.max(0, ...buildsLeft.map((ms) => ms ?? 0)) + publishLeft) / 60_000,
  );
  return whole <= 1 ? "about a minute left" : `about ${whole} min left`;
}

function minutes(job: RunJob) {
  if (!job.started_at || !job.completed_at) {
    return "";
  }
  const elapsed = Math.round(
    (Date.parse(job.completed_at) - Date.parse(job.started_at)) / 60_000,
  );
  return elapsed < 1 ? " in under a minute" : ` in ${elapsed} min`;
}

/**
 * One line per platform: what its build is doing and, with the last
 * release's timings, a bar and its minutes so far against the usual; or how
 * it ended.
 */
function buildLine(job: RunJob, timing: JobTiming | undefined, now: number) {
  const name = `*${PLATFORMS[job.name] ?? job.name}*`;
  if (job.status !== "completed") {
    if (job.status !== "in_progress") {
      return `:white_circle: ${name}  Waiting for a runner`;
    }
    const step = job.steps?.find(({ status }) => status === "in_progress");
    const doing = step ? stepName(step.name) : "Building";
    if (!timing) {
      return `:hourglass_flowing_sand: ${name}  ${doing}`;
    }
    const { done, elapsed, total } = jobProgress(job, timing, now);
    const sofar = Math.floor(elapsed / 60_000);
    const usual = Math.round(total / 60_000);
    const time =
      sofar > usual
        ? `${sofar} min, usually ${usual}`
        : `${sofar} of ~${usual} min`;
    return `:hourglass_flowing_sand: ${name}  \`${progressBar(done, total)}\`  ${doing} · ${time}`;
  }
  if (job.conclusion === "success") {
    return `:white_check_mark: ${name}  Built${minutes(job)}`;
  }
  if (job.conclusion === "failure") {
    const step = job.steps?.find(({ conclusion }) => conclusion === "failure");
    return `:x: ${name}  <${job.html_url}|Failed${step ? ` at ${stepName(step.name)}` : ""}>`;
  }
  return `:heavy_minus_sign: ${name}  ${job.conclusion === "cancelled" ? "Canceled" : "Didn't run"}`;
}

/** The card's headline and the line under it, for where the run has got to. */
function runStatus(jobs: RunJob[], tag: string) {
  const version = `Instrument ${versionName(tag)}`;
  const builds = jobs.filter(isBuild);
  const publish = jobs.find(({ name }) => name === PUBLISH_JOB);
  const newer = jobs.find(({ name }) => name === NEWER_JOB);
  const ended = (conclusion: string) =>
    jobs.some(
      (job) => !CARD_JOBS.has(job.name) && job.conclusion === conclusion,
    );
  if (builds.some(({ conclusion }) => conclusion === "failure")) {
    return {
      headline: `${version} failed to build`,
      line: "Nothing was published. Fix the build and push a new tag, or re-run the failed jobs.",
    };
  }
  if (ended("cancelled")) {
    return { headline: `${version} was canceled` };
  }
  if (publish?.conclusion === "failure" || newer?.conclusion === "failure") {
    return {
      headline: `${version} built but failed to publish`,
      line: "Re-running the failed jobs publishes it.",
    };
  }
  if (publish?.conclusion === "skipped" && newer?.conclusion === "success") {
    return {
      headline: `${version} was skipped`,
      line: "A newer version on the same channel was released first, so this one wasn't published. Re-running the workflow publishes it anyway.",
    };
  }
  if (
    builds.length > 0 &&
    builds.every(({ conclusion }) => conclusion === "success")
  ) {
    return { headline: `${version} is publishing`, running: true };
  }
  return { headline: `${version} is building`, running: true };
}

/**
 * The card for the run's jobs, as a `chat.postMessage` body minus the
 * channel. With `timings` from the last release, a running card says about
 * how long is left and gives each running job a bar.
 */
export function buildProgress({
  jobs,
  now = Date.now(),
  runUrl,
  tag,
  timings = {},
}: {
  jobs: RunJob[];
  now?: number;
  runUrl: string;
  tag: string;
  timings?: RunTimings;
}) {
  const { headline, line, running } = runStatus(jobs, tag);
  const left = running ? timeLeft(jobs, timings, now) : undefined;
  const publish = jobs.find(({ name }) => name === PUBLISH_JOB);
  const builds = [
    ...jobs.filter(isBuild).sort((a, b) => platformOrder(a) - platformOrder(b)),
    ...(running && publish?.status === "in_progress" ? [publish] : []),
  ];
  return {
    blocks: [
      {
        text: {
          text: `*${headline}*${left === undefined ? "" : ` · ${left}`}`,
          type: "mrkdwn",
        },
        type: "section",
      },
      ...(line
        ? [{ elements: [{ text: line, type: "mrkdwn" }], type: "context" }]
        : []),
      ...(builds.length > 0
        ? [
            {
              text: {
                text: builds
                  .map((job) => buildLine(job, timings[job.name], now))
                  .join("\n"),
                type: "mrkdwn",
              },
              type: "section",
            },
          ]
        : []),
      {
        elements: [
          {
            action_id: "view_run",
            text: { text: "View the run", type: "plain_text" },
            type: "button",
            url: runUrl,
          },
        ],
        type: "actions",
      },
    ],
    text: headline,
    unfurl_links: false,
    unfurl_media: false,
  };
}

/** Whether the publish job has started posting the release card over this one. */
export function releaseCardStarted(jobs: RunJob[]) {
  const step = jobs
    .find(({ name }) => name === PUBLISH_JOB)
    ?.steps?.find(({ name }) => name === PUBLISH_SLACK_STEP);
  return (
    step !== undefined && step.status !== "queued" && step.status !== "pending"
  );
}

/** Whether every job but the card's own has finished, so the card is final. */
export function runFinished(jobs: RunJob[]) {
  return jobs
    .filter(({ name }) => !CARD_JOBS.has(name))
    .every(({ status }) => status === "completed");
}

/**
 * Whether a job but the card's own failed or was canceled, so the run ended
 * without publishing and a re-run of its failed jobs may still publish it.
 */
export function runStopped(jobs: RunJob[]) {
  return jobs.some(
    ({ conclusion, name }) =>
      !CARD_JOBS.has(name) &&
      (conclusion === "failure" || conclusion === "cancelled"),
  );
}

function actionsRun(env: Record<string, string | undefined>) {
  const {
    GITHUB_API_URL,
    GITHUB_REPOSITORY,
    GITHUB_RUN_ID,
    GITHUB_SERVER_URL,
  } = env;
  if (!GITHUB_REPOSITORY || !GITHUB_RUN_ID) {
    throw new Error("Set GITHUB_REPOSITORY and GITHUB_RUN_ID");
  }
  const repoApi = `${GITHUB_API_URL ?? "https://api.github.com"}/repos/${GITHUB_REPOSITORY}`;
  return {
    jobsUrl: `${repoApi}/actions/runs/${GITHUB_RUN_ID}/jobs?filter=latest&per_page=100`,
    repoApi,
    runId: Number(GITHUB_RUN_ID),
    runUrl: `${GITHUB_SERVER_URL ?? "https://github.com"}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`,
  };
}

async function githubGet(
  url: string,
  token: string | undefined,
): Promise<unknown> {
  const response = await fetch(url, {
    headers: {
      Accept: "application/vnd.github+json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!response.ok) {
    throw new Error(`${url} answered ${response.status}`);
  }
  return response.json();
}

async function fetchJobs(url: string, token: string | undefined) {
  // `as`: GitHub's REST answer, of which the card reads these fields.
  const body = (await githubGet(url, token)) as { jobs: RunJob[] };
  return body.jobs;
}

/**
 * The timings of the last release before this run that went through, read
 * once per run. Without one the card shows steps alone.
 */
async function usualTimings(
  { repoApi, runId }: { repoApi: string; runId: number },
  token: string | undefined,
) {
  try {
    // `as`: GitHub's REST answers, of which these fields are read.
    const run = (await githubGet(
      `${repoApi}/actions/runs/${runId}`,
      token,
    )) as {
      workflow_id: number;
    };
    const { workflow_runs } = (await githubGet(
      `${repoApi}/actions/workflows/${run.workflow_id}/runs?event=push&status=success&per_page=10`,
      token,
    )) as { workflow_runs: { id: number }[] };
    const last = workflow_runs.find(({ id }) => id !== runId);
    if (!last) {
      return {};
    }
    return runTimings(
      await fetchJobs(
        `${repoApi}/actions/runs/${last.id}/jobs?filter=latest&per_page=100`,
        token,
      ),
    );
  } catch (error) {
    console.log(
      `::warning::Couldn't read the last release's timings: ${String(error)}`,
    );
    return {};
  }
}

/** Posts the card for the run as it is now and returns where it is. */
async function announce(tag: string, env: Record<string, string | undefined>) {
  const token = env.SLACK_BOT_TOKEN;
  const channel = env.SLACK_RELEASE_CHANNEL;
  if (!token || !channel) {
    throw new Error("Set SLACK_BOT_TOKEN and SLACK_RELEASE_CHANNEL");
  }
  const run = actionsRun(env);
  const jobs = await fetchJobs(run.jobsUrl, env.GH_TOKEN);
  const timings = await usualTimings(run, env.GH_TOKEN);
  const posted = await slackApi(token, "chat.postMessage", {
    ...buildProgress({ jobs, runUrl: run.runUrl, tag, timings }),
    channel,
  });
  if (!posted.ts) {
    throw new Error("chat.postMessage answered without a ts");
  }
  return { channel: posted.channel ?? channel, ts: posted.ts };
}

const POLL_MS = 20_000;
/** Longer than any release has run, so a stuck run can't keep this job alive. */
const WATCH_LIMIT_MS = 4 * 60 * 60_000;
/** Failed reads in a row after which the card is left as it is. */
const READ_FAILURES = 10;

/** Redraws the card whenever the run's jobs change, until the run is done with it. */
async function watch(
  {
    channel,
    settle,
    tag,
    ts,
  }: { channel: string; settle: boolean; tag: string; ts: string },
  env: Record<string, string | undefined>,
) {
  const token = env.SLACK_BOT_TOKEN;
  if (!token) {
    throw new Error("Set SLACK_BOT_TOKEN");
  }
  const run = actionsRun(env);
  const { jobsUrl, runUrl } = run;
  const timings = settle ? {} : await usualTimings(run, env.GH_TOKEN);
  const deadline = Date.now() + (settle ? 60_000 : WATCH_LIMIT_MS);
  let drawn = "";
  let failures = 0;
  while (Date.now() < deadline) {
    try {
      const jobs = await fetchJobs(jobsUrl, env.GH_TOKEN);
      failures = 0;
      if (releaseCardStarted(jobs)) {
        return;
      }
      const card = buildProgress({ jobs, runUrl, tag, timings });
      const json = JSON.stringify(card.blocks);
      if (json !== drawn) {
        await slackApi(token, "chat.update", {
          blocks: card.blocks,
          channel,
          text: card.text,
          ts,
        });
        drawn = json;
      }
      if (runFinished(jobs)) {
        return { stopped: runStopped(jobs) };
      }
    } catch (error) {
      failures += 1;
      console.log(
        `::warning::Couldn't redraw the release card: ${String(error)}`,
      );
      if (failures >= READ_FAILURES) {
        return;
      }
    }
    await sleep(settle ? POLL_MS / 2 : POLL_MS);
  }
  return undefined;
}

function readFlag(args: string[], flag: string) {
  const index = args.indexOf(flag);
  return index === -1 ? "" : (args[index + 1] ?? "");
}

// Run as a script, not imported by its tests.
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const args = process.argv.slice(2);
  const command = args[0];
  const tag = readFlag(args, "--tag");
  const env: Record<string, string | undefined> = process.env;
  try {
    if (command === "announce") {
      const { channel, ts } = await announce(tag, env);
      const output = readFlag(args, "--output");
      if (output) {
        appendFileSync(output, `channel=${channel}\nts=${ts}\n`);
      }
    } else if (command === "watch") {
      const ended = await watch(
        {
          channel: readFlag(args, "--channel"),
          settle: args.includes("--settle"),
          tag,
          ts: readFlag(args, "--ts"),
        },
        env,
      );
      if (ended?.stopped) {
        // Failing this job is what puts it among the jobs "Re-run failed
        // jobs" runs again, so the card follows the retry. The job continues
        // on error, so the run's result is the builds' alone.
        console.log(
          "::notice::The run stopped; failing so a re-run redraws the card.",
        );
        process.exitCode = 1;
      }
    } else if (command === "preview") {
      const run = actionsRun({
        ...env,
        GITHUB_RUN_ID: readFlag(args, "--run"),
      });
      const jobs = await fetchJobs(run.jobsUrl, env.GH_TOKEN);
      const timings = await usualTimings(run, env.GH_TOKEN);
      console.log(
        JSON.stringify(
          buildProgress({ jobs, runUrl: run.runUrl, tag, timings }),
          null,
          2,
        ),
      );
    } else {
      console.error(
        "usage: release-progress.ts announce --tag <tag> [--output <file>]\n       release-progress.ts watch --tag <tag> --channel <id> --ts <ts> [--settle]\n       release-progress.ts preview --tag <tag> --run <id>",
      );
      process.exit(1);
    }
  } catch (error) {
    // The card is a courtesy: a release goes out whether or not it drew.
    console.log(`::warning::The release card failed: ${String(error)}`);
  }
}
