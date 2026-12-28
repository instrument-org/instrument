import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FEEDBACK_ANSWERS, MISSED_PARTS } from "@/shared/feedback-question";
import { type ReportInput } from "@/shared/problem-reports";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const { machine, onApp, sendReport } = vi.hoisted(() => ({
  onApp: vi.fn<(event: string, heard: () => void) => void>(),
  machine: {
    dir: "",
    installedDay: "2026-03-01",
    isPackaged: true,
    offerFeedback: true,
    updateClosed: false,
  },
  sendReport: vi.fn<(report: ReportInput) => Promise<{ id: string }>>(),
}));

vi.mock("electron", () => ({
  app: {
    getPath: () => machine.dir,
    get isPackaged() {
      return machine.isPackaged;
    },
    on: onApp,
  },
  BrowserWindow: { getFocusedWindow: () => null },
}));
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: { publish: vi.fn() },
}));
vi.mock("@/electron-main/stores/machine/preferences", () => ({
  getMachinePreferences: () => ({ get: () => machine.offerFeedback }),
}));
vi.mock("./electron-logger", () => ({
  createScopedLogger: () => ({ warn: vi.fn() }),
  logger: { error: vi.fn() },
}));
vi.mock("./get-workspace-folder", () => ({
  workspaceMachineDir: () => machine.dir,
}));
vi.mock("./notices", () => ({
  installedDay: () => machine.installedDay,
  updateCardClosedSinceLaunch: () => machine.updateClosed,
}));
vi.mock("./problem-reports", () => ({ sendReport }));

/** Noon on the nth day of March 2026, on this computer's clock. */
const march = (day: number) => new Date(2026, 2, day, 12).getTime();

/** The app opened afresh, keeping what an earlier launch stored. */
async function launch() {
  vi.resetModules();
  return import("./feedback-question");
}

/** Opens the app on a day of March, and answers whether the question is up. */
async function openOn(day: number, { shown = true } = {}) {
  const question = await launch();
  question.noteUse(march(day));
  await question.askWhenDue(march(day));
  const isUp = question.isFeedbackQuestionUp();
  if (isUp && shown) {
    question.noteFeedbackQuestionShown(march(day));
  }
  return { ...question, isUp };
}

// The first import transforms the module, which a full run can take past a
// test's timeout; each `launch` after it only evaluates it again.
beforeAll(async () => {
  await launch();
}, 30_000);

beforeEach(() => {
  machine.dir = fs.mkdtempSync(path.join(os.tmpdir(), "feedback-question-"));
  machine.installedDay = "2026-03-01";
  machine.isPackaged = true;
  machine.offerFeedback = true;
  machine.updateClosed = false;
  sendReport.mockReset();
  sendReport.mockResolvedValue({ id: "aaaabbbbcccc" });
});

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(machine.dir, { force: true, recursive: true });
});

describe("the feedback question", () => {
  it("comes up on the third day of use, however far apart the days are", async () => {
    expect((await openOn(1)).isUp).toBe(false);
    expect((await openOn(1)).isUp).toBe(false);
    expect((await openOn(5)).isUp).toBe(false);
    expect((await openOn(20)).isUp).toBe(true);
  });

  it("is due at once in a copy installed long before its days were counted", async () => {
    machine.installedDay = "2025-12-01";
    expect((await openOn(1)).isUp).toBe(true);
  });

  it("never comes up outside an installed release, even where it was up before", async () => {
    machine.installedDay = "2025-12-01";
    expect((await openOn(1)).isUp).toBe(true);
    machine.isPackaged = false;
    expect((await openOn(2)).isUp).toBe(false);
    machine.isPackaged = true;
    vi.stubEnv("INSTRUMENT_TEST_COPY", "1");
    expect((await openOn(2)).isUp).toBe(false);
  });

  it("counts the day and asks as a window first comes to the front", async () => {
    machine.installedDay = "2025-12-01";
    const question = await launch();
    question.startFeedbackQuestion();
    expect(question.isFeedbackQuestionUp()).toBe(false);
    const [event, focus] = onApp.mock.lastCall ?? [];
    expect(event).toBe("browser-window-focus");
    focus?.();
    await vi.waitFor(() => {
      expect(question.isFeedbackQuestionUp()).toBe(true);
    });
  });

  it("waits for another day when a chat asked how it went", async () => {
    machine.installedDay = "2025-12-01";
    fs.writeFileSync(
      path.join(machine.dir, "rating-cards.json"),
      JSON.stringify({ lastShownAt: new Date(march(1)).toISOString() }),
    );
    expect((await openOn(1)).isUp).toBe(false);
    expect((await openOn(2)).isUp).toBe(true);
  });

  it("stays away while asking is turned off, or once the What's new card was closed", async () => {
    machine.installedDay = "2025-12-01";
    const { isFeedbackQuestionUp } = await openOn(1);
    machine.updateClosed = true;
    expect(isFeedbackQuestionUp()).toBe(false);
    machine.updateClosed = false;
    expect(isFeedbackQuestionUp()).toBe(true);
    machine.offerFeedback = false;
    expect(isFeedbackQuestionUp()).toBe(false);
  });

  it("goes after three more days of use with no answer, and comes back after three months", async () => {
    machine.installedDay = "2025-12-01";
    for (const day of [1, 2, 3, 10]) {
      expect((await openOn(day)).isUp).toBe(true);
    }
    expect((await openOn(11)).isUp).toBe(false);
    expect((await openOn(11 + 89)).isUp).toBe(false);
    expect((await openOn(11 + 91)).isUp).toBe(true);
  });

  it("counts no days against a question that was never on screen", async () => {
    machine.installedDay = "2025-12-01";
    for (const day of [1, 2, 3, 4, 5, 6]) {
      expect((await openOn(day, { shown: false })).isUp).toBe(true);
    }
  });

  it("goes for three months once closed", async () => {
    machine.installedDay = "2025-12-01";
    const { closeFeedbackQuestion, isFeedbackQuestionUp } = await openOn(1);
    closeFeedbackQuestion(march(1));
    expect(isFeedbackQuestionUp()).toBe(false);
    expect((await openOn(2)).isUp).toBe(false);
    expect((await openOn(92)).isUp).toBe(true);
  });

  it("sends the answer at once and what follows as an answer to it", async () => {
    machine.installedDay = "2025-12-01";
    const question = await openOn(1);
    // Both at once: the second waits for the first's report to name it.
    void question.answerFeedbackQuestion(FEEDBACK_ANSWERS[0], march(1));
    await question.answerFeedbackFollowUp(
      "miss",
      { part: MISSED_PARTS[1] },
      march(1),
    );
    expect(question.isFeedbackQuestionUp()).toBe(false);
    // The exact reports, for review: this is what a teammate reads in Slack.
    expect(sendReport.mock.calls).toMatchInlineSnapshot(`
      [
        [
          {
            "answer": "very-disappointed",
            "automatic": false,
            "kind": "feedback",
            "note": "Very disappointed

      How would you feel if you could no longer use Instrument?",
            "surface": "sidebar-question",
            "title": "Very disappointed",
          },
        ],
        [
          {
            "answer": "browser",
            "answer_to": "aaaabbbbcccc",
            "automatic": false,
            "kind": "feedback",
            "note": "The browser

      What would you miss most?",
            "surface": "sidebar-question",
            "title": "What would you miss most?",
          },
        ],
      ]
    `);
  });

  it("keeps an answer that can't be sent and sends it the next time", async () => {
    machine.installedDay = "2025-12-01";
    sendReport.mockRejectedValue(new Error("offline"));
    const question = await openOn(1);
    await question.answerFeedbackQuestion(FEEDBACK_ANSWERS[2], march(1));
    await question.answerFeedbackFollowUp(
      "better",
      { note: "Printing" },
      march(1),
    );

    sendReport.mockReset();
    sendReport.mockResolvedValue({ id: "ddddeeeeffff" });
    const later = await launch();
    await later.sendUnsentAnswers(march(2));
    await later.sendUnsentAnswers(march(2));
    expect(
      sendReport.mock.calls.map(([report]) => [
        report.answer,
        report.answer_to,
      ]),
    ).toEqual([
      ["not-disappointed", undefined],
      ["better", "ddddeeeeffff"],
    ]);
  });
});
