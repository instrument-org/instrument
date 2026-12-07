import { describe, expect, it } from "vitest";

import {
  buildProgress,
  releaseCardStarted,
  type RunJob,
  runFinished,
} from "./release-progress";

const runUrl = "https://github.com/o/r/actions/runs/1";

function job(name: string, fields: Partial<RunJob> = {}): RunJob {
  return {
    completed_at: null,
    conclusion: null,
    html_url: `https://github.com/o/r/actions/runs/1/job/${name.length}`,
    name,
    started_at: null,
    status: "queued",
    ...fields,
  };
}

const built = {
  completed_at: "2026-12-07T22:04:41Z",
  conclusion: "success",
  started_at: "2026-12-07T21:46:13Z",
  status: "completed",
};

/** The card's headline, its line, and its platform rows, as text. */
function cardText(jobs: RunJob[], tag = "v3.0.4") {
  return buildProgress({ jobs, runUrl, tag })
    .blocks.flatMap((block) =>
      block.text
        ? [block.text.text]
        : block.type === "context"
          ? block.elements.map(({ text }) => text)
          : [],
    )
    .join("\n");
}

describe("buildProgress", () => {
  it("lists every platform in card order, with the step each build is on", () => {
    expect(
      cardText([
        job("ubuntu-latest arm64"),
        job("windows-latest x64", {
          started_at: "2026-12-07T21:46:13Z",
          status: "in_progress",
          steps: [
            { conclusion: "success", name: "Set up job", status: "completed" },
            {
              conclusion: null,
              name: "Run ./.github/actions/prepare",
              status: "in_progress",
            },
          ],
        }),
        job("macos arm64", built),
        job("macos x64", {
          status: "in_progress",
          steps: [
            {
              conclusion: null,
              name: "Run actions/checkout@de0fac2e4500dabe0009e67214ff5f5447ce83dd",
              status: "in_progress",
            },
          ],
        }),
        job("ubuntu-latest x64", { status: "in_progress", steps: [] }),
        job("Check for a Newer Release"),
        job("Update the Slack card", { status: "in_progress" }),
      ]),
    ).toMatchInlineSnapshot(`
      "*Instrument 3.0.4 is building*
      :white_check_mark: *Mac (Apple silicon)*  Built in 18 min
      :hourglass_flowing_sand: *Mac (Intel)*  checkout
      :hourglass_flowing_sand: *Windows*  Installing dependencies
      :hourglass_flowing_sand: *Linux x64*  Building
      :white_circle: *Linux arm64*  Waiting for a runner"
    `);
  });

  it("links the failed step and says nothing was published", () => {
    expect(
      cardText(
        [
          job("macos arm64", {
            conclusion: "failure",
            status: "completed",
            steps: [
              {
                conclusion: "success",
                name: "Package Mac",
                status: "completed",
              },
              {
                conclusion: "failure",
                name: "Verify the signed app starts",
                status: "completed",
              },
            ],
          }),
          job("macos x64", built),
          job("Publish GitHub Release", {
            conclusion: "skipped",
            status: "completed",
          }),
        ],
        "v3.0.4-beta.2",
      ),
    ).toMatchInlineSnapshot(`
      "*Instrument 3.0.4 beta 2 failed to build*
      Nothing was published. Fix the build and push a new tag, or re-run the failed jobs.
      :x: *Mac (Apple silicon)*  <https://github.com/o/r/actions/runs/1/job/11|Failed at Verify the signed app starts>
      :white_check_mark: *Mac (Intel)*  Built in 18 min"
    `);
  });

  it.each([
    {
      expected: "*Instrument 3.0.4 is publishing*",
      newer: { conclusion: "success", status: "completed" },
      publish: { status: "in_progress" },
    },
    {
      expected: "*Instrument 3.0.4 was skipped*",
      newer: { conclusion: "success", status: "completed" },
      publish: { conclusion: "skipped", status: "completed" },
    },
    {
      expected: "*Instrument 3.0.4 built but failed to publish*",
      newer: { conclusion: "success", status: "completed" },
      publish: { conclusion: "failure", status: "completed" },
    },
    {
      expected: "*Instrument 3.0.4 was canceled*",
      newer: { conclusion: "success", status: "completed" },
      publish: { conclusion: "cancelled", status: "completed" },
    },
  ])(
    "says $expected once the builds are done",
    ({ expected, newer, publish }) => {
      const text = cardText([
        job("macos arm64", built),
        job("Check for a Newer Release", newer),
        job("Publish GitHub Release", publish),
      ]);
      expect(text.split("\n")[0]).toBe(expected);
    },
  );
});

describe("watching the run", () => {
  const publishing = (status: string) => [
    job("macos arm64", built),
    job("Publish GitHub Release", {
      status: "in_progress",
      steps: [
        {
          conclusion: "success",
          name: "Capture release URL",
          status: "completed",
        },
        { conclusion: null, name: "Post to Slack", status },
      ],
    }),
    job("Update the Slack card", { status: "in_progress" }),
  ];

  it("hands the card over once the publish job starts posting the release card", () => {
    expect(releaseCardStarted(publishing("pending"))).toBe(false);
    expect(releaseCardStarted(publishing("in_progress"))).toBe(true);
  });

  it("is finished when every job but the card's own is", () => {
    expect(runFinished(publishing("pending"))).toBe(false);
    expect(
      runFinished([
        job("macos arm64", built),
        job("Publish GitHub Release", {
          conclusion: "skipped",
          status: "completed",
        }),
        job("Update the Slack card", { status: "in_progress" }),
      ]),
    ).toBe(true);
  });
});
