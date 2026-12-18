import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  addedFailures,
  candidateFailures,
  ciState,
  sharedReads,
} from "./ci-state.ts";

const TIP = "tip0000000";

type State = Parameters<typeof ciState>[0];
/** A run by what its jobs say went wrong: one entry per annotation. */
type FakeRun = {
  /** The branch it ran on, when a test reads more than one; unset, every branch's. */
  branch?: string;
  conclusion?: null | string;
  event?: string;
  jobs?: Record<string, { message?: string; path: string; title?: string }[]>;
  sha: string;
  status?: string;
};

const windows = {
  "Tests (Windows 3/4)": [
    { message: "Process completed with exit code 1.", path: ".github" },
    {
      path: "packages/workspace/src/test/setup.ts",
      title: "src/lib/script.test.ts > a script > stops",
    },
    {
      message:
        "command (D:\\a\\packages\\workspace) pnpm.CMD run test:ci --shard=3/4 exited (1)",
      path: ".github",
    },
  ],
};

/** GitHub's answers, in the shapes `gh api` gives them, for runs newest first. */
function github(runs: FakeRun[]) {
  return (pathname: string): Promise<unknown> => {
    const answer = (value: unknown) => Promise.resolve(value);
    if (pathname.startsWith("actions/workflows/ci.yml/runs?")) {
      const branch = new URLSearchParams(pathname.split("?")[1]).get("branch");
      return answer({
        workflow_runs: runs.flatMap((run, id) =>
          run.branch && run.branch !== branch
            ? []
            : [
                {
                  conclusion:
                    run.conclusion === undefined
                      ? run.jobs
                        ? "failure"
                        : "success"
                      : run.conclusion,
                  event: run.event ?? "push",
                  head_sha: run.sha,
                  html_url: `https://ci/${id}`,
                  id,
                  status: run.status ?? "completed",
                },
              ],
        ),
      });
    }
    const jobs = /^actions\/runs\/(\d+)\/jobs/.exec(pathname);
    if (jobs) {
      const id = Number(jobs[1]);
      return answer({
        jobs: Object.keys(runs[id]?.jobs ?? {}).map((name, index) => ({
          conclusion: "failure",
          id: id * 100 + index,
          name,
          steps: [
            { conclusion: "success", name: "Set up job" },
            { conclusion: "failure", name: "Install Chromium" },
          ],
        })),
      });
    }
    const notes = /^check-runs\/(\d+)\/annotations/.exec(pathname);
    if (notes) {
      const id = Number(notes[1]);
      return answer(
        Object.values(runs[Math.floor(id / 100)]?.jobs ?? {})[id % 100]?.map(
          (each) => ({
            annotation_level: "failure",
            message: "",
            title: null,
            ...each,
          }),
        ),
      );
    }
    throw new Error(`no answer for ${pathname}`);
  };
}

const state = (runs: FakeRun[], given: Partial<State> = {}) =>
  ciState({
    behind: (sha) => (sha === TIP ? 0 : 3),
    branch: "topic",
    github: github(runs),
    tip: TIP,
    ...given,
  });

describe("ciState", () => {
  it("says a green branch is green", async () => {
    expect(await state([{ sha: TIP }])).toEqual([
      "CI is green on topic (tip000000, the newest push)",
    ]);
  });

  it("names what a red run failed on, past canceled runs", async () => {
    expect(
      await state([
        { conclusion: "cancelled", sha: "canceled00" },
        { jobs: windows, sha: "older00000" },
      ]),
    ).toMatchInlineSnapshot(`
      [
        "the newest push (tip000000) has no CI run",
        "CI is red on topic (older0000, 3 commits back): https://ci/1",
        "  Tests (Windows): packages/workspace/src/lib/script.test.ts",
      ]
    `);
  });

  it("names a failed step when a job left no test or task", async () => {
    expect(await state([{ jobs: { "Browser Tests": [] }, sha: TIP }]))
      .toMatchInlineSnapshot(`
      [
        "CI is red on topic (tip000000, the newest push): https://ci/0",
        "  Browser Tests: Install Chromium",
      ]
    `);
  });

  it("says a run that failed without naming a job is red", async () => {
    expect(await state([{ conclusion: "startup_failure", sha: TIP }]))
      .toMatchInlineSnapshot(`
      [
        "CI is red on topic (tip000000, the newest push): https://ci/0",
        "  CI: the run itself",
      ]
    `);
  });

  it("says GitHub may have cut a step's errors short", async () => {
    const many = Array.from({ length: 10 }, (_, index) => ({
      path: `apps/studio/src/a${index.toString()}.test.ts`,
    }));
    const lines = await state([
      { jobs: { "Tests (Linux 1/4)": many }, sha: TIP },
    ]);
    expect(lines.at(-1)).toBe(
      "  Tests (Linux): GitHub lists 10 errors a step, so more may be failing there",
    );
  });

  it.each<[string, FakeRun[]]>([
    [
      "CI is still running on the newest push (tip000000)",
      [{ conclusion: null, sha: TIP, status: "in_progress" }],
    ],
    [
      "CI on the newest push (tip000000) was cancelled",
      [{ conclusion: "cancelled", sha: TIP }],
    ],
    ["the newest push (tip000000) has no CI run", []],
    // A pull request's run that skipped every job.
    [
      "the newest push (tip000000) has no CI run",
      [{ conclusion: "skipped", event: "pull_request", sha: TIP }],
    ],
  ])("opens with %s", async (first, newest) => {
    expect(await state([...newest, { sha: "older00000" }])).toEqual([
      first,
      "CI is green on topic (older0000, 3 commits back)",
    ]);
  });

  it("says since which run a failure is red, and the commits that changed its test", async () => {
    const lines = await state(
      [
        { jobs: windows, sha: TIP },
        { jobs: windows, sha: "broke00000" },
        { sha: "green00000" },
      ],
      {
        touched: (from, to, file) =>
          from === "green00000" &&
          to === "broke00000" &&
          file === "packages/workspace/src/lib/script.test.ts"
            ? ["broke0000 workspace: stop a script"]
            : [],
      },
    );
    expect(lines).toMatchInlineSnapshot(`
      [
        "CI is red on topic (tip000000, the newest push): https://ci/0",
        "  Tests (Windows): packages/workspace/src/lib/script.test.ts",
        "    red since broke0000, 2 runs, after broke0000 workspace: stop a script",
      ]
    `);
  });

  it("says a failure red in every run read is red at least that long", async () => {
    const lines = await state([
      { jobs: windows, sha: TIP },
      { jobs: windows, sha: "older00000" },
    ]);
    expect(lines.at(-1)).toBe("    red at least since older0000, 2 runs");
  });

  it("counts no pull request's run on main", async () => {
    const lines = await state(
      [{ event: "pull_request", jobs: windows, sha: TIP }],
      { branch: "main" },
    );
    expect(lines.at(-1)).toBe("no finished CI run on main");
  });
});

describe("addedFailures", () => {
  const docs = {
    Check: [{ message: "pnpm run check:docs exited (1)", path: ".github" }],
  };
  const added = (runs: FakeRun[]) =>
    addedFailures({ branch: "main", github: github(runs), sha: TIP });

  it("names only what none of the runs before had", async () => {
    expect(
      await added([
        { jobs: { ...windows, ...docs }, sha: TIP },
        { sha: "older00000" },
        { jobs: windows, sha: "oldest0000" },
      ]),
    ).toEqual([
      "CI on tip000000 turned these red on main, so they are this landing's to fix: https://ci/0",
      "  Check: check:docs",
    ]);
  });

  it("says a push that only kept what was red turned nothing red", async () => {
    expect(
      await added([
        { jobs: windows, sha: TIP },
        { jobs: windows, sha: "older00000" },
      ]),
    ).toEqual([
      "CI on tip000000 turned nothing red; what fails there failed in the runs before it too",
    ]);
  });

  it("follows a run canceled for a later push to that push's", async () => {
    expect(
      await added([
        { jobs: docs, sha: "later00000" },
        { conclusion: "cancelled", sha: TIP },
        { sha: "older00000" },
      ]),
    ).toEqual([
      "CI on tip000000 was canceled for a later push; read the run on later0000, which carries the commits after it too",
      "CI on later0000 turned these red on main, so they are this landing's to fix: https://ci/0",
      "  Check: check:docs",
    ]);
  });

  it("waits while the run is going", async () => {
    expect(
      await added([{ conclusion: null, sha: TIP, status: "in_progress" }]),
    ).toBeUndefined();
  });
});

describe("candidateFailures", () => {
  const docs = {
    Check: [{ message: "pnpm run check:docs exited (1)", path: ".github" }],
  };
  const candidate = async (runs: FakeRun[]) =>
    (
      await candidateFailures({
        branch: "main",
        candidate: "land/topic",
        github: github(runs),
        sha: TIP,
      })
    )?.added;

  it("names what the change fails that main's recent runs did not", async () => {
    expect(
      await candidate([
        { branch: "land/topic", jobs: { ...windows, ...docs }, sha: TIP },
        { branch: "main", jobs: windows, sha: "main000000" },
        { branch: "main", sha: "older00000" },
      ]),
    ).toEqual(["Check: check:docs"]);
  });

  it("lets through a change that fails only what main fails", async () => {
    expect(
      await candidate([
        { branch: "land/topic", jobs: windows, sha: TIP },
        { branch: "main", jobs: windows, sha: "main000000" },
      ]),
    ).toEqual([]);
  });

  it("stops a run that was canceled", async () => {
    expect(
      await candidate([
        { branch: "land/topic", conclusion: "cancelled", sha: TIP },
        { branch: "main", sha: "main000000" },
      ]),
    ).toEqual(["CI: the run was canceled"]);
  });

  it("waits while the run is going", async () => {
    expect(
      await candidate([
        {
          branch: "land/topic",
          conclusion: null,
          sha: TIP,
          status: "in_progress",
        },
        { branch: "main", sha: TIP },
      ]),
    ).toBeUndefined();
  });
});

it("says so, and exits 0, when CI cannot be read", () => {
  // execFileSync throws on any exit code but 0.
  expect(
    execFileSync(
      process.execPath,
      [path.join(import.meta.dirname, "ci-state.ts"), "no-such-branch"],
      { encoding: "utf8" },
    ),
  ).toContain("land: could not read CI on no-such-branch");
});

describe("sharedReads", () => {
  it("reads each answer from GitHub once while it holds, and a finished one for good", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ci-state-reads-"));
    let time = 0;
    const asked: string[] = [];
    const answers: Record<string, unknown> = {
      "actions/runs/1/jobs": { jobs: [{ status: "completed" }] },
      "actions/runs/2/jobs": { jobs: [{ status: "in_progress" }] },
      "actions/workflows/ci.yml/runs?branch=main": { workflow_runs: [] },
      "check-runs/7/annotations": [],
    };
    const read = () => {
      const reads = sharedReads(
        (pathname) => {
          asked.push(pathname);
          return Promise.resolve(answers[pathname]);
        },
        dir,
        () => time,
      );
      return Promise.all(Object.keys(answers).map(async (key) => reads(key)));
    };
    await read();
    await read();
    expect(asked).toHaveLength(4);
    time += 60_000;
    // A second process, as another landing's wait is, reads the same files.
    expect(await read()).toEqual(Object.values(answers));
    expect(asked.slice(4).sort()).toEqual([
      "actions/runs/2/jobs",
      "actions/workflows/ci.yml/runs?branch=main",
    ]);
  });
});
