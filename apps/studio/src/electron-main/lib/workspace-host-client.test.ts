import {
  type HostClient,
  type InboxBatch,
  type MainState,
} from "@instrument-org/workspace/electron";
import {
  LinkClosedError,
  overPort,
  serveOnPort,
} from "@instrument-org/workspace/workspace-host-link";
import { os, type } from "@orpc/server";
import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vitest";

const posted: unknown[][] = [];

/**
 * Main's state as main hands it to each run's link. The host here only
 * passes it along, so the tabs alone stand for all of it.
 */
const fullState = {
  tabs: { tabOfChat: {}, tabless: [], windowOfChat: { "chat-a": 1 } },
} satisfies Partial<MainState> as never;

vi.mock(import("@instrument-org/workspace/electron"), async (original) => ({
  inboxBeforeStart: (await original()).inboxBeforeStart,
  WorkspaceNotStartedError: (await original()).WorkspaceNotStartedError,
  hostClientInProcess: (context) => {
    return {
      internal: {
        control: { context },
        inbox: {
          post: (batch: unknown[]) => {
            posted.push(batch);
            return Promise.resolve();
          },
        },
      },
    } as never;
  },
}));

const {
  bindHost,
  hostClient,
  hostControl,
  postToHost,
  whenHostReady,
  WorkspaceNotStartedError,
} = await import("./workspace-host-client");

describe("the workspace host client", () => {
  it("answers the host's control group before the workspace starts, where its context is not read", () => {
    const before = hostControl() as unknown as {
      context: { workspaceConfig: unknown };
    };
    expect(() => before.context.workspaceConfig).toThrow(
      WorkspaceNotStartedError,
    );
  });

  it("holds what main tells the workspace until it starts, then sends it in order, dropping what was a no-op before it", async () => {
    expect(() => hostClient()).toThrow(WorkspaceNotStartedError);
    // Main's state as the mocked host takes it, which never reads it.
    const state = {} as never;

    postToHost({ state, type: "mainState" });
    // Published to no one before the start, so not sent at all.
    postToHost({ type: "accountSignedIn" });
    postToHost({ changed: {}, type: "mainStateChanged" });
    await Promise.resolve();
    postToHost({ state, type: "mainState" });
    await new Promise((resolve) => setImmediate(resolve));
    expect(posted).toEqual([]);

    // The mocked client never reads its context.
    bindHost({ workspaceConfig: {} as never, workspaceRef: {} as never });
    await new Promise((resolve) => setImmediate(resolve));
    expect(posted).toEqual([
      [
        { state, type: "mainState" },
        { changed: {}, type: "mainStateChanged" },
      ],
      [{ state, type: "mainState" }],
    ]);
    postToHost({ type: "accountSignedIn" });
    await new Promise((resolve) => setImmediate(resolve));
    expect(posted.at(-1)).toEqual([{ type: "accountSignedIn" }]);
    expect(hostClient()).toBe(await whenHostReady());
    expect(hostControl()).toBe(hostClient().internal.control);
  });

  it("answers the workspace a start asked for again bound", async () => {
    bindHost({ workspaceConfig: {} as never, workspaceRef: {} as never });
    const first = hostClient();
    bindHost({ workspaceConfig: {} as never, workspaceRef: {} as never });
    expect(hostClient()).not.toBe(first);
    expect(await whenHostReady()).toBe(hostClient());
  });
});

/** Lets messages cross the node ports, and their answers come back. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 10; turn++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

const channels: MessageChannel[] = [];

afterEach(() => {
  vi.useRealTimers();
  for (const channel of channels.splice(0)) {
    channel.port1.close();
  }
});

/**
 * Run `run` of the host process over a node port: what it serves answers
 * with its number, `hold` never answers, and its inbox keeps each batch.
 */
function hostRun(run: number) {
  const channel = new MessageChannel();
  channels.push(channel);
  const batches: InboxBatch[] = [];
  let failPosts = 0;
  serveOnPort(
    {
      internal: {
        chats: { listProjects: os.handler(() => `run ${run}`) },
        control: {
          bootMigrations: {
            withholdChats: os.handler(() => `run ${run}`),
          },
        },
        inbox: {
          post: os.input(type<InboxBatch>()).handler(({ input }) => {
            batches.push(input);
            if (failPosts > 0) {
              failPosts -= 1;
              throw new Error("The post did not arrive");
            }
          }),
        },
        tray: { liveChatList: os.handler(() => new Promise(() => undefined)) },
      },
    },
    channel.port1,
    {},
  );
  const { client, closed } = overPort<HostClient>(channel.port2);
  return {
    batches,
    bind: { client, closed, run, state: fullState },
    end: () => {
      channel.port1.close();
    },
    failNextPost: () => {
      failPosts += 1;
    },
  };
}

/** The client afresh, and the runs' events beside it. */
async function freshClient() {
  vi.resetModules();
  const client = await import("./workspace-host-client");
  const runs = await import("./workspace-host-runs");
  return { ...client, ...runs };
}

/** The client afresh, reaching the workspace in its host process. */
async function inHostProcess() {
  const fresh = await freshClient();
  fresh.reachHostProcess();
  return fresh;
}

describe("main's link to each run of the host process", () => {
  it("sends each run first the full state, then what the workspace keeps in memory, then what waited for a run", async () => {
    const host = await inHostProcess();

    host.postToHost({ at: 10, connected: false, type: "noteConnection" });
    host.postToHost({ at: 15, connected: false, type: "noteConnection" });
    host.postToHost({ at: 20, connected: true, type: "noteConnection" });
    host.postToHost({ front: true, type: "setWorkspaceInFront" });
    host.postToHost({ document: { apps: 1 }, type: "applyServedAppCatalog" });
    // The full state at the run's link has these.
    host.postToHost({ changed: {}, type: "mainStateChanged" });
    // Published to no one before the start, so not sent at all.
    host.postToHost({ type: "accountSignedIn" });
    host.postToHost({ path: "/runtime/bin", type: "programSearchPath" });
    await settle();

    const first = hostRun(1);
    void host.bindHostRun(first.bind);
    await settle();
    const toldAgain = [
      { front: true, type: "setWorkspaceInFront" },
      { at: 10, connected: false, type: "noteConnection" },
      { at: 20, connected: true, type: "noteConnection" },
      { document: { apps: 1 }, type: "applyServedAppCatalog" },
    ];
    expect(first.batches).toEqual([
      {
        messages: [
          { state: fullState, type: "mainState" },
          ...toldAgain,
          { path: "/runtime/bin", type: "programSearchPath" },
        ],
        seq: 1,
      },
    ]);

    host.postToHost({ at: 30, connected: false, type: "noteConnection" });
    await settle();
    first.end();
    await settle();
    // Told while no run is linked: the next run's first batch has it.
    host.postToHost({ front: false, type: "setWorkspaceInFront" });

    const second = hostRun(2);
    void host.bindHostRun(second.bind);
    await settle();
    expect(second.batches).toEqual([
      {
        messages: [
          { state: fullState, type: "mainState" },
          { front: false, type: "setWorkspaceInFront" },
          ...toldAgain.slice(1, 3),
          { at: 30, connected: false, type: "noteConnection" },
          ...toldAgain.slice(3),
        ],
        seq: 1,
      },
    ]);
  });

  it("reaches a run's control group once it links, and its workspace once it has started", async () => {
    const host = await inHostProcess();

    expect(() => host.hostClient()).toThrow(host.WorkspaceNotStartedError);
    const migrating = host.hostControl().bootMigrations.withholdChats({
      folders: [],
    });
    let ready: HostClient | undefined;
    void host.whenHostReady().then((client) => {
      ready = client;
    });

    const first = hostRun(1);
    void host.bindHostRun(first.bind);
    expect(await migrating).toBe("run 1");
    // Linked but not started: the workspace is not there yet.
    expect(() => host.hostClient()).toThrow(host.WorkspaceNotStartedError);
    await settle();
    expect(ready).toBe(undefined);

    host.noteHostStarted(1);
    await settle();
    expect(await ready?.internal.chats.listProjects()).toBe("run 1");
    expect(await host.hostClient().internal.chats.listProjects()).toBe("run 1");
  });

  it("holds a call made between runs for the next, and starts waiting for it as a run ends", async () => {
    const host = await inHostProcess();
    const first = hostRun(1);
    void host.bindHostRun(first.bind);
    host.noteHostStarted(1);
    expect(
      await (await host.whenHostReady()).internal.chats.listProjects(),
    ).toBe("run 1");
    const held = host.hostClient().internal.tray.liveChatList();

    // The run ended: its process is gone before its port has closed.
    host.emitHostEnd({ pid: 1, reason: "crashed", run: 1 });
    let ready: HostClient | undefined;
    void host.whenHostReady().then((client) => {
      ready = client;
    });
    let answered: unknown;
    void host
      .hostClient()
      .internal.chats.listProjects()
      .then((answer) => {
        answered = answer;
      });
    first.end();
    await expect(held).rejects.toBeInstanceOf(LinkClosedError);

    const second = hostRun(2);
    void host.bindHostRun(second.bind);
    await settle();
    expect(answered).toBe(undefined);
    expect(ready).toBe(undefined);
    host.noteHostStarted(2);
    await settle();
    expect(answered).toBe("run 2");
    expect(await ready?.internal.chats.listProjects()).toBe("run 2");
  });

  it("fails a call made between runs once no run has started in time", async () => {
    const host = await inHostProcess();
    const first = hostRun(1);
    void host.bindHostRun(first.bind);
    host.noteHostStarted(1);
    first.end();
    await settle();

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const call = host.hostClient().internal.chats.listProjects();
    vi.advanceTimersByTime(host.HOST_RUN_WAIT_MS - 1);
    await settle();
    let failed = false;
    void call.catch(() => {
      failed = true;
    });
    await settle();
    expect(failed).toBe(false);
    vi.advanceTimersByTime(1);
    await expect(call).rejects.toBeInstanceOf(host.WorkspaceNotStartedError);
  });

  it("fails a call made between runs at once once no run follows, and one waiting already", async () => {
    const host = await inHostProcess();
    const first = hostRun(1);
    void host.bindHostRun(first.bind);
    host.noteHostStarted(1);
    first.end();
    await settle();
    const waiting = host.hostClient().internal.chats.listProjects();
    const linking = host.hostControl().bootMigrations.withholdChats({
      folders: [],
    });

    host.emitHostStoppedForGood();
    await expect(waiting).rejects.toBeInstanceOf(host.WorkspaceNotStartedError);
    await expect(linking).rejects.toBeInstanceOf(host.WorkspaceNotStartedError);
    await expect(
      host.hostClient().internal.chats.listProjects(),
    ).rejects.toBeInstanceOf(host.WorkspaceNotStartedError);
  });

  it("fails a call waiting for a run once the quit stops main reaching the host", async () => {
    const host = await inHostProcess();
    const first = hostRun(1);
    void host.bindHostRun(first.bind);
    host.noteHostStarted(1);
    first.end();
    await settle();
    let failed: unknown;
    host
      .hostClient()
      .internal.chats.listProjects()
      .catch((error: unknown) => {
        failed = error;
      });
    await settle();
    expect(failed).toBe(undefined);

    host.stopHost();
    await settle();
    expect(failed).toBeInstanceOf(host.WorkspaceNotStartedError);
    await expect(
      host.hostControl().bootMigrations.withholdChats({ folders: [] }),
    ).rejects.toBeInstanceOf(host.WorkspaceNotStartedError);
  });

  it("fails a call that does not wait for the next run at once between runs", async () => {
    const host = await inHostProcess();
    expect(() => host.hostClientNow()).toThrow(host.WorkspaceNotStartedError);
    const first = hostRun(1);
    void host.bindHostRun(first.bind);
    host.noteHostStarted(1);
    expect(await host.hostClientNow().internal.chats.listProjects()).toBe(
      "run 1",
    );

    first.end();
    await settle();
    expect(() => host.hostClientNow()).toThrow(host.WorkspaceNotStartedError);
  });

  it("tells a call no workspace answered apart from one that failed", async () => {
    const host = await inHostProcess();
    // The link's own, as the client loaded it afresh.
    const link = await import("@instrument-org/workspace/workspace-host-link");

    expect(
      host.isWorkspaceNotStarted(new host.WorkspaceNotStartedError()),
    ).toBe(true);
    expect(host.isWorkspaceNotStarted(new link.LinkClosedError())).toBe(true);
    expect(host.isWorkspaceNotStarted(new Error("The search failed"))).toBe(
      false,
    );
  });

  it("numbers each run's batches from 1, a tick's messages in one, and stamps answers with the last", async () => {
    const host = await inHostProcess();
    const first = hostRun(1);
    void host.bindHostRun(first.bind);
    expect(host.postedInboxSeq(1)).toBe(1);

    // A started run alone takes what a run drops before its start.
    host.postToHost({ type: "accountSignedIn" });
    host.postToHost({ front: true, type: "setWorkspaceInFront" });
    await settle();
    host.noteHostStarted(1);
    host.postToHost({ type: "accountSignedIn" });
    host.postToHost({ front: false, type: "setWorkspaceInFront" });
    expect(host.postedInboxSeq(1)).toBe(3);
    expect(host.postedInboxSeq(2)).toBe(0);
    await settle();
    expect(first.batches.slice(1)).toEqual([
      { messages: [{ front: true, type: "setWorkspaceInFront" }], seq: 2 },
      {
        messages: [
          { type: "accountSignedIn" },
          { front: false, type: "setWorkspaceInFront" },
        ],
        seq: 3,
      },
    ]);
  });

  it("sends what was told before main used the host process to the first run that starts, in its own numbered batch", async () => {
    const host = await freshClient();
    host.postToHost({ path: "/runtime/bin", type: "programSearchPath" });
    host.postToHost({ at: 10, connected: false, type: "noteConnection" });
    await settle();
    host.reachHostProcess();

    const first = hostRun(1);
    void host.bindHostRun(first.bind);
    host.noteHostStarted(1);
    await settle();
    expect(first.batches).toEqual([
      {
        messages: [
          { state: fullState, type: "mainState" },
          { at: 10, connected: false, type: "noteConnection" },
        ],
        seq: 1,
      },
      {
        messages: [{ path: "/runtime/bin", type: "programSearchPath" }],
        seq: 2,
      },
    ]);
  });

  it("posts a batch's number again with nothing in it where posting it failed", async () => {
    const host = await inHostProcess();
    const first = hostRun(1);
    void host.bindHostRun(first.bind);
    host.noteHostStarted(1);
    await settle();

    first.failNextPost();
    host.postToHost({ front: true, type: "setWorkspaceInFront" });
    await settle();
    expect(first.batches.slice(1)).toEqual([
      { messages: [{ front: true, type: "setWorkspaceInFront" }], seq: 2 },
      { messages: [], seq: 2 },
    ]);
  });
});
