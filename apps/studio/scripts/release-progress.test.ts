import { describe, expect, it } from "vitest";

import {
  buildProgress,
  releaseCardStarted,
  type RunJob,
  runFinished,
  runStopped,
  runTimings,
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
function cardText(
  jobs: RunJob[],
  tag = "v3.0.4",
  estimate: Pick<Parameters<typeof buildProgress>[0], "now" | "timings"> = {},
) {
  return buildProgress({ jobs, runUrl, tag, ...estimate })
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

describe("estimating from the last release", () => {
  const at = (minute: number) =>
    new Date(Date.parse("2026-12-07T22:00:00Z") + minute * 60_000)
      .toISOString()
      .replace(".000", "");
  const step = (name: string, from: number, to?: number) => ({
    completed_at: to === undefined ? null : at(to),
    conclusion: to === undefined ? null : "success",
    name,
    started_at: at(from),
    status: to === undefined ? "in_progress" : "completed",
  });
  // Last release: the Mac build prepared for 2 min and packaged for 16, and
  // publishing took 4 min up to the release card.
  const timings = runTimings([
    job("macos arm64", {
      ...built,
      completed_at: at(20),
      started_at: at(0),
      steps: [step("Prepare", 0, 2), step("Package Mac", 2, 18)],
    }),
    job("Publish GitHub Release", {
      ...built,
      completed_at: at(5),
      started_at: at(0),
      steps: [step("Upload", 0, 4), step("Post to Slack", 4, 5)],
    }),
  ]);
  const packaging = (now: number) =>
    cardText(
      [
        job("macos arm64", {
          started_at: at(0),
          status: "in_progress",
          steps: [step("Prepare", 0, 2), step("Package Mac", 2)],
        }),
      ],
      "v3.0.6",
      { now: Date.parse(at(now)), timings },
    );

  it("gives a running build a bar against its usual time and says how long is left", () => {
    expect(packaging(10)).toMatchInlineSnapshot(`
      "*Instrument 3.0.6 is building* · about 14 min left
      :hourglass_flowing_sand: *Mac (Apple silicon)*  \`▰▰▰▰▰▱▱▱▱▱\`  Package Mac · 10 of ~20 min"
    `);
  });

  it("holds the bar at a slow step's usual end rather than running it out", () => {
    expect(packaging(30)).toMatchInlineSnapshot(`
      "*Instrument 3.0.6 is building* · running longer than usual
      :hourglass_flowing_sand: *Mac (Apple silicon)*  \`▰▰▰▰▰▰▰▰▰▱\`  Package Mac · 30 min, usually 20"
    `);
  });

  it.each([
    { now: 3, slow: false },
    { now: 5, slow: true },
  ])(
    "says the run is slow only once a step is minutes past its usual length (minute $now)",
    ({ now, slow }) => {
      const headline = cardText(
        [
          job("macos arm64", {
            started_at: at(0),
            status: "in_progress",
            steps: [step("Prepare", 0)],
          }),
        ],
        "v3.0.6",
        { now: Date.parse(at(now)), timings },
      ).split("\n")[0];
      expect(headline?.includes("running longer than usual")).toBe(slow);
    },
  );

  it("shows publishing as a row of its own once the builds are done", () => {
    expect(
      cardText(
        [
          job("macos arm64", built),
          job("Publish GitHub Release", {
            started_at: at(0),
            status: "in_progress",
            steps: [step("Upload", 0)],
          }),
        ],
        "v3.0.6",
        { now: Date.parse(at(1)), timings },
      ),
    ).toMatchInlineSnapshot(`
      "*Instrument 3.0.6 is publishing* · about 3 min left
      :white_check_mark: *Mac (Apple silicon)*  Built in 18 min
      :hourglass_flowing_sand: *Publishing*  \`▰▰▱▱▱▱▱▱▱▱\`  Upload · 1 of ~4 min"
    `);
  });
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

  it("calls a build failed over a leg canceled beside it", () => {
    const jobs = [
      job("macos arm64", { conclusion: "cancelled", status: "completed" }),
      job("windows-latest x64", {
        conclusion: "failure",
        status: "completed",
      }),
      job("Publish GitHub Release", {
        conclusion: "skipped",
        status: "completed",
      }),
    ];
    expect(cardText(jobs).split("\n")[0]).toBe(
      "*Instrument 3.0.4 failed to build*",
    );
  });

  it("stops on a failed or canceled job, so a re-run of the failed jobs redraws the card", () => {
    const skipped = { conclusion: "skipped", status: "completed" };
    expect(
      runStopped([
        job("macos arm64", { conclusion: "cancelled", status: "completed" }),
        job("Publish GitHub Release", skipped),
      ]),
    ).toBe(true);
    expect(
      runStopped([
        job("macos arm64", built),
        job("Check for a Newer Release", built),
        job("Publish GitHub Release", skipped),
        job("Post the Slack card", {
          conclusion: "failure",
          status: "completed",
        }),
      ]),
    ).toBe(false);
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
