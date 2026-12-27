import { rowBeingAnswered } from "@instrument-org/workspace/electron";
import { app } from "electron";

import { captureServerException } from "./capture-server-exception";
import { hostLoopsSeen } from "./host-loops-seen";

/*
 * Main may not wait on the workspace's host process while it answers it:
 * the host waits on that answer, so a host slow to answer main holds up
 * both, and a turn with it. What the host asks for is answered from what
 * main has, and code that serves the host does not reach
 * `workspace-host-client.ts`, which `host-loops.test.ts` checks from its
 * imports and `refuseHostLoop` as main runs.
 */

/**
 * The files the code that serves the host reaches and that ask the host all
 * the same, by their path in `src/electron-main/`: why each may, and which
 * step of the services' design takes it away, or that it stays. `asks` is
 * what it may ask while main answers the host (`refuseHostLoop`); without
 * it, nothing the host is served there asks.
 */
export const HOST_LOOP_EXCEPTIONS: readonly {
  asks?: string;
  endsWithStep: "stays" | number;
  file: string;
  why: string;
}[] = [
  {
    endsWithStep: "stays",
    file: "auth/server.ts",
    why: "The sign-in callback server passes ChatGPT's callback to the host once the browser comes back, long after the host was told the server's address.",
  },
  {
    asks: "internal.browser.isDrivenByWorkingAgent",
    endsWithStep: 10,
    file: "browser-view/workspace-browser.ts",
    why: "A page's dialog, the agent's pointer and an extension's reload ask whether an agent at work drives the tab, until the host tells main which chats are at work (step 7). The agents' activity and downloads folders are followed until the agent's one attachment to a page says both (step 10).",
  },
  {
    endsWithStep: 10,
    file: "lib/follow-host.ts",
    why: "Reached only from browser-view/workspace-browser.ts, whose two streams it follows from the launch.",
  },
  {
    asks: "internal.activity.recordAction",
    endsWithStep: "stays",
    file: "lib/actions.ts",
    why: "The action log is the host's, and nothing waits for a line to be written: recordPersonAction answers at once and only captures a failure.",
  },
  {
    endsWithStep: 4,
    file: "lib/app-connection.ts",
    why: "Reached only from lib/apps.ts, for the sign-ins that come back to main.",
  },
  {
    endsWithStep: 4,
    file: "lib/apps.ts",
    why: "The sign-in addresses in main's state share a file with the sign-ins that come back to main, which ask the host. No address asks it.",
  },
  {
    endsWithStep: "stays",
    file: "lib/notices.ts",
    why: "Noting a signed-out account shares a file with Help's list of notices, which asks the host whether a sandbox holds the agent's programs.",
  },
  {
    endsWithStep: "stays",
    file: "lib/problem-reports.ts",
    why: "An error the host has reported at once reads the chats it names from the host, after the notice that brought it has been answered.",
  },
  {
    asks: "internal.models.setDefault",
    endsWithStep: 5,
    file: "lib/set-default-model.ts",
    why: "A request to our API that finds the account signed out has the host move the default model, and does not wait for it.",
  },
  {
    endsWithStep: 6,
    file: "stores/workspace/tab-guests.ts",
    why: "A page main made for a tab as a run of the host ended is told to the next run once that one has started.",
  },
];

const askedByExceptions = new Set(
  HOST_LOOP_EXCEPTIONS.flatMap(({ asks }) => asks ?? []),
);

/** What a release has reported, each once. */
const reported = new Set<string>();

/**
 * Called as main asks the host for `asked`, a procedure's path, or waits
 * for its start. Where the code asking is part of answering the host
 * (`rowBeingAnswered`) and no exception asks it, a release reports it, once
 * for each row and procedure, and lets the call go on: a circle that ends
 * is better than a call that fails. Any other run throws, and notes it in
 * `hostLoopsSeen` for a caller that catches.
 *
 * It misses what no longer runs as part of the call: an answer that waits
 * on one of Electron's events, or on a promise other code made.
 */
export function refuseHostLoop(asked: string): void {
  const row = rowBeingAnswered();
  if (row === undefined || askedByExceptions.has(asked)) {
    return;
  }
  const error = new Error(
    `Main asked the host for ${asked} while answering its ${row}`,
  );
  if (!app.isPackaged) {
    hostLoopsSeen.push(error.message);
    captureServerException(error);
    throw error;
  }
  if (!reported.has(error.message)) {
    reported.add(error.message);
    captureServerException(error);
  }
}
