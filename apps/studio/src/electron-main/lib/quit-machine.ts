import { assign, fromPromise, setup } from "xstate";

/**
 * How long closing the agent browser sessions may take before teardown moves
 * on without them.
 */
export const BROWSER_SESSIONS_CLOSE_MS = 3000;

/**
 * How long the tabs' pages get to be read for their `sessionStorage` (a
 * second at most) and then run their unload before teardown moves on and
 * `app.exit` ends them where they are.
 */
export const PAGES_CLOSE_MS = 2000;

/**
 * A quit, from the first ask to `app.exit`.
 *
 * One user-initiated quit reaches the app more than once: outside macOS the
 * window close asks first, then the destroyed window triggers
 * `window-all-closed` -> `app.quit()` -> `before-quit`. So approval is a state
 * of its own that every path shares and that latches once given, and the
 * teardown runs once however many `before-quit`s arrive while it does.
 *
 * A quit no one asked for in the app (a signal, a logout, a shutdown) is
 * unattended: nobody is there to answer a prompt, and the system ends the
 * process soon after asking, so it skips approval, even one already on screen,
 * and goes straight to teardown.
 *
 * Teardown first has every window finish what it put off (a deletion still
 * offering Undo, typing not yet in its draft), since `app.exit` unloads no
 * page, then stops every agent at work, so what each had written is kept and
 * none takes what closes after it for a failure of its own, then closes the
 * agent browser sessions (each bounded on its own), then closes the tabs'
 * pages so each runs its unload, as a site that keeps what it writes as it
 * leaves (a sign-in) expects, then tears down the browser views and stops the
 * services. One deadline over everything means a step that hangs still ends
 * in an exit.
 */
export const quitMachine = setup({
  actions: {
    /** Brings a window back to the front after a canceled quit. */
    reveal: () => {},
    announce: (_, _params: { stage: string }) => {},
    /** Ends the process off the main thread if teardown outlives its deadline. */
    armWatchdog: () => {},
    /**
     * Saves the drafts that are not saved yet, or keeps them for the next
     * launch. Before the first stage and after the windows have finished,
     * since a logout or a shutdown may end the process partway through, and
     * once more by `exit`.
     */
    saveDrafts: () => {},
    /**
     * Has the workspace's process supervisor start no run from here: one that
     * ends during the teardown is the quit's, and a run started then would
     * set its own work going mid-quit.
     */
    stopHostRestarts: () => {},
    reportAgentsStopTimeout: () => {},
    reportBrowserSessionsTimeout: () => {},
    teardownBrowserViews: () => {},
    exit: () => {},
  },
  actors: {
    /** The running-agents prompt. True to go ahead; a throw also goes ahead. */
    approve: fromPromise<boolean>(() => Promise.resolve(true)),
    closeBrowserSessions: fromPromise<void>(() => Promise.resolve()),
    closePages: fromPromise<void>(() => Promise.resolve()),
    /** Every window's put-off writes landed in main; bounded by its own deadline. */
    finishWindows: fromPromise<void>(() => Promise.resolve()),
    /** Every agent at work stopped, with what it had written in its records. */
    stopAgents: fromPromise<void>(() => Promise.resolve()),
    stopServices: fromPromise<void>(() => Promise.resolve()),
  },
  delays: {
    /** Set per app from how long the slowest agent takes to stop. */
    agentsStop: 6000,
    browserSessionsClose: BROWSER_SESSIONS_CLOSE_MS,
    pagesClose: PAGES_CLOSE_MS,
    /** Set per app from what the slowest service allows itself. */
    teardown: 10_000,
  },
  types: {
    context: {} as { quitAfterApproval: boolean },
    events: {} as
      | { type: "approvalGranted" }
      | { type: "approvalRequested" }
      | { type: "approvalWithdrawn" }
      | { type: "quitRequested" }
      | { type: "unattendedQuitRequested" },
  },
}).createMachine({
  context: { quitAfterApproval: false },
  id: "quit",
  initial: "idle",
  states: {
    idle: {
      entry: assign({ quitAfterApproval: false }),
      on: {
        // A quit the app decided on with no one to ask, having checked
        // itself that it stops nothing (an update installed while the app is
        // not in use). Only from here: a prompt already open is a person
        // deciding.
        approvalGranted: "approved",
        approvalRequested: "approving",
        quitRequested: {
          actions: assign({ quitAfterApproval: true }),
          target: "approving",
        },
        unattendedQuitRequested: "tearingDown",
      },
    },
    approving: {
      invoke: {
        onDone: [
          { guard: ({ event }) => event.output, target: "approved" },
          {
            // Canceling has to leave the user somewhere. A quit may have
            // started from a window close, and outside macOS a process whose
            // last window is gone can't be reached again at all.
            actions: {
              type: "reveal",
            },
            guard: ({ context }) => context.quitAfterApproval,
            target: "idle",
          },
          { target: "idle" },
        ],
        // Fail open, matching the running-agent count: a prompt that can't be
        // answered must not strand the quit half-done.
        onError: "approved",
        src: "approve",
      },
      on: {
        quitRequested: { actions: assign({ quitAfterApproval: true }) },
        unattendedQuitRequested: "tearingDown",
      },
    },
    approved: {
      always: {
        guard: ({ context }) => context.quitAfterApproval,
        target: "tearingDown",
      },
      on: {
        // What was approved did not end in a quit (an install that failed),
        // so the next close asks again rather than skipping the prompt.
        approvalWithdrawn: "idle",
        quitRequested: "tearingDown",
        unattendedQuitRequested: "tearingDown",
      },
      tags: ["approved"],
    },
    tearingDown: {
      // Teardown runs to `app.exit`, which logs nothing on its way out, so each
      // stage announces itself: a quit that never finishes is otherwise
      // indistinguishable from one that did, and the log is all there is.
      after: { teardown: "exiting" },
      entry: [
        { params: { stage: "started" }, type: "announce" },
        "armWatchdog",
        "stopHostRestarts",
        "saveDrafts",
      ],
      onDone: {
        actions: {
          params: { stage: "services settled" },
          type: "announce",
        },
        target: "exiting",
      },
      initial: "finishingWindows",
      states: {
        finishingWindows: {
          exit: "saveDrafts",
          invoke: {
            onDone: "stoppingAgents",
            onError: "stoppingAgents",
            src: "finishWindows",
          },
        },
        stoppingAgents: {
          after: {
            agentsStop: {
              actions: "reportAgentsStopTimeout",
              target: "closingBrowserSessions",
            },
          },
          entry: { params: { stage: "stopping agents" }, type: "announce" },
          invoke: {
            onDone: "closingBrowserSessions",
            onError: "closingBrowserSessions",
            src: "stopAgents",
          },
        },
        closingBrowserSessions: {
          after: {
            browserSessionsClose: {
              actions: "reportBrowserSessionsTimeout",
              target: "closingPages",
            },
          },
          invoke: {
            onDone: "closingPages",
            onError: "closingPages",
            src: "closeBrowserSessions",
          },
        },
        closingPages: {
          after: { pagesClose: "stoppingServices" },
          invoke: {
            onDone: "stoppingServices",
            onError: "stoppingServices",
            src: "closePages",
          },
        },
        stoppingServices: {
          entry: [
            {
              params: { stage: "tearing down browser views" },
              type: "announce",
            },
            "teardownBrowserViews",
          ],
          invoke: {
            onDone: "stopped",
            onError: "stopped",
            src: "stopServices",
          },
        },
        stopped: { type: "final" },
      },
      tags: ["approved"],
    },
    exiting: {
      entry: [{ params: { stage: "exiting" }, type: "announce" }, "exit"],
      tags: ["approved"],
      type: "final",
    },
  },
});
