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
 * `announce` posts the card and appends its `channel` and `ts` to `--output`
 * (a job's `$GITHUB_OUTPUT`). `watch` reads the run's jobs every 20 seconds
 * and redraws the card when they change, and returns once every other job is
 * done or the publish job starts posting the release card. `--settle` waits
 * at most a minute for the jobs to finish, for the step that runs when the
 * run is canceled while its jobs wind down. Both read the run from the
 * Actions environment (GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID,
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
  steps?: { conclusion: string | null; name: string; status: string }[];
};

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

function minutes(job: RunJob) {
  if (!job.started_at || !job.completed_at) {
    return "";
  }
  const elapsed = Math.round(
    (Date.parse(job.completed_at) - Date.parse(job.started_at)) / 60_000,
  );
  return elapsed < 1 ? " in under a minute" : ` in ${elapsed} min`;
}

/** One line per platform: what its build is doing, or how it ended. */
function buildLine(job: RunJob) {
  const name = `*${PLATFORMS[job.name] ?? job.name}*`;
  if (job.status !== "completed") {
    const step = job.steps?.find(({ status }) => status === "in_progress");
    return job.status === "in_progress"
      ? `:hourglass_flowing_sand: ${name}  ${step ? stepName(step.name) : "Building"}`
      : `:white_circle: ${name}  Waiting for a runner`;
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
  if (ended("cancelled")) {
    return { headline: `${version} was canceled` };
  }
  if (builds.some(({ conclusion }) => conclusion === "failure")) {
    return {
      headline: `${version} failed to build`,
      line: "Nothing was published. Fix the build and push a new tag, or re-run the failed jobs.",
    };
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
    return { headline: `${version} is publishing` };
  }
  return { headline: `${version} is building` };
}

/** The card for the run's jobs, as a `chat.postMessage` body minus the channel. */
export function buildProgress({
  jobs,
  runUrl,
  tag,
}: {
  jobs: RunJob[];
  runUrl: string;
  tag: string;
}) {
  const { headline, line } = runStatus(jobs, tag);
  const builds = jobs
    .filter(isBuild)
    .sort((a, b) => platformOrder(a) - platformOrder(b));
  return {
    blocks: [
      { text: { text: `*${headline}*`, type: "mrkdwn" }, type: "section" },
      ...(line
        ? [{ elements: [{ text: line, type: "mrkdwn" }], type: "context" }]
        : []),
      ...(builds.length > 0
        ? [
            {
              text: { text: builds.map(buildLine).join("\n"), type: "mrkdwn" },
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
  return {
    jobsUrl: `${GITHUB_API_URL ?? "https://api.github.com"}/repos/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}/jobs?filter=latest&per_page=100`,
    runUrl: `${GITHUB_SERVER_URL ?? "https://github.com"}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`,
  };
}

async function fetchJobs(url: string, token: string | undefined) {
  const response = await fetch(url, {
    headers: {
      Accept: "application/vnd.github+json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!response.ok) {
    throw new Error(`Listing the run's jobs answered ${response.status}`);
  }
  // `as`: GitHub's REST answer, of which the card reads these fields.
  const body = (await response.json()) as { jobs: RunJob[] };
  return body.jobs;
}

/** Posts the card for the run as it is now and returns where it is. */
async function announce(tag: string, env: Record<string, string | undefined>) {
  const token = env.SLACK_BOT_TOKEN;
  const channel = env.SLACK_RELEASE_CHANNEL;
  if (!token || !channel) {
    throw new Error("Set SLACK_BOT_TOKEN and SLACK_RELEASE_CHANNEL");
  }
  const { jobsUrl, runUrl } = actionsRun(env);
  const jobs = await fetchJobs(jobsUrl, env.GH_TOKEN);
  const posted = await slackApi(token, "chat.postMessage", {
    ...buildProgress({ jobs, runUrl, tag }),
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
  const { jobsUrl, runUrl } = actionsRun(env);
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
      const card = buildProgress({ jobs, runUrl, tag });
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
        return;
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
      await watch(
        {
          channel: readFlag(args, "--channel"),
          settle: args.includes("--settle"),
          tag,
          ts: readFlag(args, "--ts"),
        },
        env,
      );
    } else if (command === "preview") {
      const { jobsUrl, runUrl } = actionsRun({
        ...env,
        GITHUB_RUN_ID: readFlag(args, "--run"),
      });
      const jobs = await fetchJobs(jobsUrl, env.GH_TOKEN);
      console.log(
        JSON.stringify(buildProgress({ jobs, runUrl, tag }), null, 2),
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
