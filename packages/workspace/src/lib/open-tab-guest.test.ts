import { os } from "@orpc/server";
import { MessageChannel } from "node:worker_threads";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { type WorkspaceRPCContext } from "../rpc/base";
import {
  type BrowserConfig,
  type BrowserTarget,
  type BrowserTargetId,
  browserTargetOf,
  VisitIdSchema,
} from "../types";
import { BLANK_PAGE_URL, restoreLastPage } from "./browser-state";
import { createTabGuestTarget, sendTabGuest } from "./open-tab-guest";
import { awaitInboxSeq, stampInboxSeq } from "./workspace-host/inbox-barrier";
import { inbox } from "./workspace-host/internal/inbox";
import {
  type LinkInterceptor,
  overPort,
  serveOnPort,
} from "./workspace-host/link";
import { getWorkspaceConfig, setWorkspaceConfig } from "./workspace-config";
import { type InboxBatch } from "./workspace-host/protocol";

const targetId = browserTargetOf(
  VisitIdSchema.parse("tab_01M3G55N35541T2M6SWPS72GMF"),
);
const keptPage = "https://example.com/kept";

/**
 * Main's browser as far as opening a tab's guest goes: the first
 * `createTarget` of a target makes its entry, taking the history kept for
 * it, and every later one waits on the same attach, as the browser-view
 * manager's does. A guest that took a kept history stands on its page; any
 * other on the blank one.
 */
function browserOfMain() {
  const kept = new Map([[targetId, keptPage]]);
  const entries = new Map<
    BrowserTargetId,
    {
      attach: Promise<void>;
      attached: () => void;
      host?: { webContentsId: number };
      restoreUrl?: string;
      url: string;
    }
  >();
  const created: unknown[][] = [];
  const loads: string[] = [];
  const browser: BrowserConfig = {
    ...getWorkspaceConfig().browser,
    createTarget: (target, partitionDir, host, restoreUrl) => {
      created.push([target, partitionDir, host, restoreUrl]);
      const existing = entries.get(target);
      if (existing) {
        return existing.attach;
      }
      const returnTo = restoreUrl === undefined ? undefined : kept.get(target);
      kept.delete(target);
      let attached = () => undefined as void;
      const attach = new Promise<void>((resolve) => {
        attached = resolve;
      });
      entries.set(target, {
        attach,
        attached,
        ...(host === undefined ? {} : { host }),
        ...(restoreUrl === undefined ? {} : { restoreUrl }),
        url: returnTo ?? BLANK_PAGE_URL,
      });
      return attach;
    },
    getTargetMeta: (target) =>
      entries.has(target) ? { partitionDir: sessionDir } : null,
    listTargets: () =>
      Promise.resolve(
        [...entries].map(
          ([id, { url }]): BrowserTarget => ({
            id,
            title: "",
            type: "page",
            url,
          }),
        ),
      ),
    // A navigate answers as it commits, which `commitLoads` does.
    loadPage: (target, url) => {
      loads.push(url);
      return new Promise((resolve) => {
        committing.push(() => {
          const entry = entries.get(target);
          if (entry) {
            entry.url = url;
          }
          resolve();
        });
      });
    },
  };
  const committing: (() => void)[] = [];
  const commitLoads = () => {
    for (const commit of committing.splice(0)) {
      commit();
    }
  };
  return { browser, commitLoads, created, entries, loads };
}

let sessionDir: ReturnType<typeof getWorkspaceConfig>["workspaceMachineDir"];
let main: ReturnType<typeof browserOfMain>;
const configBefore = getWorkspaceConfig();

beforeEach(() => {
  sessionDir = configBefore.workspaceMachineDir;
  main = browserOfMain();
  setWorkspaceConfig({ ...configBefore, browser: main.browser });
});

afterEach(() => {
  setWorkspaceConfig(configBefore);
});

describe("sendTabGuest", () => {
  it("registers the guest main made at once and sends it to its page without making it again; a restore beside it stands aside", async () => {
    void createTabGuestTarget(
      { targetId, url: "https://example.com/asked" },
      { browser: main.browser, sessionDir },
    );
    main.entries.get(targetId)?.attached();
    const registered: BrowserTargetId[] = [];

    const sent = sendTabGuest(
      { targetId, url: "https://example.com/asked" },
      {
        browser: main.browser,
        captureException: (error) => {
          throw error;
        },
        register: (target) => registered.push(target),
      },
    );
    expect(registered).toEqual([targetId]);
    // A window drawing the tab sends a restore of it while the page is on
    // its way, which reads the targets before the navigate commits.
    const restored = restoreLastPage({
      fallbackUrl: "https://example.com/remembered",
      targetId,
    });
    await new Promise(setImmediate);
    main.commitLoads();
    await sent;

    expect((await restored).isOk()).toBe(true);
    expect(main.created).toHaveLength(1);
    expect(main.loads).toEqual(["https://example.com/asked"]);
  });
});

/** The host's context, over the workspace config this test set: what the host's part registers goes to `registered`. */
function hostContext(registered: BrowserTargetId[]): WorkspaceRPCContext {
  const sent = (event: {
    type: string;
    value: { targetId: BrowserTargetId };
  }) => {
    if (event.type === "registerBrowserTarget") {
      registered.push(event.value.targetId);
    }
  };
  return {
    workspaceConfig: {
      ...getWorkspaceConfig(),
      captureException: (error: unknown) => {
        throw error;
      },
    },
    // Only `send` is used, by the host's part of opening the guest.
    workspaceRef: {
      send: sent,
    } as unknown as WorkspaceRPCContext["workspaceRef"],
  };
}

const channels: MessageChannel[] = [];

afterEach(() => {
  for (const made of channels.splice(0)) {
    made.port1.close();
  }
});

function channel(): MessageChannel {
  const made = new MessageChannel();
  channels.push(made);
  return made;
}

describe("a let-go tab an agent brings back, with the workspace in its host process", () => {
  it("finds the guest main made with its window and kept history, and the host's part applied, once the agent's createTarget answers", async () => {
    const registered: BrowserTargetId[] = [];
    const toHost = channel();
    serveOnPort({ inbox }, toHost.port1, hostContext(registered));
    const host = overPort<{
      inbox: { post: (batch: InboxBatch) => Promise<void> };
    }>(toHost.port2).client;

    // Main numbers the batch telling the host of the guest as the guest
    // attaches, and the test holds its post until the agent's own
    // createTarget answer has reached the host: the order the ports leave
    // it in at worst.
    let seq = 0;
    let post: () => void = () => undefined;
    const posted: Promise<void>[] = [];
    const window = { webContentsId: 7 };
    const toMain = channel();
    serveOnPort(
      {
        // Main serving the agent's ask to bring the tab back, as
        // `answerInMain` does: the guest is asked for before the answer.
        answerTabAsk: os.handler(() => {
          void createTabGuestTarget(
            { host: window, restoreUrl: keptPage, targetId },
            { browser: main.browser, sessionDir },
          ).then(() => {
            seq += 1;
            const batch: InboxBatch = {
              messages: [
                { restoreUrl: keptPage, targetId, type: "openTabGuest" },
              ],
              seq,
            };
            post = () => {
              post = () => undefined;
              posted.push(host.inbox.post(batch));
            };
          });
          return { targetId };
        }),
        createTarget: os.handler(() =>
          main.browser.createTarget(targetId, sessionDir),
        ),
      },
      toMain.port1,
      {},
      { interceptors: [stampInboxSeq(() => seq)] },
    );
    const arrived: LinkInterceptor = async ({ next }) => {
      const output = await next();
      post();
      return output;
    };
    const agent = overPort<{
      answerTabAsk: () => Promise<{ targetId: BrowserTargetId }>;
      createTarget: () => Promise<void>;
    }>(toMain.port2, { interceptors: [awaitInboxSeq, arrived] }).client;

    await agent.answerTabAsk();
    const broughtBack = agent.createTarget();
    main.entries.get(targetId)?.attached();
    await broughtBack;

    expect(registered).toEqual([targetId]);
    expect(main.created).toEqual([
      [targetId, sessionDir, window, keptPage],
      [targetId, sessionDir, undefined, undefined],
    ]);
    await Promise.all(posted);
    // The host's restore, which the batch started, reads the targets and
    // finds the guest on its kept page.
    await new Promise(setImmediate);
    const [target] = await main.browser.listTargets();
    expect(target?.url).toBe(keptPage);
    expect(main.loads).toEqual([]);
  });
});
