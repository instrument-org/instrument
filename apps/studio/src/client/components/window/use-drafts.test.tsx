import { type WindowTabs } from "@/shared/window/tab-model";
import { type WindowTab } from "@/shared/window/window-tab";
import { makeNewChatDraftAtom } from "@/client/drafts/new-chat-box";
import {
  applyDraftOpsAtom,
  draftsAtom,
  updateDraftAtom,
} from "@/client/drafts/store";
import { LinkClosedError } from "@/client/rpc/host-link";
import { renderWithProviders } from "@/tests/render";
import { AIGatewayModelURI } from "@instrument-org/ai-gateway/schemas";
import { type ChatId, ChatIdSchema } from "@instrument-org/workspace/client";
import { act, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { type DraftSend, useDrafts } from "./use-drafts";
import { chatHref, newChatHref } from "@/shared/window/window-href";

const calls = vi.hoisted(() => ({
  chat: "2026-11-13-sent-at-once",
  create: vi.fn((_message: unknown) => Promise.resolve({})),
  ensure: vi.fn((): Promise<void> => Promise.resolve()),
  listed: vi.fn((_input: unknown) => Promise.resolve([] as unknown[])),
  router: true,
  discard: vi.fn((_input: unknown) => Promise.resolve({})),
  dismiss: vi.fn((_input: unknown) => Promise.resolve({})),
  turn: vi.fn<(href: string) => void>(),
  warn: vi.fn(),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    workspace: {
      chats: {
        ensure: {
          call: async () => {
            await calls.ensure();
            return { id: calls.chat };
          },
        },
        session: { queryKey: () => ["session"] },
        discard: { call: calls.discard },
      },
      dismissals: {
        set: { mutationOptions: () => ({ mutationFn: calls.dismiss }) },
      },
      message: {
        create: { mutationOptions: () => ({ mutationFn: calls.create }) },
        list: { call: calls.listed },
      },
    },
  }),
}));

vi.mock("./window-tabs", async (original) => {
  const { atom } = await import("jotai");
  // The new chat's tab, in a group in Garden's well.
  const tabs: WindowTabs = {
    activeByGroup: {},
    groups: { "group:1": { project: "garden" } },
    tabs: [{ group: "group:1", href: "/chats", id: "new", kind: "screen" }],
  };
  return {
    ...(await original<typeof import("./window-tabs")>()),
    windowTabsAtom: atom(tabs),
  };
});

vi.mock("@/client/lib/group-tab-router-registry", () => ({
  getGroupTabRouter: () =>
    calls.router
      ? { history: { location: { href: "/chats" }, replace: calls.turn } }
      : undefined,
}));

vi.mock("@/client/lib/logger", () => ({
  logger: { debug: vi.fn(), error: vi.fn(), warn: calls.warn },
}));

const MODEL = AIGatewayModelURI.Schema.parse(
  "instrument/auto?provider=instrument&providerConfigId=instrument",
);

/** A new chat's tab before its first words settle: its address names no draft. */
const TAB: WindowTab = {
  group: "group:1",
  href: newChatHref(),
  id: "new",
  kind: "screen",
};

function Drafts({
  onDrafts,
  openDraftInChat = () => undefined,
}: {
  onDrafts: (drafts: ReturnType<typeof useDrafts>) => void;
  openDraftInChat?: (id: string) => void;
}) {
  onDrafts(
    useDrafts({
      browser: null,
      chatTitles: new Map(),
      draftContext: () => Promise.resolve(undefined),
      folders: {},
      isOpen: true,
      openDraftInChat,
      projects: [],
      saveDefaultModelURI: () => undefined,
      windowTabs: { allTabs: [TAB], replace: () => undefined },
    }),
  );
  return null;
}

describe("starting a chat from a new chat's tab", () => {
  // Enter pressed right after the last key: the draft is made in the same
  // press that sends it, so the tab's address is still the empty new chat's.
  it("turns the tab into the chat when the words are sent at once after typing", async () => {
    let drafts: ReturnType<typeof useDrafts> | undefined;
    const { store } = renderWithProviders(
      <Drafts
        onDrafts={(current) => {
          drafts = current;
        }}
      />,
    );
    const id = store.set(makeNewChatDraftAtom, {
      tabId: TAB.id,
      words: "Plan the trip",
    });
    drafts?.startChat(id, { modelURI: MODEL, prompt: "Plan the trip" }, TAB.id);

    await waitFor(() => {
      expect(calls.create).toHaveBeenCalled();
    });
    expect(calls.turn).toHaveBeenCalledWith(
      chatHref(ChatIdSchema.parse(calls.chat)),
    );
  });
});

describe("a chat whose send waits on a file taken off", () => {
  it.each([
    ["writes its message once the file has gone", true],
    ["writes none, and is the draft again, where the file could not go", false],
  ])("%s", async (_case, goes) => {
    calls.create.mockClear();
    calls.turn.mockClear();
    let drafts: ReturnType<typeof useDrafts> | undefined;
    const { store } = renderWithProviders(
      <Drafts
        onDrafts={(current) => {
          drafts = current;
        }}
      />,
    );
    const id = store.set(makeNewChatDraftAtom, { tabId: TAB.id, words: "Hi" });
    let resolve = () => {};
    let reject = (_error: Error) => {};
    const ready = new Promise<void>((went, stayed) => {
      resolve = went;
      reject = stayed;
    });
    drafts?.startChat(id, { modelURI: MODEL, prompt: "Hi" }, TAB.id, { ready });
    await waitFor(() => {
      expect(calls.turn).toHaveBeenCalledWith(
        chatHref(ChatIdSchema.parse(calls.chat)),
      );
    });
    expect(calls.create).not.toHaveBeenCalled();

    if (goes) {
      resolve();
    } else {
      reject(new Error("In use"));
    }
    await waitFor(() => {
      expect(calls.create).toHaveBeenCalledTimes(goes ? 1 : 0);
      expect(calls.turn).toHaveBeenLastCalledWith(
        goes ? chatHref(ChatIdSchema.parse(calls.chat)) : newChatHref(id),
      );
    });
  });
});

describe("a new chat sent from a tab in a project's well", () => {
  async function sendUnder(projectId: string | undefined) {
    calls.create.mockClear();
    calls.dismiss.mockClear();
    let drafts: ReturnType<typeof useDrafts> | undefined;
    const { store } = renderWithProviders(
      <Drafts
        onDrafts={(current) => {
          drafts = current;
        }}
      />,
    );
    const id = store.set(makeNewChatDraftAtom, { tabId: TAB.id, words: "Go" });
    store.set(updateDraftAtom, {
      id,
      update: (draft) => ({ ...draft, ...(projectId ? { projectId } : {}) }),
    });
    drafts?.startChat(id, { modelURI: MODEL, prompt: "Go" }, TAB.id);
    await waitFor(() => {
      expect(calls.create).toHaveBeenCalled();
    });
  }

  it("turns down the well's offer with another project picked", async () => {
    await sendUnder("travel");
    expect(calls.dismiss.mock.calls[0]?.[0]).toMatchObject({
      dismissals: { [`project-offer/${calls.chat}`]: { about: "garden" } },
    });
  });

  it("leaves the well's offer to be made with no project picked", async () => {
    await sendUnder(undefined);
    expect(calls.dismiss).not.toHaveBeenCalled();
  });
});

describe("a new chat's link followed again", () => {
  const WORDS = "Plan the trip";

  function followed() {
    let drafts: ReturnType<typeof useDrafts> | undefined;
    const shown: string[] = [];
    const { store } = renderWithProviders(
      <Drafts
        onDrafts={(current) => {
          drafts = current;
        }}
        openDraftInChat={(id) => {
          shown.push(id);
        }}
      />,
    );
    const follow = () => {
      act(() => {
        drafts?.draftFromLink(WORDS);
      });
      return shown.at(-1) ?? "";
    };
    return { discard: (id: string) => drafts?.discardDraft(id), follow, store };
  }

  it("brings up the draft it made", () => {
    const { follow } = followed();
    const first = follow();
    expect(first).not.toBe("");
    expect(follow()).toBe(first);
  });

  it("makes another once the person has changed the first", () => {
    const { follow, store } = followed();
    const first = follow();
    act(() => {
      store.set(updateDraftAtom, {
        id: first,
        update: (draft) => ({ ...draft, words: `${WORDS} to Lisbon` }),
      });
    });
    expect(follow()).not.toBe(first);
  });

  it("makes another while the first is being thrown away", () => {
    const { discard, follow } = followed();
    const first = follow();
    act(() => {
      discard(first);
    });
    expect(follow()).not.toBe(first);
  });
});

describe("a second press before the first has rendered", () => {
  // Help's box makes a draft for each press, so the two name different drafts.
  it("starts one chat from the tab", async () => {
    let drafts: ReturnType<typeof useDrafts> | undefined;
    const { store } = renderWithProviders(
      <Drafts
        onDrafts={(current) => {
          drafts = current;
        }}
      />,
    );
    const before = calls.create.mock.calls.length;
    for (const words of ["Plan the trip", "Plan the trip"]) {
      const id = store.set(makeNewChatDraftAtom, { tabId: TAB.id, words });
      drafts?.startChat(id, { modelURI: MODEL, prompt: words }, TAB.id);
    }

    await waitFor(() => {
      expect(calls.create.mock.calls.length).toBeGreaterThan(before);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(calls.create.mock.calls.length - before).toBe(1);
  });
});

describe("starting a chat from a draft read back with what it names", () => {
  it("sends its links with the message", async () => {
    let drafts: ReturnType<typeof useDrafts> | undefined;
    const { store } = renderWithProviders(
      <Drafts
        onDrafts={(current) => {
          drafts = current;
        }}
      />,
    );
    const id = store.set(makeNewChatDraftAtom, { tabId: TAB.id, words: "Go" });
    store.set(updateDraftAtom, {
      id,
      update: (draft) => ({
        ...draft,
        context: [{ kind: "link", url: "instrument://app/notion" }],
      }),
    });
    calls.create.mockClear();
    drafts?.startChat(id, { modelURI: MODEL, prompt: "Go" }, TAB.id);

    await waitFor(() => {
      expect(calls.create).toHaveBeenCalled();
    });
    expect(calls.create.mock.calls[0]?.[0]).toMatchObject({
      viewing: { links: [{ url: "instrument://app/notion" }] },
    });
  });
});

describe("the words a chat was started with", () => {
  /** Two chats started one right after the other, both sends answered. */
  async function startTwo() {
    let drafts: ReturnType<typeof useDrafts> | undefined;
    const { store } = renderWithProviders(
      <Drafts
        onDrafts={(current) => {
          drafts = current;
        }}
      />,
    );
    const chats: ChatId[] = [];
    for (const name of ["first", "second"]) {
      calls.chat = `2026-11-13-${name}`;
      chats.push(ChatIdSchema.parse(calls.chat));
      const id = store.set(makeNewChatDraftAtom, {
        tabId: TAB.id,
        words: name,
      });
      calls.create.mockClear();
      drafts?.startChat(id, { modelURI: MODEL, prompt: name }, TAB.id);
      await waitFor(() => {
        expect(calls.create).toHaveBeenCalled();
      });
      await waitFor(() => {
        expect(drafts?.arrivedId).toBe(calls.chat);
      });
    }
    const words = () =>
      chats.map((chat) => drafts?.sent.get(chat)?.words ?? null);
    const [first, second] = chats;
    if (!first || !second) {
      throw new Error("Two chats were started.");
    }
    return { drafts: () => drafts, first, second, words };
  }

  it("stay until that chat's own transcript has them", async () => {
    const { drafts, first, second, words } = await startTwo();
    expect(words()).toEqual(["first", "second"]);
    act(() => {
      drafts()?.sentStored(first);
    });
    expect(words()).toEqual([null, "second"]);
    act(() => {
      drafts()?.sentStored(second);
    });
    expect(words()).toEqual([null, null]);
  });
});

describe("a first send that fails", () => {
  function send(files?: DraftSend["files"], words = "Plan the trip") {
    let drafts: ReturnType<typeof useDrafts> | undefined;
    const { store } = renderWithProviders(
      <Drafts
        onDrafts={(current) => {
          drafts = current;
        }}
      />,
    );
    const id = store.set(makeNewChatDraftAtom, {
      tabId: TAB.id,
      words,
    });
    drafts?.startChat(
      id,
      { files, modelURI: MODEL, prompt: "Plan the trip", words },
      TAB.id,
    );
    return { drafts: () => drafts, id, store };
  }

  it("sends nothing where a file it was given could not be copied", async () => {
    calls.listed.mockResolvedValueOnce([]);
    calls.create.mockClear();
    calls.discard.mockClear();
    const { id, store } = send(Promise.reject(new Error("no copy")));
    await waitFor(() => {
      expect(calls.discard).toHaveBeenCalledWith({
        id: calls.chat,
        unsent: true,
      });
    });
    expect(calls.create).not.toHaveBeenCalled();
    expect(
      store.get(draftsAtom).find((draft) => draft.id === id)?.send,
    ).toBeUndefined();
  });

  it("gives back a draft of files alone without the words its message was filled in with", async () => {
    calls.create.mockRejectedValueOnce(new Error("no model"));
    calls.listed.mockResolvedValueOnce([]);
    calls.turn.mockClear();
    const { id, store } = send(undefined, "");
    await waitFor(() => {
      expect(calls.turn).toHaveBeenLastCalledWith(newChatHref(id));
    });
    expect(store.get(draftsAtom).find((draft) => draft.id === id)?.words).toBe(
      "",
    );
  });

  it("takes away the chat it made when nothing was stored in it", async () => {
    calls.create.mockRejectedValueOnce(new Error("no model"));
    calls.listed.mockResolvedValueOnce([]);
    calls.discard.mockClear();
    send();
    await waitFor(() => {
      expect(calls.discard).toHaveBeenCalledWith({
        id: calls.chat,
        unsent: true,
      });
    });
  });

  it("goes on as sent when the host's run ended under it after it stored the message", async () => {
    calls.create.mockRejectedValueOnce(new LinkClosedError());
    calls.listed.mockResolvedValueOnce([{ id: "message" }]);
    calls.discard.mockClear();
    calls.turn.mockClear();
    const { drafts, id, store } = send();
    await waitFor(() => {
      expect(drafts()?.arrivedId).toBe(calls.chat);
    });
    expect(
      store.get(draftsAtom).find((draft) => draft.id === id)?.send,
    ).toMatchObject({
      chatId: calls.chat,
    });
    expect(calls.turn).toHaveBeenLastCalledWith(
      chatHref(ChatIdSchema.parse(calls.chat)),
    );
    expect(calls.discard).not.toHaveBeenCalled();
  });

  it("goes again, its draft claimed for the chat again, when the host's run ended before it stored the message", async () => {
    calls.create.mockClear();
    calls.create.mockRejectedValueOnce(new LinkClosedError());
    const { drafts, id, store } = send();
    // Main gives back what was claimed in the run that ended.
    calls.listed.mockImplementationOnce(() => {
      void store.set(applyDraftOpsAtom, [{ id, type: "release" }]);
      return Promise.resolve([]);
    });
    await waitFor(() => {
      expect(drafts()?.arrivedId).toBe(calls.chat);
    });
    expect(calls.create).toHaveBeenCalledTimes(2);
    expect(
      store.get(draftsAtom).find((draft) => draft.id === id)?.send,
    ).toMatchObject({ chatId: calls.chat, stage: "sending" });
  });

  it("asks the next run for its chat when the host's run ended first, its box saying it waits", async () => {
    let end: (error: Error) => void = () => undefined;
    calls.ensure.mockClear();
    calls.ensure.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          end = reject;
        }),
    );
    const { drafts } = send();
    await waitFor(() => {
      expect(drafts()?.waitingTabIds.has(TAB.id)).toBe(true);
    });
    act(() => {
      end(new LinkClosedError());
    });
    await waitFor(() => {
      expect(drafts()?.arrivedId).toBe(calls.chat);
    });
    expect(calls.ensure).toHaveBeenCalledTimes(2);
    expect(drafts()?.waitingTabIds.has(TAB.id)).toBe(false);
  });

  it("keeps the chat when the send stored its message before failing", async () => {
    calls.create.mockRejectedValueOnce(new Error("no model"));
    calls.listed.mockResolvedValueOnce([{ id: "message" }]);
    calls.discard.mockClear();
    send();
    await waitFor(() => {
      expect(calls.listed).toHaveBeenCalled();
    });
    await act(() => Promise.resolve());
    expect(calls.discard).not.toHaveBeenCalled();
  });
});

describe("a tab that can't be turned into its chat", () => {
  it("says so in the log", async () => {
    calls.router = false;
    calls.warn.mockClear();
    let drafts: ReturnType<typeof useDrafts> | undefined;
    const { store } = renderWithProviders(
      <Drafts
        onDrafts={(current) => {
          drafts = current;
        }}
      />,
    );
    const id = store.set(makeNewChatDraftAtom, {
      tabId: "gone",
      words: "Plan the trip",
    });
    drafts?.startChat(id, { modelURI: MODEL, prompt: "Plan the trip" }, "gone");
    await waitFor(() => {
      expect(calls.warn).toHaveBeenCalledWith(
        "Couldn’t turn the tab into the chat",
        expect.objectContaining({ tab: "gone" }),
      );
    });
    calls.router = true;
  });
});

describe("a draft sent from another device", () => {
  /** The claim another computer's send writes into the draft's file. */
  const claimedElsewhere = (id: string) =>
    ({
      at: 1,
      chatId: ChatIdSchema.parse("2026-11-13-sent-elsewhere"),
      device: "dev_laptop",
      id,
      type: "claim",
      words: "Plan the trip",
    }) as const;

  function render() {
    let drafts: ReturnType<typeof useDrafts> | undefined;
    const { store } = renderWithProviders(
      <Drafts
        onDrafts={(current) => {
          drafts = current;
        }}
      />,
    );
    const id = store.set(makeNewChatDraftAtom, {
      tabId: TAB.id,
      words: "Plan the trip",
    });
    return { drafts: () => drafts, id, store };
  }

  it("starts no chat once it is on its way", async () => {
    const { drafts, id, store } = render();
    await store.set(applyDraftOpsAtom, [claimedElsewhere(id)]);
    calls.ensure.mockClear();
    calls.create.mockClear();

    drafts()?.startChat(
      id,
      { modelURI: MODEL, prompt: "Plan the trip" },
      TAB.id,
    );
    await act(() => Promise.resolve());

    expect(calls.ensure).not.toHaveBeenCalled();
    expect(calls.create).not.toHaveBeenCalled();
  });

  it("writes nothing when claimed while its chat was made, and takes that chat away", async () => {
    const { drafts, id, store } = render();
    calls.create.mockClear();
    calls.discard.mockClear();
    calls.listed.mockResolvedValueOnce([]);
    calls.ensure.mockImplementationOnce(() =>
      store.set(applyDraftOpsAtom, [claimedElsewhere(id)]),
    );

    drafts()?.startChat(
      id,
      { modelURI: MODEL, prompt: "Plan the trip" },
      TAB.id,
    );

    await waitFor(() => {
      expect(calls.discard).toHaveBeenCalledWith({
        id: calls.chat,
        unsent: true,
      });
    });
    expect(calls.create).not.toHaveBeenCalled();
  });
});
