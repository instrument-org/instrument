// Says what a CI run on main changed against the run before it, or against its
// own last attempt when it was run again, job by job:
// the tests that fail now and did not then, with the commits between the two
// runs, and the jobs green again. A run failing exactly as the one before it
// says nothing, so a red main reads as one report at the commit range that
// broke it rather than one per push. Writes the job summary.
//
// When SLACK_CHANNEL and SLACK_BOT_TOKEN are both set, main failing for an
// hour is one Slack card. The run that breaks main schedules the card with
// Slack for an hour later, each run that still fails schedules it again with
// how many pushes haven't fixed it, and one that passes cancels it, so a break
// fixed within the hour is never posted. A card due between 9 PM and 8 AM in
// Chicago waits for 8 AM. Once posted it is edited in place, each change to
// what fails is a reply in its thread, and it shrinks to one green line when
// every job passes.
//
// How long main has failed is read from its runs, never kept. A card still
// open is found in the channel's history by its first block's id
// (`tests_failing`), which the reports worker in the internal repository also
// reads, so the bot needs `channels:history` as well as `chat:write`. It isn't
// marked with message metadata because Slack never posts a scheduled message
// that has any. The card mentions whoever pushed the breaking commits, so it
// reaches them in a muted channel; edits and thread replies mention no one.
// Authors are matched by GitHub login (`slackIdsByLogin`), else by commit email
// with `users:read.email`.
//
//   node scripts/ci-report.ts    in a job that runs after the others in its run
import { appendFileSync } from "node:fs";

type Run = {
  conclusion: null | string;
  created_at: string;
  head_sha: string;
  html_url: string;
  id: number;
  run_attempt: number;
  /** When this attempt started: `created_at`, unless the run was run again. */
  run_started_at: string;
};
type Commit = {
  author: null | { login: string };
  commit: { author: { email: string; name: string }; message: string };
  html_url: string;
  sha: string;
};
type Job = {
  conclusion: null | string;
  html_url: string;
  id: number;
  name: string;
  steps?: { conclusion: null | string; name: string }[];
};

const env = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};
const repo = env("GITHUB_REPOSITORY");
const runId = Number(env("GITHUB_RUN_ID"));
const token = env("GITHUB_TOKEN");
const reportJob = process.env.GITHUB_JOB;

async function api(pathname: string): Promise<Response> {
  const response = await fetch(
    `https://api.github.com/repos/${repo}${pathname}`,
    {
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
      },
    },
  );
  if (!response.ok) throw new Error(`${pathname}: ${response.status}`);
  return response;
}
// `as`: GitHub's REST answers are untyped JSON; the types name the fields read.
const json = async <T>(pathname: string) =>
  (await (await api(pathname)).json()) as T;

const jobsOf = async ({ id, run_attempt }: Run) =>
  (
    await json<{ jobs: Job[] }>(
      `/actions/runs/${id}/attempts/${run_attempt}/jobs?per_page=100`,
    )
  ).jobs.filter((job) => job.name !== reportJob && job.name !== "Report");

/** What a failed job failed on: vitest's FAIL lines, else the steps that failed. */
async function failuresOf(job: Job): Promise<Set<string>> {
  if (job.conclusion !== "failure") return new Set();
  const log = await (await api(`/actions/jobs/${job.id}/logs`)).text();
  const failed = new Set<string>();
  for (const line of log.split("\n")) {
    const plain = line
      // oxlint-disable-next-line no-control-regex -- the ANSI colors vitest prints
      .replaceAll(/\u001B\[[0-9;]*m/g, "")
      .replace(/^\S+Z /, "");
    const [, file, test] =
      /^\s*FAIL\s+(?:(?:browser \(\w+\)|node|jsdom)\s+)?(\S+\.[cm]?[jt]sx?)(?: > (.+?))?\s*$/.exec(
        plain,
      ) ?? [];
    if (file) failed.add(test ? `${file} > ${test}` : file);
  }
  if (failed.size === 0) {
    for (const step of job.steps ?? []) {
      if (step.conclusion === "failure") failed.add(`step: ${step.name}`);
    }
  }
  return failed;
}

const current = await json<Run>(`/actions/runs/${runId}`);
const workflow = await json<{ workflow_runs: Run[] }>(
  `/actions/workflows/ci.yml/runs?branch=main&event=push&status=completed&per_page=100&created=<${current.created_at}`,
);
/** The finished runs before this one, newest first. */
const earlier = workflow.workflow_runs.filter(
  (run) =>
    run.id !== runId &&
    run.created_at < current.created_at &&
    run.conclusion !== "cancelled",
);
/** What this run is compared with: its last attempt when it was run again, else the run before it. */
const previous =
  current.run_attempt > 1
    ? await json<Run>(
        `/actions/runs/${runId}/attempts/${current.run_attempt - 1}`,
      )
    : earlier[0];
if (!previous) {
  console.log("No earlier finished run on main to compare with.");
  process.exit(0);
}
// The run compared with, for the Slack card's functions below.
const lastRun: Run = previous;

const before = new Map((await jobsOf(previous)).map((job) => [job.name, job]));
const lines: string[] = [];
/** Every job failing in this run, with everything it fails on. */
const failing: { failures: string[]; job: Job }[] = [];
/** What changed per job, for the card's thread. */
const changes: {
  added: string[];
  fixed: string[];
  job: Job;
  kind: "green" | "new" | "red";
}[] = [];
for (const job of await jobsOf(current)) {
  const now = await failuresOf(job);
  if (job.conclusion === "failure") failing.push({ failures: [...now], job });
  const was = before.get(job.name);
  if (!was || was.conclusion === "cancelled" || job.conclusion === "cancelled")
    continue;
  const then = await failuresOf(was);
  const added = [...now].filter((name) => !then.has(name));
  if (job.conclusion === "failure" && added.length > 0) {
    // A few failures by name; more than that by file, with how many in each.
    const byFile = new Map<string, number>();
    for (const name of added) {
      const [file = name] = name.split(" > ");
      byFile.set(file, (byFile.get(file) ?? 0) + 1);
    }
    const entries =
      added.length <= 5
        ? added
        : [...byFile].map(([file, count]) =>
            count === 1 ? file : `${file} (${count})`,
          );
    const shown = entries.slice(0, 15).map((entry) => `    • ${entry}`);
    if (entries.length > shown.length)
      shown.push(`    • and ${entries.length - shown.length} more`);
    const verb =
      was.conclusion === "success"
        ? "turned red"
        : `has ${added.length} new failure${added.length === 1 ? "" : "s"}`;
    lines.push(`• <${job.html_url}|${job.name}> ${verb}:`, ...shown);
    changes.push({
      added,
      fixed: [],
      job,
      kind: was.conclusion === "success" ? "red" : "new",
    });
  } else if (job.conclusion === "success" && was.conclusion === "failure") {
    lines.push(`• <${job.html_url}|${job.name}> is green again`);
    changes.push({ added: [], fixed: [...then], job, kind: "green" });
  }
}

if (lines.length === 0) {
  console.log(`Nothing changed against ${previous.html_url}.`);
} else {
  const range = `${previous.head_sha.slice(0, 9)}...${current.head_sha.slice(0, 9)}`;
  const text = [
    `*<${current.html_url}|CI on main>* changed since <https://github.com/${repo}/compare/${range}|${range}>`,
    ...lines,
  ].join("\n");
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
}

type Rich =
  | { style?: { bold: true }; text: string; type: "text" }
  | { color: "green" | "red"; text: string; type: "tag" }
  | { text: string; type: "link"; url: string }
  | { style?: { bold: true }; type: "user"; user_id: string };
type Message = { blocks?: { block_id?: string }[]; ts: string };

async function slack(bot: string, method: string, body: object) {
  const answer = await fetch(`https://slack.com/api/${method}`, {
    body: JSON.stringify(body),
    headers: {
      authorization: `Bearer ${bot}`,
      "content-type": "application/json; charset=utf-8",
    },
    method: "POST",
  });
  // `as`: Slack's Web API answers untyped JSON; `ok` and `error` are all it promises.
  const parsed = (await answer.json()) as Record<string, unknown> & {
    error?: string;
    ok: boolean;
  };
  if (!parsed.ok)
    throw new Error(`Slack refused ${method}: ${parsed.error ?? "no reason"}`);
  return parsed;
}

/** The first block's id on a card for main still failing. */
const OPEN_BLOCK = "tests_failing";

/**
 * The card still open in the channel's last 30 days, by its `ts`. Paged newest
 * first from now: given `oldest` alone, conversations.history answers the page
 * just after `oldest`, the window's earliest messages, so a busy channel would
 * hide every recent card.
 */
async function openCard(bot: string, channel: string) {
  const oldest = Date.now() / 1000 - 30 * 86_400;
  let cursor = "";
  for (let page = 0; page < 20; page++) {
    const response = await fetch(
      `https://slack.com/api/conversations.history?${new URLSearchParams({
        channel,
        limit: "200",
        ...(cursor ? { cursor } : {}),
      })}`,
      { headers: { authorization: `Bearer ${bot}` } },
    );
    // `as`: Slack's Web API answers untyped JSON; these are the fields read.
    const answer = (await response.json()) as {
      error?: string;
      messages?: Message[];
      ok: boolean;
      response_metadata?: { next_cursor?: string };
    };
    if (!answer.ok)
      throw new Error(
        `Slack refused conversations.history: ${answer.error ?? "no reason"}`,
      );
    for (const message of answer.messages ?? []) {
      if (Number(message.ts) < oldest) return undefined;
      if (message.blocks?.some((block) => block.block_id === OPEN_BLOCK))
        return message.ts;
    }
    cursor = answer.response_metadata?.next_cursor ?? "";
    if (!cursor) return undefined;
  }
  return undefined;
}

/**
 * Cancels the card waiting to be posted, if there is one. Answers false when
 * Slack won't, which it says of one due within a minute.
 */
async function cancelScheduled(bot: string, channel: string) {
  const answer = await slack(bot, "chat.scheduledMessages.list", { channel });
  // `as`: Slack's untyped JSON; these are the fields read.
  const waiting = (answer.scheduled_messages ?? []) as {
    id: string;
    text?: string;
  }[];
  for (const { id, text } of waiting) {
    if (!text?.includes(FAILED_ON_MAIN)) continue;
    try {
      await slack(bot, "chat.deleteScheduledMessage", {
        channel,
        scheduled_message_id: id,
      });
    } catch (error) {
      console.log(String(error));
      return false;
    }
  }
  return true;
}

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;
const listed = (items: string[]) =>
  items.length <= 2
    ? items.join(" and ")
    : `${items.slice(0, -1).join(", ")}, and ${items.at(-1) ?? ""}`;
/** "Tests (Linux 2/4)" and its shards are all "Tests". */
const family = (name: string) => name.replace(/\s*\(.*\)$/, "");
const line = (...elements: Rich[]) => ({
  elements: [{ elements, type: "rich_text_section" }],
  type: "rich_text",
});
const bullets = (items: string[], indent = 0) => ({
  elements: items.map((item) => ({
    elements: [{ text: item, type: "text" }],
    type: "rich_text_section",
  })),
  indent,
  style: "bullet",
  type: "rich_text_list",
});
const capped = (items: string[], max: number) =>
  items.length > max
    ? [...items.slice(0, max), `and ${items.length - max} more`]
    : items;

/** The commits between two shas, oldest first. */
async function commitsBetween(base: string, head: string) {
  return (await json<{ commits: Commit[] }>(`/compare/${base}...${head}`))
    .commits;
}
const authorsOf = (commits: Commit[]) => [
  ...new Set(
    commits.map(
      (commit) =>
        commit.commit.author.name.split(" ")[0] ?? commit.author?.login ?? "",
    ),
  ),
];
/** "Jeremy's push", "pushes by Jeremy and Neil". */
function pushedBy(authors: string[]) {
  const [only] = authors;
  if (!only) return "the last run";
  return authors.length === 1
    ? `${only}'s push`
    : `pushes by ${listed(authors.length > 3 ? [...authors.slice(0, 3), "others"] : authors)}`;
}

/**
 * Slack ids by GitHub login, for authors whose commit email Slack can't match
 * (a GitHub noreply address).
 */
const slackIdsByLogin: Record<string, string> = {
  mutewinter: "U07QNRMCGQM",
  neilrenicker: "U0B2BT8MT42",
};
/** Each author's Slack id, by the first name `authorsOf` gives them, for those found. */
async function slackIdsOf(bot: string, commits: Commit[]) {
  const ids = new Map<string, string>();
  for (const commit of commits) {
    const [name] = authorsOf([commit]);
    if (!name || ids.has(name)) continue;
    const known = slackIdsByLogin[commit.author?.login ?? ""];
    if (known) {
      ids.set(name, known);
      continue;
    }
    const { email } = commit.commit.author;
    if (email.endsWith("@users.noreply.github.com")) continue;
    // users.lookupByEmail needs `users:read.email`; without it, or for someone
    // not in the workspace, the author is named without a mention.
    const response = await fetch(
      `https://slack.com/api/users.lookupByEmail?${new URLSearchParams({ email })}`,
      { headers: { authorization: `Bearer ${bot}` } },
    );
    // `as`: Slack's Web API answers untyped JSON; these are the fields read.
    const answer = (await response.json()) as {
      error?: string;
      ok: boolean;
      user?: { id: string };
    };
    if (answer.ok && answer.user) ids.set(name, answer.user.id);
    else console.log(`No Slack user for ${name}: ${answer.error ?? "no id"}`);
  }
  return ids;
}
const subjectOf = (commit: Commit) =>
  commit.commit.message.split("\n")[0] ?? "";

/** Main's current or just ended run of failures, from its CI runs. */
type Breakage = {
  /** GitHub's page of those commits. */
  compare: string;
  /** The commits between the last passing run and the first failing one. */
  commits: Commit[];
  /** How many runs after the first have failed too. */
  retries: number;
  /** When the run that turned main red started. */
  since: number;
};

/** Whether a run newer than this one has finished. */
async function newerFinished() {
  const { workflow_runs } = await json<{ workflow_runs: Run[] }>(
    `/actions/workflows/ci.yml/runs?branch=main&event=push&status=completed&per_page=20&created=>${current.created_at}`,
  );
  return workflow_runs.some(
    (run) => run.id !== runId && run.conclusion !== "cancelled",
  );
}

async function breakageBefore(): Promise<Breakage> {
  const green = earlier.findIndex((run) => run.conclusion === "success");
  const red = green === -1 ? earlier : earlier.slice(0, green);
  const first = red.at(-1) ?? current;
  const base = earlier[green];
  return {
    commits: base ? await commitsBetween(base.head_sha, first.head_sha) : [],
    compare: base
      ? `https://github.com/${repo}/compare/${base.head_sha.slice(0, 9)}...${first.head_sha.slice(0, 9)}`
      : first.html_url,
    // This run is one more, unless it is the first.
    retries: red.length,
    since: Date.parse(first.created_at),
  };
}

const FAILED_ON_MAIN = " failed on main for ";
const HOUR = 3_600_000;

/** How long main failed: "an hour", "16 hours", "2 days". */
function lasted(ms: number) {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 55) return plural(minutes, "minute", "minutes");
  if (minutes < 90) return "an hour";
  return minutes < 48 * 60
    ? plural(Math.round(minutes / 60), "hour", "hours")
    : plural(Math.round(minutes / 1440), "day", "days");
}

const chicago = (at: number, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", {
    ...options,
    timeZone: "America/Chicago",
  }).format(at);

/** `at`, or 8 AM in Chicago when it falls between 9 PM and then. */
function inTheDay(at: number) {
  const minute = 60_000;
  const hourOf = (time: number) =>
    Number(chicago(time, { hour: "numeric", hourCycle: "h23" }));
  if (hourOf(at) >= 8 && hourOf(at) < 21) return at;
  let morning = Math.ceil(at / (15 * minute)) * 15 * minute;
  while (hourOf(morning) !== 8) morning += 15 * minute;
  return morning;
}

/** "Tests" when any failing job runs them, else "Checks". */
const subjectOfJobs = (jobs: Job[]) =>
  jobs.some((job) => /tests/i.test(job.name)) ? "Tests" : "Checks";

const small = (count: number) =>
  [
    "No",
    "One",
    "Two",
    "Three",
    "Four",
    "Five",
    "Six",
    "Seven",
    "Eight",
    "Nine",
  ][count] ?? String(count);

/** What fails, as mrkdwn: the test files, or the job where none is named, each with the systems it fails on. */
function failingFiles() {
  const systems = new Map<string, Set<string>>();
  for (const { failures, job } of failing) {
    const system = /\((\w+)/.exec(job.name)?.[1];
    for (const name of failures) {
      const file = name.startsWith("step: ")
        ? family(job.name)
        : `\`${(name.split(" > ")[0] ?? name).split("/").at(-1) ?? name}\``;
      const on = systems.get(file) ?? new Set();
      if (system && /[a-z]/i.test(system)) on.add(system);
      systems.set(file, on);
    }
  }
  const named = [...systems].map(([file, on]) =>
    on.size > 0 ? `${file} on ${listed([...on])}` : file,
  );
  return named.length > 3
    ? [...named.slice(0, 2), `${named.length - 2} more`]
    : named;
}

/** What the "Fix it in Instrument" button types into a new chat. */
function fixWords(breakage: Breakage) {
  return `${subjectOfJobs(failing.map(({ job }) => job))} are failing on main in the ${repo} repo. The failing run is ${current.html_url}, and it started with ${breakage.compare}. Find the repo on this computer, update it to the latest main if it has no local changes, check that main still fails, then find the cause and fix it.`;
}
const newChatUrl = (words: string) =>
  `https://instrument.work/open#new?text=${encodeURIComponent(words).replace(
    /[()'!*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  )}`;

/**
 * The card for main while it fails, as it reads at `at`. Authors in `ids` are
 * mentioned, which only the first post passes, so an edit notifies no one.
 */
function breakageCard(
  breakage: Breakage,
  at: number,
  ids = new Map<string, string>(),
) {
  const sentence = `${subjectOfJobs(failing.map(({ job }) => job))} have${FAILED_ON_MAIN}${lasted(at - breakage.since)}.`;
  const { retries } = breakage;
  const since =
    retries > 0
      ? ` ${small(retries)} ${retries === 1 ? "push since then hasn’t" : "pushes since then haven’t"} fixed it.`
      : "";
  const mentions = [...new Set(ids.values())];
  const day: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" };
  const time: Intl.DateTimeFormatOptions = {
    hour: "numeric",
    minute: "2-digit",
  };
  const sameDay = chicago(at, day) === chicago(breakage.since, day);
  const fallback = chicago(
    breakage.since,
    sameDay ? time : { ...day, ...time },
  );
  const started = `<!date^${Math.floor(breakage.since / 1000)}^since ${sameDay ? "{time}" : "{date_short_pretty} at {time}"}|since ${fallback}>`;
  return {
    blocks: [
      {
        ...line(
          ...mentions.flatMap((user_id): Rich[] => [
            { type: "user", user_id },
            { text: " ", type: "text" },
          ]),
          { style: { bold: true }, text: sentence, type: "text" },
          ...(since ? [{ text: since, type: "text" } satisfies Rich] : []),
        ),
        block_id: OPEN_BLOCK,
      },
      {
        elements: [
          { text: [...failingFiles(), started].join(" · "), type: "mrkdwn" },
        ],
        type: "context",
      },
      {
        elements: [
          {
            style: "primary",
            text: { text: "Fix it in Instrument", type: "plain_text" },
            type: "button",
            url: newChatUrl(fixWords(breakage)),
          },
          {
            text: { text: "Open the run", type: "plain_text" },
            type: "button",
            url: current.html_url,
          },
        ],
        type: "actions",
      },
    ],
    text: `${mentions.map((id) => `<@${id}> `).join("")}${sentence}${since}`,
  };
}

/** The card once every job passes again: one green line. */
function fixedLine(breakage: Breakage) {
  const jobs = [...before.values()].filter(
    (job) => job.conclusion === "failure",
  );
  const sentence = `${subjectOfJobs(jobs)}${FAILED_ON_MAIN}${lasted(Date.parse(current.run_started_at) - breakage.since)}.`;
  return {
    blocks: [
      line(
        { color: "green", text: "Fixed", type: "tag" },
        { text: ` ${sentence}`, type: "text" },
      ),
    ],
    text: `Fixed: ${sentence}`,
  };
}

/** The thread reply for one run's changes to an open card. */
function changeReply(commits: Commit[], fixedAll: boolean) {
  const elements: object[] = [];
  if (fixedAll) {
    const [only] = commits;
    elements.push({
      elements: [
        {
          text: `${pushedBy(authorsOf(commits)).replace(/^./, (c) => c.toUpperCase())} fixed it`,
          type: "text",
        },
        ...(commits.length === 1 && only
          ? [
              { text: ": ", type: "text" },
              { text: subjectOf(only), type: "link", url: only.html_url },
              { text: ".", type: "text" },
            ]
          : [{ text: ".", type: "text" }]),
      ],
      type: "rich_text_section",
    });
    if (commits.length > 1)
      elements.push(bullets(capped(commits.map(subjectOf), 10)));
  }
  for (const change of changes) {
    if (fixedAll && change.kind === "green") continue;
    elements.push({
      elements: [
        {
          text:
            change.kind === "green"
              ? `${change.job.name} is green again.`
              : change.kind === "red"
                ? `${change.job.name} turned red.`
                : `${change.job.name} has ${plural(change.added.length, "new failure", "new failures")}.`,
          type: "text",
        },
      ],
      type: "rich_text_section",
    });
    if (change.added.length > 0)
      elements.push(
        bullets(
          capped(
            change.added.map((name) => name.replaceAll(" > ", " › ")),
            15,
          ),
        ),
      );
  }
  const fixed = changes.flatMap((change) => change.fixed);
  const blocks: object[] = [{ elements, type: "rich_text" }];
  if (fixedAll && fixed.length > 0)
    blocks.push({
      child_blocks: [
        {
          elements: [
            bullets(
              capped(
                fixed.map((name) =>
                  name.replace(/^step: /, "Step: ").replaceAll(" > ", " › "),
                ),
                40,
              ),
            ),
          ],
          type: "rich_text",
        },
      ],
      default_collapsed: true,
      is_collapsible: true,
      title: { text: "What was failing", type: "plain_text" },
      type: "container",
    });
  return {
    blocks,
    text: fixedAll ? "Main is green again" : "What changed on main",
  };
}

async function reportToSlack(bot: string, channel: string) {
  const failingNow = failing.length > 0;
  if (!failingNow && lastRun.conclusion === "success") return;
  // Once a newer run has finished, this one no longer says how main is.
  if (await newerFinished()) return;
  const breakage = await breakageBefore();
  const canceled = await cancelScheduled(bot, channel);
  // One Slack would not cancel is about to be posted, and is edited then.
  if (!canceled) await new Promise((resolve) => setTimeout(resolve, 90_000));
  const open = await openCard(bot, channel);
  if (!open) {
    if (!failingNow) return;
    // Slack takes no time in the past, and won't cancel within a minute.
    const at = inTheDay(
      Math.max(breakage.since + HOUR, Date.now() + 2 * 60_000),
    );
    const card = breakageCard(
      breakage,
      at,
      await slackIdsOf(bot, breakage.commits),
    );
    await slack(bot, "chat.scheduleMessage", {
      ...card,
      channel,
      post_at: Math.floor(at / 1000),
      unfurl_links: false,
      unfurl_media: false,
    });
    console.log(`Scheduled for ${new Date(at).toISOString()}: ${card.text}`);
    return;
  }
  await slack(bot, "chat.update", {
    ...(failingNow ? breakageCard(breakage, Date.now()) : fixedLine(breakage)),
    channel,
    ts: open,
  });
  if (changes.length === 0) return;
  await slack(bot, "chat.postMessage", {
    ...changeReply(
      failingNow
        ? []
        : await commitsBetween(lastRun.head_sha, current.head_sha),
      !failingNow,
    ),
    channel,
    thread_ts: open,
    unfurl_links: false,
    unfurl_media: false,
  });
}

const slackToken = process.env.SLACK_BOT_TOKEN;
const slackChannel = process.env.SLACK_CHANNEL;
if (slackToken && slackChannel) await reportToSlack(slackToken, slackChannel);
