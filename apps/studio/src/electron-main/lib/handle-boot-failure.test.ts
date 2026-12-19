import { APP_NAME } from "@instrument-org/shared";
import { beforeEach, expect, it, vi } from "vitest";

import { handleBootFailure } from "./handle-boot-failure";
import { parseLaunches } from "./startup-history";

const { app, captureServerException, log, showErrorBox, startAgainOnceExited } =
  vi.hoisted(() => ({
    app: { exit: vi.fn(), isPackaged: true },
    captureServerException: vi.fn(),
    log: [] as string[],
    showErrorBox: vi.fn(),
    startAgainOnceExited: vi.fn(),
  }));

const LAUNCH = `1@${new Date().toISOString()}`;

vi.mock("electron", () => ({ app, dialog: { showErrorBox } }));
vi.mock("./capture-server-exception", () => ({ captureServerException }));
vi.mock("./start-again", () => ({ startAgainOnceExited }));
vi.mock("./startup-stages", () => ({
  noteStartupLine: (text: string) =>
    log.push(`${new Date().toISOString()} ${LAUNCH} +1ms ${text}`),
  pastLaunches: () => ({
    context: { launchId: LAUNCH, version: "3.2.0" },
    launches: parseLaunches(log.join("\n")),
  }),
}));

const FAILURE = new Error("Boot failed during createWorkspaceActor", {
  cause: new Error("db locked"),
});
const DETAIL = "Boot failed during createWorkspaceActor: db locked";

beforeEach(() => {
  vi.clearAllMocks();
  app.isPackaged = true;
  log.length = 0;
});

it("records the failure and starts again for the recovery window, in no process of its own", () => {
  handleBootFailure(FAILURE);

  expect(captureServerException).toHaveBeenCalledWith(FAILURE);
  expect(log.at(-1)).toContain(`failed: ${DETAIL}`);
  expect(startAgainOnceExited).toHaveBeenCalledOnce();
  expect(showErrorBox).not.toHaveBeenCalled();
  expect(app.exit).toHaveBeenCalledExactlyOnceWith(1);
});

it.each([
  [
    "a development run",
    () => {
      app.isPackaged = false;
    },
  ],
  [
    "starting again fails",
    () => {
      startAgainOnceExited.mockImplementationOnce(() => {
        throw new Error("no shell");
      });
    },
  ],
])("says what failed in an error box, then exits, for %s", (_case, arrange) => {
  arrange();

  handleBootFailure(FAILURE);

  expect(showErrorBox).toHaveBeenCalledWith(
    `${APP_NAME} could not start`,
    DETAIL,
  );
  // The box blocks until dismissed, so the person saw it before the exit.
  expect(showErrorBox.mock.invocationCallOrder[0]).toBeLessThan(
    app.exit.mock.invocationCallOrder[0] ?? 0,
  );
});
