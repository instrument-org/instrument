import {
  LinkClosedError,
  overPort,
  serveOnPort,
} from "@instrument-org/workspace/workspace-host-link";
import { BrowserTargetIdSchema } from "@instrument-org/workspace/browser-target-id";
import {
  INBOX,
  type InboxMessage,
  type InboxMessageOf,
  type HostClient,
  type InboxBatch,
  type MainState,
} from "@instrument-org/workspace/workspace-host-protocol";
import { os, type } from "@orpc/server";
import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Main's state as main hands it to each run's link. The host here only
 * passes it along, so the tabs alone stand for all of it.
 */
const fullState = {
  tabs: { tabless: [] },
} satisfies Partial<MainState> as never;

// Only what the client reads of the package, loaded once, here, where no
// test's time counts it: a mocked module is kept across `vi.resetModules`.
vi.mock("@instrument-org/workspace/workspace-host-main", async (original) => {
  const { rowBeingAnswered, WorkspaceNotStartedError } =
    await original<
      typeof import("@instrument-org/workspace/workspace-host-main")
    >();
  return { rowBeingAnswered, WorkspaceNotStartedError };
});
// By name, so knip still reads which of the package's names this file uses.
const { WorkspaceNotStartedError: _loaded } =
  await import("@instrument-org/workspace/workspace-host-main");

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
        inbox: {
          post: os.input(type<InboxBatch>()).handler(({ input }) => {
            batches.push(input);
            if (failPosts > 0) {
              failPosts -= 1;
              throw new Error("The post did not arrive");
            }
          }),
        },
        tray: { view: os.handler(() => new Promise(() => undefined)) },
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
  const telling = await import("./tell-host");
  const runs = await import("./workspace-host-runs");
  return { ...client, ...telling, ...runs };
}

const page = BrowserTargetIdSchema.parse("tab_01ARZ3NDEKTSV4RRFFQ69G5FAV");

/** One of each message main tells the host. */
const ONE_OF_EACH = {
  accountSignedIn: { type: "accountSignedIn" },
  applyServedAppCatalog: { document: {}, type: "applyServedAppCatalog" },
  applyServedModelSettings: { document: {}, type: "applyServedModelSettings" },
  lookAgainAtBundledMacApps: { type: "lookAgainAtBundledMacApps" },
  mainState: { state: fullState, type: "mainState" },
  mainStateChanged: { changed: {}, type: "mainStateChanged" },
  noteConnection: { at: 1, connected: false, type: "noteConnection" },
  notePageDownload: {
    from: page,
    id: "download",
    path: "/downloads/a.pdf",
    state: "running",
    type: "notePageDownload",
  },
  notePageFollowedLink: {
    from: page,
    opened: true,
    type: "notePageFollowedLink",
    url: "instrument://settings/apps",
  },
  notePageKept: {
    // Ids the client only passes along.
    ...({
      by: { chatId: "chat-a", sessionId: "session" },
      tabId: "tab",
    } as unknown as Pick<InboxMessageOf<"notePageKept">, "by" | "tabId">),
    type: "notePageKept",
  },
  notePageOpenedTab: {
    from: page,
    tabId: "tab",
    type: "notePageOpenedTab",
    url: "https://example.com",
  },
  notePageRefusedPicker: {
    from: page,
    picker: "file",
    type: "notePageRefusedPicker",
  },
  notePersonUsedTab: { targetId: page, type: "notePersonUsedTab" },
  programSearchPath: { path: "/runtime/bin", type: "programSearchPath" },
  scheduledChatsResume: { type: "scheduledChatsResume" },
  setWorkspaceInFront: { front: true, type: "setWorkspaceInFront" },
  videoProviderConnected: { type: "videoProviderConnected" },
} satisfies { [Type in InboxMessage["type"]]: InboxMessageOf<Type> };

describe("main's link to each run of the host process", () => {
  it("sends each run first the full state, then what the workspace keeps in memory, then what waited for a run", async () => {
    const host = await freshClient();

    host.postToHost({ at: 10, connected: false, type: "noteConnection" });
    host.postToHost({ at: 15, connected: false, type: "noteConnection" });
    host.postToHost({ at: 20, connected: true, type: "noteConnection" });
    host.postToHost({ front: true, type: "setWorkspaceInFront" });
    host.postToHost({ document: { apps: 1 }, type: "applyServedAppCatalog" });
    host.postToHost({
      document: { connections: {} },
      type: "applyServedModelSettings",
    });
    // The full state at the run's link has these.
    host.postToHost({ changed: {}, type: "mainStateChanged" });
    // Nothing the run lacks without it, so not sent at all.
    host.postToHost({ type: "scheduledChatsResume" });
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
      { document: { connections: {} }, type: "applyServedModelSettings" },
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

  it("tells a later run what INBOX marks as opening or told again in each run's first batch, and nothing else", async () => {
    const host = await freshClient();
    const first = hostRun(1);
    void host.bindHostRun(first.bind);
    await settle();
    host.noteHostStarted(1);
    for (const message of Object.values(ONE_OF_EACH)) {
      host.postToHost(message);
    }
    await settle();
    first.end();
    await settle();

    const second = hostRun(2);
    void host.bindHostRun(second.bind);
    await settle();
    const firstBatch = second.batches[0]?.messages.map(
      (message) => message.type,
    );
    expect(new Set(firstBatch)).toEqual(
      new Set(
        Object.entries(INBOX).flatMap(([messageType, { eachRun }]) =>
          eachRun === "first" || eachRun === "again" ? [messageType] : [],
        ),
      ),
    );
  });

  it("reaches a run once it has started, not once it links", async () => {
    const host = await freshClient();

    expect(() => host.hostClient()).toThrow(host.WorkspaceNotStartedError);
    let ready: HostClient | undefined;
    void host.whenHostReady().then(({ client }) => {
      ready = client;
    });

    const first = hostRun(1);
    void host.bindHostRun(first.bind);
    await settle();
    // Linked but not started: the workspace is not there yet.
    expect(() => host.hostClient()).toThrow(host.WorkspaceNotStartedError);
    expect(ready).toBe(undefined);

    host.noteHostStarted(1);
    await settle();
    expect(await ready?.internal.chats.listProjects()).toBe("run 1");
    expect(await host.hostClient().internal.chats.listProjects()).toBe("run 1");
  });

  it("holds a call made once the host is forked for its first start, however long that start takes", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const host = await freshClient();
    host.expectHostRuns();
    let answered: unknown;
    void host
      .hostClient()
      .internal.chats.listProjects()
      .then((answer) => {
        answered = answer;
      });

    const first = hostRun(1);
    void host.bindHostRun(first.bind);
    // A large workspace's first start, longer than a call between runs waits.
    await vi.advanceTimersByTimeAsync(host.HOST_RUN_WAIT_MS * 2);
    expect(answered).toBe(undefined);
    host.noteHostStarted(1);
    await settle();
    expect(answered).toBe("run 1");
  });

  it("holds a call made between runs for the next, and starts waiting for it as a run ends", async () => {
    const host = await freshClient();
    const first = hostRun(1);
    void host.bindHostRun(first.bind);
    host.noteHostStarted(1);
    expect(
      await (await host.whenHostReady()).client.internal.chats.listProjects(),
    ).toBe("run 1");
    const held = host.hostClient().internal.tray.view();

    // The run ended: its process is gone before its port has closed.
    host.emitHostEnd({ pid: 1, reason: "crashed", run: 1 });
    let ready: HostClient | undefined;
    void host.whenHostReady().then(({ client }) => {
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

  it("holds a call made between runs through the supervisor's longest wait before a restart", async () => {
    const host = await freshClient();
    const { LONGEST_RESTART_DELAY_MS } =
      await import("./workspace-host-supervisor");
    const first = hostRun(1);
    void host.bindHostRun(first.bind);
    host.noteHostStarted(1);
    first.end();
    await settle();

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const call = host.hostClient().internal.chats.listProjects();
    vi.advanceTimersByTime(LONGEST_RESTART_DELAY_MS + 1000);
    const second = hostRun(2);
    void host.bindHostRun(second.bind);
    host.noteHostStarted(2);

    await expect(call).resolves.toBe("run 2");
  });

  it("fails a call made between runs once no run has started in time", async () => {
    const host = await freshClient();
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
    const host = await freshClient();
    const first = hostRun(1);
    void host.bindHostRun(first.bind);
    host.noteHostStarted(1);
    first.end();
    await settle();
    const waiting = host.hostClient().internal.chats.listProjects();

    host.emitHostStoppedForGood();
    await expect(waiting).rejects.toBeInstanceOf(host.WorkspaceNotStartedError);
    await expect(
      host.hostClient().internal.chats.listProjects(),
    ).rejects.toBeInstanceOf(host.WorkspaceNotStartedError);
  });

  it("holds calls for the next run again once the host is forked afresh after it stopped for good", async () => {
    const host = await freshClient();
    host.expectHostRuns();
    host.emitHostStoppedForGood();
    await expect(
      host.hostClient().internal.chats.listProjects(),
    ).rejects.toBeInstanceOf(host.WorkspaceNotStartedError);

    host.expectHostRuns();
    const call = host.hostClient().internal.chats.listProjects();
    const second = hostRun(2);
    void host.bindHostRun(second.bind);
    host.noteHostStarted(2);
    await expect(call).resolves.toBe("run 2");
  });

  it("fails a call waiting for a run once the quit stops main reaching the host", async () => {
    const host = await freshClient();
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
      host.hostClient().internal.chats.listProjects(),
    ).rejects.toBeInstanceOf(host.WorkspaceNotStartedError);
  });

  it("fails a call that does not wait for the next run at once between runs", async () => {
    const host = await freshClient();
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

  it("makes a call again on the next run where its run ended under it, and only then", async () => {
    const host = await freshClient();
    const link = await import("@instrument-org/workspace/workspace-host-link");
    const made: string[] = [];
    const failing = (first: Error) => () => {
      made.push("call");
      return made.length === 1
        ? Promise.reject(first)
        : Promise.resolve("run 2");
    };

    await expect(
      host.againOnNextRun(failing(new link.LinkClosedError())),
    ).resolves.toBe("run 2");
    expect(made).toEqual(["call", "call"]);
    made.length = 0;
    await expect(
      host.againOnNextRun(failing(new Error("The step failed"))),
    ).rejects.toThrow("The step failed");
    expect(made).toEqual(["call"]);
  });

  it("tells a call no workspace answered apart from one that failed", async () => {
    const host = await freshClient();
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
    const host = await freshClient();
    const first = hostRun(1);
    void host.bindHostRun(first.bind);
    expect(host.postedInboxSeq(1)).toBe(1);

    // A started run alone takes what a run drops before its start.
    host.postToHost({ type: "scheduledChatsResume" });
    host.postToHost({ front: true, type: "setWorkspaceInFront" });
    await settle();
    host.noteHostStarted(1);
    host.postToHost({ type: "scheduledChatsResume" });
    host.postToHost({ front: false, type: "setWorkspaceInFront" });
    expect(host.postedInboxSeq(1)).toBe(3);
    expect(host.postedInboxSeq(2)).toBe(0);
    await settle();
    expect(first.batches.slice(1)).toEqual([
      { messages: [{ front: true, type: "setWorkspaceInFront" }], seq: 2 },
      {
        messages: [
          { type: "scheduledChatsResume" },
          { front: false, type: "setWorkspaceInFront" },
        ],
        seq: 3,
      },
    ]);
  });

  it("keeps what is told between two runs until the next has started", async () => {
    const host = await freshClient();
    const first = hostRun(1);
    void host.bindHostRun(first.bind);
    host.noteHostStarted(1);
    first.end();
    await settle();
    host.postToHost(ONE_OF_EACH.accountSignedIn);
    host.postToHost(ONE_OF_EACH.notePersonUsedTab);
    host.postToHost(ONE_OF_EACH.notePersonUsedTab);

    const second = hostRun(2);
    void host.bindHostRun(second.bind);
    host.postToHost(ONE_OF_EACH.notePageOpenedTab);
    host.postToHost(ONE_OF_EACH.notePageDownload);
    await settle();
    // Linked and not started: nothing in the run listens yet.
    expect(second.batches).toHaveLength(1);

    host.noteHostStarted(2);
    await settle();
    expect(second.batches.slice(1)).toEqual([
      {
        messages: [
          ONE_OF_EACH.accountSignedIn,
          ONE_OF_EACH.notePersonUsedTab,
          ONE_OF_EACH.notePageOpenedTab,
          ONE_OF_EACH.notePageDownload,
        ],
        seq: 2,
      },
    ]);
  });

  it("tells the next run what one ended without answering", async () => {
    const host = await freshClient();
    const first = hostRun(1);
    void host.bindHostRun(first.bind);
    host.noteHostStarted(1);
    await settle();
    host.postToHost(ONE_OF_EACH.accountSignedIn);
    host.postToHost(ONE_OF_EACH.scheduledChatsResume);
    first.end();
    await settle();

    const second = hostRun(2);
    void host.bindHostRun(second.bind);
    host.noteHostStarted(2);
    await settle();
    expect(second.batches.slice(1)).toEqual([
      { messages: [ONE_OF_EACH.accountSignedIn], seq: 2 },
    ]);
  });

  it("posts a batch's number again with nothing in it where posting it failed", async () => {
    const host = await freshClient();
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
