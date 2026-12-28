import {
  overPort,
  serveOnPort,
} from "@instrument-org/workspace/workspace-host-link";
import {
  type HostPortGrant,
  type InboxBatch,
  type MainState,
} from "@instrument-org/workspace/workspace-host-protocol";
import { type Client } from "@orpc/client";
import { os, type } from "@orpc/server";
import fs from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { MessageChannel, type MessagePort } from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vitest";

import { captureServerException } from "./capture-server-exception";
import { hostLoopsSeen } from "./host-loops-seen";

/**
 * All of main's state as main hands it to each run's link. The host here
 * only keeps it, so the tabs alone stand for all of it.
 */
const fullState = {
  tabs: { tabless: [] },
} satisfies Partial<MainState> as never;

// As themselves, but loaded once for the whole file: a mocked module is kept
// across `vi.resetModules`, and the package adds a listener to the process
// each time it loads. The file reads share the one the package loaded.
vi.mock("@instrument-org/workspace/apps", async (original) => ({
  ...(await original<typeof import("@instrument-org/workspace/apps")>()),
}));
vi.mock("@instrument-org/workspace/launch", async (original) => ({
  ...(await original<typeof import("@instrument-org/workspace/launch")>()),
}));
vi.mock("@instrument-org/workspace/permissions", async (original) => ({
  ...(await original<typeof import("@instrument-org/workspace/permissions")>()),
}));
vi.mock("@instrument-org/workspace/workspace-host-main", async (original) => ({
  ...(await original<
    typeof import("@instrument-org/workspace/workspace-host-main")
  >()),
}));
vi.mock(
  import("@instrument-org/workspace/workspace-files"),
  async (original) => ({
    ...(await original()),
  }),
);

vi.mock("./capture-server-exception", () => ({
  captureServerException: vi.fn(),
}));

/** The calls main's stall log was told of, by path. */
const tracked = vi.hoisted((): string[] => []);
vi.mock("./main-thread-stalls", () => ({
  trackRPCForStalls: ({
    next,
    path: rpcPath,
  }: {
    next: () => Promise<unknown>;
    path: readonly string[];
  }) => {
    tracked.push(rpcPath.join("."));
    return next();
  },
}));

const ports: MessagePort[] = [];
const folders: string[] = [];

afterEach(() => {
  vi.useRealTimers();
  for (const port of ports.splice(0)) {
    port.close();
  }
  for (const folder of folders.splice(0)) {
    fs.rmSync(folder, { force: true, recursive: true });
  }
});

/** Lets messages cross the node ports, and their answers come back. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 10; turn++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** Main's side of the host process afresh, using it, with the host client and the workspace package it shares. */
async function freshMain(
  input: Parameters<
    typeof import("./workspace-host-process").prepareMainForHostProcess
  >[0] = {},
) {
  vi.resetModules();
  const served = await import("./workspace-host-process");
  const client = await import("./workspace-host-client");
  const { isHostRunStarted } = await import("./tell-host");
  const { listApps } = await import("@instrument-org/workspace/apps");
  const { isInPasswordsPlace } =
    await import("@instrument-org/workspace/permissions");
  const { systemPlacePaths } = await import("@instrument-org/workspace/launch");
  const { chatRecords } =
    await import("@instrument-org/workspace/workspace-host-main");
  const files = await import("@instrument-org/workspace/workspace-files");
  served.prepareMainForHostProcess(input);
  return {
    ...served,
    ...client,
    files,
    isHostRunStarted,
    workspace: { chatRecords, listApps, isInPasswordsPlace, systemPlacePaths },
  };
}

/** What the host calls of main here, as it crosses: a row's arguments in, its answer as main stamped it out. */
type MainOverPort = {
  services: {
    browser: {
      whenTargetDestroyed: Client<
        Record<never, never>,
        { args: unknown[]; signals: unknown[] },
        unknown,
        Error
      >;
    };
    hostSetup: {
      startValues: Client<
        Record<never, never>,
        { args: unknown[]; signals: unknown[] },
        unknown,
        Error
      >;
    };
  };
};

/**
 * Run `run` of the host process over node ports: what it is told, in
 * order, is kept in `told` (each inbox batch, each list of chats to keep
 * out of its list, its start), it reaches main over the port main grants
 * it, and its start settles as `answerStart` says.
 */
function hostRun(run: number) {
  const told: unknown[] = [];
  const held: MessagePort[] = [];
  let main: MainOverPort | undefined;
  let answer: ((error?: Error) => void) | undefined;
  const grant = (granted: HostPortGrant, port: MessagePort) => {
    ports.push(port);
    held.push(port);
    if (granted.name === "main") {
      ({ client: main } = overPort<MainOverPort>(port));
      return;
    }
    serveOnPort(
      {
        internal: {
          activity: {
            recordAction: os.handler(() => {
              told.push("action");
            }),
          },
          control: {
            bootMigrations: {
              withholdChats: os
                .input(type<{ folders: string[] }>())
                .handler(({ input }) => {
                  told.push({ withhold: input.folders });
                }),
            },
          },
          inbox: {
            post: os.input(type<InboxBatch>()).handler(({ input }) => {
              told.push(input);
            }),
          },
        },
      },
      port,
      {},
    );
  };
  return {
    answerStart: (error?: Error) => {
      answer?.(error);
    },
    /** Closes the run's end of each port main granted it. */
    close: () => {
      for (const port of held) {
        port.close();
      }
    },
    main: () => main,
    served: {
      grant,
      run,
      start: () => {
        told.push("start");
        return new Promise<void>((resolve, reject) => {
          answer = (error) => {
            if (error) {
              reject(error);
            } else {
              resolve();
            }
          };
        });
      },
    },
    told,
  };
}

/**
 * Serves the host's runs as main does, over node ports: what main reported
 * and why it gave up are kept, each run's `closed` too, and main's state
 * changes by `changedOnAnswer` as the one call here is answered.
 */
function serveRuns(
  main: Awaited<ReturnType<typeof freshMain>>,
  {
    changedOnAnswer,
    startValues = () => Promise.resolve("start values"),
  }: {
    changedOnAnswer?: Partial<MainState>;
    startValues?: () => Promise<unknown>;
  } = {},
) {
  const captured: unknown[] = [];
  const gaveUp: string[] = [];
  const closings: AbortSignal[] = [];
  let sleeps = 0;
  let push: ((changed: Partial<MainState>) => void) | undefined;
  const runs = main.serveHostRuns({
    capture: (error) => {
      captured.push(error);
    },
    giveUp: (reason) => {
      gaveUp.push(reason);
    },
    makeChannel: () => {
      const channel = new MessageChannel();
      ports.push(channel.port1, channel.port2);
      return channel;
    },
    services: (closed) => {
      closings.push(closed);
      // The one service a call here reaches, and where a notice main fails
      // to apply is captured.
      return {
        hostSetup: {
          startValues: () => {
            if (changedOnAnswer) {
              push?.(changedOnAnswer);
            }
            return startValues();
          },
        },
        telemetry: { captureException: () => undefined },
      } as never;
    },
    sleeps: () => sleeps,
    state: {
      changes: (pushChange) => {
        push = pushChange;
        return () => undefined;
      },
      full: () => fullState,
    },
  });
  return {
    captured,
    closings,
    gaveUp,
    runs,
    /** The computer goes to sleep. */
    sleep: () => {
      sleeps += 1;
    },
  };
}

const firstBatch = {
  messages: [{ state: fullState, type: "mainState" }],
  seq: 1,
};

describe("main's side of each run of the host process", () => {
  it("links a run as it says hello, and starts the first once the launch's upgrades are done", async () => {
    const main = await freshMain();
    const { runs } = serveRuns(main);

    const first = hostRun(1);
    void runs.linked(first.served);
    await settle();
    expect(first.told).toEqual([firstBatch]);
    expect(() => main.hostClient()).toThrow(main.WorkspaceNotStartedError);

    const started = runs.startRuns();
    await settle();
    expect(first.told).toEqual([firstBatch, "start"]);
    expect(main.isHostRunStarted()).toBe(false);

    first.answerStart();
    expect(await started).toBe(true);
    expect(main.isHostRunStarted()).toBe(true);
  });

  it("starts a later run at once, told first the chats kept out of the list", async () => {
    const main = await freshMain();
    const { runs } = serveRuns(main);
    const first = hostRun(1);
    void runs.linked(first.served);
    await main.withholdChats(["chat-left-on-its-database"]);
    void runs.startRuns();
    await settle();
    first.answerStart();
    await settle();

    runs.ended(1);
    const second = hostRun(2);
    void runs.linked(second.served);
    await settle();
    expect(second.told).toEqual([
      firstBatch,
      { withhold: ["chat-left-on-its-database"] },
      "start",
    ]);
  });

  it("stamps each answer to a run with the batch that carries what the call changed", async () => {
    const main = await freshMain();
    const changed = { tabs: { tabless: [] } };
    const { runs } = serveRuns(main, { changedOnAnswer: changed });
    const first = hostRun(1);
    void runs.linked(first.served);
    await settle();

    const answer = await first
      .main()
      ?.services.hostSetup.startValues({ args: [], signals: [] });
    await settle();
    expect(first.told).toEqual([
      firstBatch,
      { messages: [{ changed, type: "mainStateChanged" }], seq: 2 },
    ]);
    expect(answer).toEqual({ __atInboxSeq__: 2, answer: "start values" });
  });

  it("names each call a run makes of main in main's stall log", async () => {
    const main = await freshMain();
    const { runs } = serveRuns(main);
    const first = hostRun(1);
    void runs.linked(first.served);
    await settle();
    tracked.length = 0;

    await first
      .main()
      ?.services.hostSetup.startValues({ args: [], signals: [] });

    expect(tracked).toEqual(["host.services.hostSetup.startValues"]);
  });

  it("leaves a watch for a tab's end out of main's stall log, since it waits for as long as the tab lives", async () => {
    const main = await freshMain();
    const { runs } = serveRuns(main);
    const first = hostRun(1);
    void runs.linked(first.served);
    await settle();
    tracked.length = 0;

    // No browser is among these services, so the call fails once it is in.
    await first
      .main()
      ?.services.browser.whenTargetDestroyed({ args: ["tab_1"], signals: [] })
      .catch(() => undefined);

    expect(tracked).toEqual([]);
  });

  it("ends what a run's link held once the run ends, or a port to it closes", async () => {
    const main = await freshMain();
    const { closings, runs } = serveRuns(main);
    const first = hostRun(1);
    void runs.linked(first.served);
    await settle();
    expect(closings.map((closed) => closed.aborted)).toEqual([false]);

    runs.ended(1);
    expect(closings.map((closed) => closed.aborted)).toEqual([true]);

    const second = hostRun(2);
    void runs.linked(second.served);
    await settle();
    second.close();
    await settle();
    expect(closings.map((closed) => closed.aborted)).toEqual([true, true]);
  });

  it("gives up on the host where no run links in time after the fork or a run's end", async () => {
    vi.useFakeTimers();
    const main = await freshMain();
    const { HOST_LINK_WAIT_MS } = await import("./workspace-host-process");
    const neverLinked = serveRuns(main);
    vi.advanceTimersByTime(HOST_LINK_WAIT_MS);
    expect(neverLinked.gaveUp).toEqual(["link-timeout"]);

    const { gaveUp, runs } = serveRuns(main);
    vi.advanceTimersByTime(HOST_LINK_WAIT_MS - 1);
    void runs.linked(hostRun(1).served);
    vi.advanceTimersByTime(HOST_LINK_WAIT_MS);
    expect(gaveUp).toEqual([]);

    runs.ended(1);
    vi.advanceTimersByTime(HOST_LINK_WAIT_MS - 1);
    expect(gaveUp).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(gaveUp).toEqual(["link-timeout"]);
  });

  it("waits again for a run to link where the computer slept through the wait", async () => {
    vi.useFakeTimers();
    const main = await freshMain();
    const { HOST_LINK_WAIT_MS } = await import("./workspace-host-process");
    const { gaveUp, sleep } = serveRuns(main);

    sleep();
    vi.advanceTimersByTime(HOST_LINK_WAIT_MS);
    expect(gaveUp).toEqual([]);
    vi.advanceTimersByTime(HOST_LINK_WAIT_MS);
    expect(gaveUp).toEqual(["link-timeout"]);
  });

  it("reports a start that fails with the error the workspace met, and answers no start once the host stopped for good", async () => {
    const main = await freshMain();
    const { captured, runs } = serveRuns(main);
    const first = hostRun(1);
    void runs.linked(first.served);
    const started = runs.startRuns();
    await settle();

    first.answerStart(
      new Error("The workspace did not start", {
        cause: { type: "Error", value: "The chat index could not be read" },
      }),
    );
    await settle();
    expect(captured).toMatchObject([
      {
        cause: { message: "The chat index could not be read" },
        message: "Run 1 of the workspace process did not start",
      },
    ]);
    expect(main.isHostRunStarted()).toBe(false);

    runs.stoppedForGood();
    expect(await started).toBe(false);
  });

  it("waits for the first run of a host started afresh after it stopped for good, and starts it once the upgrades are done again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const main = await freshMain();
    const { HOST_LINK_WAIT_MS } = await import("./workspace-host-process");
    const { gaveUp, runs } = serveRuns(main);
    const first = hostRun(1);
    void runs.linked(first.served);
    void runs.startRuns();
    await settle();
    runs.ended(1);
    runs.stoppedForGood();

    runs.expectRuns();
    const second = hostRun(2);
    void runs.linked(second.served);
    await settle();
    expect(second.told).toEqual([firstBatch]);
    const started = runs.startRuns();
    await settle();
    expect(second.told).toEqual([firstBatch, "start"]);
    second.answerStart();
    expect(await started).toBe(true);

    runs.ended(2);
    runs.stoppedForGood();
    runs.expectRuns();
    vi.advanceTimersByTime(HOST_LINK_WAIT_MS);
    expect(gaveUp).toEqual(["link-timeout"]);
  });

  it("refuses the chats' records and the workspace's stores in main", async () => {
    const main = await freshMain();

    expect(() => main.workspace.chatRecords()).toThrow(
      "Chat records are written and read in the workspace's host process",
    );
    await expect(main.workspace.listApps()).rejects.toThrow(
      "The workspace's places are read in its host process",
    );
  });

  it("answers of the computer's places in main, and of the person's files with the checks main installs", async () => {
    const folder = fs.mkdtempSync(path.join(tmpdir(), "main-files-"));
    folders.push(folder);
    const draft = path.join(folder, "DRAFT.md");
    fs.writeFileSync(draft, "Plan the trip");
    const requestDownload = vi.fn(() => Promise.resolve());
    const main = await freshMain({
      cloudServiceOf: () => "icloud-drive",
      isDataless: (file) => file === draft,
      requestDownload,
    });

    const keys = path.join(homedir(), ".ssh");
    expect(
      main.workspace.systemPlacePaths().find(({ id }) => id === "passwords")
        ?.paths,
    ).toContain(keys);
    expect(main.workspace.isInPasswordsPlace(keys)).toBe(true);
    await expect(main.files.readTextPromptly(draft, 1000)).rejects.toThrow(
      main.files.FileNotAtHand,
    );
    expect(requestDownload).toHaveBeenCalledWith(draft);
  });
});

describe("main asking the host while it answers it", () => {
  const LOOP =
    "Main asked the host for internal.control.bootMigrations.withholdChats while answering its services.hostSetup.startValues";

  /** A run linked to main, whose one call here is answered by `startValues`. */
  async function asked(
    startValues: (
      main: Awaited<ReturnType<typeof freshMain>>,
    ) => Promise<unknown>,
  ) {
    const main = await freshMain();
    const { runs } = serveRuns(main, { startValues: () => startValues(main) });
    const host = hostRun(1);
    void runs.linked(host.served);
    await settle();
    return {
      answer: () =>
        host.main()?.services.hostSetup.startValues({ args: [], signals: [] }),
      told: host.told,
    };
  }

  const ask = (main: Awaited<ReturnType<typeof freshMain>>) =>
    main.hostControl().bootMigrations.withholdChats({ folders: [] });

  it("throws where main waits on it, and is seen where a caller catches that", async () => {
    const waits = await asked(ask);
    await expect(waits.answer()).rejects.toThrow(LOOP);
    expect(hostLoopsSeen.splice(0)).toEqual([LOOP]);

    const catches = await asked((main) => ask(main).catch(() => "caught"));
    expect(await catches.answer()).toMatchObject({ answer: "caught" });
    expect(hostLoopsSeen.splice(0)).toEqual([LOOP]);
    expect(catches.told).toEqual([firstBatch]);
  });

  it("throws where main would wait for the start of the run it is answering", async () => {
    const { answer } = await asked((main) => main.whenHostReady());
    await expect(answer()).rejects.toThrow("for its start");
    expect(hostLoopsSeen.splice(0)).toHaveLength(1);
  });

  it("is free once main has answered", async () => {
    let answered: () => void = () => undefined;
    const afterwards = new Promise<void>((resolve) => {
      answered = resolve;
    });
    const { answer, told } = await asked((main) => {
      void afterwards.then(() => ask(main));
      return Promise.resolve("start values");
    });
    await answer();
    answered();
    await settle();
    expect(told).toEqual([firstBatch, { withhold: [] }]);
  });

  it("is let through for what an exception asks", async () => {
    const { answer, told } = await asked((main) => {
      main.noteHostStarted(1);
      return main.hostClientNow().internal.activity.recordAction({
        action: { did: "removed", kind: "app", name: "Tide" },
      });
    });
    await answer();
    expect(told).toEqual([firstBatch, "action"]);
  });

  it("goes on in a release, reported once for each row and procedure", async () => {
    const { answer, told } = await asked(async (main) => {
      const { app } = await import("electron");
      Reflect.set(app, "isPackaged", true);
      return ask(main);
    });
    await answer();
    await answer();
    expect(told).toEqual([firstBatch, { withhold: [] }, { withhold: [] }]);
    expect(vi.mocked(captureServerException).mock.calls).toEqual([
      [expect.objectContaining({ message: LOOP })],
    ]);
  });
});
