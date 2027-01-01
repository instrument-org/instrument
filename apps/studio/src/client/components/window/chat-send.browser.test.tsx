// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { chatDrawn, renderAppWindow } from "@/tests/app-window";
import { copyByMain, pasteLent } from "@/tests/copy-by-main";
import {
  AIGatewayModel,
  AIGatewayModelURI,
} from "@instrument-org/ai-gateway/schemas";
import { AIProviderConfigIdSchema } from "@instrument-org/shared";
import {
  ChatIdSchema,
  DeviceIdSchema,
  lastTurnsOf,
  type StoreId,
} from "@instrument-org/workspace/client";
import { createStore, getDefaultStore } from "jotai";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { z } from "zod";

import { featuresAtom } from "@/client/atoms/features";
import { workspaceDevice } from "@/tests/workspace-device";
import { transcriptFeedOptions } from "@/client/components/transcript/use-transcript-feed";
import { chatBoxesAtom } from "@/client/drafts/chat-box";
import {
  applyDraftOpsAtom,
  draftsAtom,
  resetDrafts,
} from "@/client/drafts/store";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { buildFrames } from "@/client/routes/debug/-transcript/frames";
import { prose, stop, user } from "@/client/routes/debug/-transcript/script";
import { rpcClient } from "@/client/rpc/client";
import type * as MainLink from "@/client/rpc/main-link";
import { type Draft, type DraftStageRequest } from "@/shared/drafts";

import { chatListOptions } from "./chat-list-query";
import { type Chat } from "./chats";

// Send in a chat that is already there, from its box to the message handed to
// main: what the reply holds, waits for and gives up is worked out in
// `chat-box.ts` and `draft-staging.ts`, and only the chat's screen joins them.

const { create, saveEdit, stage, trash, waitingMessages } = vi.hoisted(() => ({
  create: vi.fn<(message: unknown) => Promise<unknown>>(),
  saveEdit: vi.fn<(edit: unknown) => Promise<void>>(),
  stage:
    vi.fn<
      (request: DraftStageRequest) => Promise<{ path: string; size: number }>
    >(),
  trash: vi.fn<() => Promise<void>>(),
  waitingMessages: { failsSave: false },
}));
vi.mock("@/client/lib/message-sends", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createMessageInOrderOptions: () => ({ mutationFn: create }),
}));
vi.mock("@/client/rpc/main-link", async (importOriginal) => {
  const { mainLink, ...rest } = await importOriginal<typeof MainLink>();
  const call: typeof mainLink.call = (path, input, options) =>
    path.join(".") === "workspace.chats.cardEdit"
      ? saveEdit(input)
      : mainLink.call(path, input, options);
  return { ...rest, mainLink: { call } };
});
vi.mock("@/client/hooks/use-answered-mutation", async (importOriginal) => {
  const { useAnsweredMutation } =
    await importOriginal<
      typeof import("@/client/hooks/use-answered-mutation")
    >();
  return {
    // A Save of an edited waiting message comes after it has gone unless
    // `failsSave`, a Stop takes back the messages waiting, and Remove drops
    // the second.
    useAnsweredMutation: (
      options: Parameters<typeof useAnsweredMutation>[0],
    ) => {
      const ask = useAnsweredMutation(options);
      const key = JSON.stringify(options.mutationKey);
      const answer = key.includes('"editWhenDone"')
        ? { sent: true }
        : key.includes('"stop"')
          ? { takenBack: { draftIds: ["waits", "waits-too"] } }
          : key.includes('"removeWhenDone"')
            ? { draftId: "waits-too", sent: false }
            : undefined;
      return answer
        ? (
            _input: unknown,
            onAnswer: (answer: unknown) => void,
            onFailure?: () => void,
          ) => {
            if (waitingMessages.failsSave && key.includes('"editWhenDone"')) {
              onFailure?.();
            } else {
              onAnswer(answer);
            }
          }
        : ask;
    },
  };
});
vi.mock("@/client/drafts/store", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  stageIntoDraft: stage,
  trashFromDraft: trash,
}));

const CHAT = ChatIdSchema.parse("harbor");

const MODEL = (() => {
  const author = "anthropic";
  const canonicalId = AIGatewayModel.CanonicalIdSchema.parse("claude-sonnet-5");
  const params = {
    provider: "anthropic" as const,
    providerConfigId: AIProviderConfigIdSchema.parse("anthropic-key"),
  };
  return AIGatewayModel.Schema.parse({
    author,
    canonicalId,
    features: ["inputText", "outputText", "tools"],
    name: "Claude Sonnet 5",
    params,
    providerId: `${author}/${canonicalId}`,
    providerName: "Anthropic",
    tags: [],
    uri: AIGatewayModelURI.fromModel({ author, canonicalId, params }),
  });
})();

const REPLY: Draft = {
  asks: [
    {
      createdAt: 1,
      id: "a",
      instruction: "Shorten this",
      path: "/Users/mac-user/plan.md",
      target: "line 3",
    },
  ],
  attached: [
    {
      kind: "file",
      mediaType: "application/pdf",
      name: "quote.pdf",
      path: "/Users/mac-user/quote.pdf",
      size: 4,
    },
  ],
  chatId: CHAT,
  createdAt: 1,
  id: "reply",
  updatedAt: 1,
  words: "Thanks",
};

beforeEach(async () => {
  const store = await vi.importActual<{ stageIntoDraft: typeof stage }>(
    "@/client/drafts/store",
  );
  stage.mockImplementation(store.stageIntoDraft);
  create.mockResolvedValue({});
  saveEdit.mockResolvedValue(undefined);
  trash.mockResolvedValue(undefined);
});

afterEach(() => {
  waitingMessages.failsSave = false;
  resetDrafts();
  getDefaultStore().set(chatBoxesAtom, {});
});

/** Opens a chat answered with `answer`, and `REPLY` waiting in its box. */
async function openChat(
  answer = "At nine.",
  computer?: z.output<typeof DeviceIdSchema>,
  drafts = [REPLY],
) {
  await renderAppWindow();
  const messages =
    buildFrames(
      [user("When does it open?"), prose(answer), stop()],
      Date.now() - 60_000,
    ).at(-1)?.messages ?? [];
  const sessionId = messages[0]?.metadata.sessionId;
  if (!sessionId) {
    throw new Error("the chat's frames have no session");
  }
  const now = new Date();
  const chat: Chat = {
    archived: false,
    firstAsk: "When does it open?",
    holds: { apps: [], files: [], sites: [] },
    id: CHAT,
    lastUserMessageAt: now.getTime(),
    latest: { at: now.getTime(), kind: "reply", text: "At nine." },
    messageCount: 2,
    sessionId,
    starred: false,
    status: "idle",
    title: "Harbor",
    titleByApp: true,
    unread: false,
    unreadByUser: false,
    working: false,
  };
  sharedQueryClient.setQueryData(
    rpcClient.workspace.models.live.list.experimental_liveOptions().queryKey,
    { connections: [], errors: [], models: [MODEL], routes: {} },
  );
  sharedQueryClient.setQueryData(chatListOptions().queryKey, [chat]);
  sharedQueryClient.setQueryData(
    rpcClient.workspace.chats.live.info.experimental_liveOptions({
      input: { id: CHAT },
    }).queryKey,
    {
      ...(computer !== undefined && { computer }),
      createdAt: now,
      id: CHAT,
      modelURI: MODEL.uri,
      title: "Harbor",
      updatedAt: now,
    },
  );
  sharedQueryClient.setQueryData(
    rpcClient.workspace.chats.live.folders.experimental_liveOptions({
      input: { id: CHAT },
    }).queryKey,
    {},
  );
  sharedQueryClient.setQueryData(
    transcriptFeedOptions({ id: CHAT, sessionId }).queryKey,
    lastTurnsOf(messages, { sessionId }),
  );
  resetDrafts(drafts);
  // The last test's box, up until this window was, may have written in it.
  getDefaultStore().set(chatBoxesAtom, {});
  window.__studioDrive?.goto(`/chats/${CHAT}`);
  await chatDrawn();
  return { sessionId };
}

function press(name: string) {
  const button = [
    ...document.querySelectorAll<HTMLButtonElement>(
      `[data-group-up] button[aria-label="${name}"]`,
    ),
  ].at(-1);
  if (!button) {
    throw new Error(`no ${name} button`);
  }
  button.click();
}

/** The box of the chat that is up. */
const box = () =>
  document.querySelector<HTMLElement>("[data-group-up] [contenteditable=true]");

it("sends messages in the order they were pressed, the first waiting for its file", async () => {
  await openChat();
  const main = copyByMain();
  stage.mockImplementation(main.stage);
  pasteLent(box(), "clip.mov");
  await settled();
  press("Send");
  await settled();
  box()?.focus();
  await userEvent.keyboard("One more thing");
  await settled();
  press("Send");
  await settled();
  main.land();
  await vi.waitFor(() => {
    expect(create).toHaveBeenCalledTimes(2);
  });
  expect(create.mock.calls.map(([message]) => message)).toMatchObject([
    { prompt: "Thanks" },
    { prompt: "One more thing" },
  ]);
});

it("has a file still being copied as its chat is opened again, and sends it once it is copied", async () => {
  await openChat();
  const main = copyByMain();
  stage.mockImplementation(main.stage);
  pasteLent(box(), "clip.mov");
  await settled();
  window.__studioDrive?.goto("/settings");
  await settled();
  window.__studioDrive?.goto(`/chats/${CHAT}`);
  await chatDrawn();
  expect(
    document.querySelectorAll('[data-group-up] [aria-label="Remove clip.mov"]'),
  ).toHaveLength(1);

  press("Send");
  await settled();
  expect(create).not.toHaveBeenCalled();
  main.land();
  await vi.waitFor(() => {
    expect(create).toHaveBeenCalledOnce();
  });
  expect(create.mock.lastCall?.[0]).toMatchObject({
    files: [
      { filename: "quote.pdf" },
      { filename: "clip.mov", path: `/drafts/${REPLY.id}/clip.mov` },
    ],
  });
});

it("sends a reply with its comments once a file taken off it has left its folder", async () => {
  let move = () => {};
  trash.mockReturnValue(
    new Promise((resolve) => {
      move = resolve;
    }),
  );
  await openChat();
  press("Remove quote.pdf");
  await settled();
  press("Send");
  await settled();
  expect(create).not.toHaveBeenCalled();

  move();
  await vi.waitFor(() => {
    expect(create).toHaveBeenCalledOnce();
  });
  expect(create.mock.lastCall?.[0]).toMatchObject({
    asks: { asks: [{ instruction: "Shorten this" }] },
    fromDraft: REPLY.id,
    prompt: "Thanks",
  });
});

it("writes no message for a reply another device is sending, and has back what that copy had not", async () => {
  await openChat();
  const pasted = new DataTransfer();
  pasted.items.add(new File(["picture"], "berth.png", { type: "image/png" }));
  box()?.dispatchEvent(
    new ClipboardEvent("paste", { bubbles: true, clipboardData: pasted }),
  );
  await settled();

  // Main has the other device's copy as Send is pressed, and this window hears of it after.
  void createStore().set(applyDraftOpsAtom, [
    { id: REPLY.id, set: {}, type: "update", unset: ["asks", "attached"] },
    { at: 5, chatId: CHAT, id: REPLY.id, type: "claim", words: REPLY.words },
  ]);
  press("Send");
  await vi.waitFor(() => {
    expect(document.body.textContent).toContain(
      "Draft sent from another device",
    );
  });
  await settled();

  expect(create).not.toHaveBeenCalled();
  expect(box()?.textContent).toBe("");
  const up = document.querySelector("[data-group-up]");
  for (const name of ["quote.pdf", "berth.png"]) {
    expect(up?.querySelector(`[aria-label="Remove ${name}"]`)).not.toBeNull();
  }
  expect(up?.textContent).toContain("Shorten this");
});

const cardButtons = (name: string) =>
  [
    ...document.querySelectorAll<HTMLButtonElement>("[data-group-up] button"),
  ].filter((button) => button.textContent === name);

/** Opens a chat whose reply has an email about each berth, and types a new price in the first one's edit form. */
async function editFirstEmail() {
  const email = (berth: string) =>
    `\`\`\`message\n---\nmessage: email\nto: Harbor Office <office@harbor.example>\nsubject: ${berth}\n---\n${berth} is $4,800.\n\`\`\``;
  await openChat(
    `${email("Berth 12")}\n\nAnd the other:\n\n${email("Berth 9")}`,
  );
  cardButtons("Edit")[0]?.click();
  await settled();
  const form = [
    ...document.querySelectorAll<HTMLTextAreaElement>(
      "[data-group-up] textarea",
    ),
  ].find(({ value }) => value.includes("$4,800"));
  if (!form) {
    throw new Error("the card's edit form is not open");
  }
  await userEvent.fill(form, "Berth 12 is $5,400.");
  return form;
}

it("saves the words in a message card's open edit form ahead of a typed message, and closes the form", async () => {
  let saved = () => {};
  saveEdit.mockReturnValue(
    new Promise((resolve) => {
      saved = resolve;
    }),
  );
  const form = await editFirstEmail();
  press("Send");
  await vi.waitFor(() => {
    expect(saveEdit).toHaveBeenCalledOnce();
  });
  expect(saveEdit.mock.lastCall?.[0]).toMatchObject({
    words: {
      body: "Berth 12 is $5,400.",
      kind: "email",
      subject: "Berth 12",
    },
  });
  await settled();
  // The workspace tells the agent of the edits its records have by then.
  expect(create).not.toHaveBeenCalled();
  saved();
  await vi.waitFor(() => {
    expect(create).toHaveBeenCalledOnce();
  });
  expect(create.mock.lastCall?.[0]).toMatchObject({
    cardEditsLeftOut: [],
    prompt: "Thanks",
  });
  await settled();
  expect(form.isConnected).toBe(false);
  expect(document.querySelector("[data-group-up]")?.textContent).toContain(
    "Berth 12 is $5,400.",
  );
});

it("runs a message card's button on the computer picked for the chat", async () => {
  getDefaultStore().set(featuresAtom, (features) => ({
    ...features,
    other_computers: true,
  }));
  onTestFinished(() => {
    getDefaultStore().set(featuresAtom, (features) => ({
      ...features,
      other_computers: false,
    }));
  });
  const STUDIO_MAC = DeviceIdSchema.parse("dev_ST0D10XX");
  const devices = [
    workspaceDevice({
      device: "dev_MACB00K1",
      form: "laptop",
      name: "MacBook",
      platform: "darwin",
      thisDevice: true,
    }),
    workspaceDevice({
      device: STUDIO_MAC,
      form: "desktop",
      models: [
        {
          id: "claude-sonnet-5",
          name: "Claude Sonnet 5",
          provider: "anthropic",
        },
      ],
      name: "Studio Mac",
      platform: "darwin",
      state: { since: 0, state: "awake", takesTasks: true, takesTurns: true },
      thisDevice: false,
    }),
  ];
  await openChat(
    "```message\n---\nmessage: email\nto: Harbor Office <office@harbor.example>\nsubject: Berth 9\n---\nBerth 9 is $4,800.\n```",
    STUDIO_MAC,
  );
  sharedQueryClient.setQueryData(
    rpcClient.workspace.devices.live.experimental_liveKey(),
    devices,
  );
  await settled();
  cardButtons("Compose draft")[0]?.click();
  await vi.waitFor(() => {
    expect(create).toHaveBeenCalledOnce();
  });
  expect(create.mock.lastCall?.[0]).toMatchObject({
    messageAction: { messages: [{ subject: "Berth 9" }] },
    runOn: {
      device: STUDIO_MAC,
      model: { id: "claude-sonnet-5", provider: "anthropic" },
    },
  });
});

it("draws a message card's button, once pressed, as a chip naming its message", async () => {
  await openChat(
    "```message\n---\nmessage: email\nto: Harbor Office <office@harbor.example>\nsubject: Berth 9\n---\nBerth 9 is $4,800.\n```",
  );
  await settled();
  // Not answered until it has shown, so what shows is what the press drew.
  let stored = () => {};
  create.mockReturnValue(
    new Promise((resolve) => {
      stored = () => {
        resolve(undefined);
      };
    }),
  );
  cardButtons("Compose draft")[0]?.click();
  await vi.waitFor(() => {
    expect(
      document.querySelector("[data-group-up] [data-press]")?.textContent,
    ).toBe("Compose draft Harbor Office Berth 9 ");
  });
  stored();
  await settled();
});

it("draws the answer to a list as a chip that goes to the list", async () => {
  await openChat(
    "```decide\ntitle: Old berths\nbutton: Release these\n- [x] **Berth 4**: empty since May\n- [ ] **Berth 9**: in use\n```",
  );
  await settled();
  let stored = () => {};
  create.mockReturnValue(
    new Promise((resolve) => {
      stored = () => {
        resolve(undefined);
      };
    }),
  );
  await page.getByRole("button", { name: "Release these" }).click();
  const chip = page.getByRole("button", { name: /^Release these Old berths/ });
  await expect
    .element(chip)
    .toHaveTextContent("Release these Old berths 1 of 2 selected");
  // Animations end at once here, so the ring is seen as it starts.
  const ringed: (string | undefined)[] = [];
  document.addEventListener("animationstart", ({ target }) => {
    if (target instanceof HTMLElement && "boxFlash" in target.dataset) {
      ringed.push(target.dataset.slot);
    }
  });
  await chip.click();
  await expect.poll(() => ringed).toEqual(["decide-list"]);
  stored();
  await settled();
});

it("leaves a message card's edit form open when another card's button is pressed", async () => {
  const form = await editFirstEmail();
  cardButtons("Compose draft")[0]?.click();
  await vi.waitFor(() => {
    expect(create).toHaveBeenCalledOnce();
  });
  expect(create.mock.lastCall?.[0]).toMatchObject({
    messageAction: { messages: [{ subject: "Berth 9" }] },
    viewing: undefined,
  });
  await settled();
  expect(form.isConnected).toBe(true);
});

const WAITS: Draft = {
  chatId: CHAT,
  createdAt: 1,
  id: "waits",
  send: { chatId: CHAT, stage: "sending" },
  updatedAt: 1,
  words: "Then summarize it",
};

/** Has the chat's agent at work, with these drafts' messages waiting for it to be done. */
function showWaiting(sessionId: StoreId.Session, waiting: Draft[]) {
  sharedQueryClient.setQueryData(
    rpcClient.workspace.chats.live.activity.experimental_liveOptions({
      input: { id: CHAT },
    }).queryKey,
    {
      chatId: CHAT,
      sessionActors: [
        {
          sessionId,
          tags: ["agent.alive", "agent.running"],
          ...(waiting.length > 0 && {
            whenDone: waiting.map(({ id, words }) => ({
              createdAt: new Date(),
              fromDraft: id,
              id: `${id}-message`,
              prompt: words,
            })),
          }),
        },
      ],
    },
  );
}

// Ahead of the ones below, whose toast stays up a while.
it("has the edit of a waiting message beside the box a Stop puts the messages in", async () => {
  const second = { ...WAITS, id: "waits-too", words: "And draft an email" };
  const { sessionId } = await openChat("At nine.", undefined, [WAITS, second]);
  showWaiting(sessionId, [WAITS, second]);
  await settled();
  press("Edit");
  await settled();
  await userEvent.keyboard(" to Sam");
  press("Stop");
  await settled();

  expect(box()?.innerText.trim().split(/\n+/)).toEqual([
    "Then summarize it",
    "And draft an email",
  ]);
  expect(
    getDefaultStore()
      .get(draftsAtom)
      .filter((draft) => draft.id !== WAITS.id),
  ).toMatchObject([{ words: "And draft an email to Sam" }]);
  expect(document.body.textContent).not.toContain(
    "That message was already sent",
  );
});

it("gives nothing back of the edit of a waiting message that is removed", async () => {
  const second = { ...WAITS, id: "waits-too", words: "And draft an email" };
  const { sessionId } = await openChat("At nine.", undefined, [WAITS, second]);
  showWaiting(sessionId, [WAITS, second]);
  await settled();
  press("Edit");
  await settled();
  await userEvent.keyboard(" to Sam");
  // The first message's, whose box takes the place of the second's.
  press("Edit");
  await settled();
  press("Remove");
  await settled();

  expect(
    getDefaultStore()
      .get(draftsAtom)
      .map(({ id }) => id),
  ).toEqual([WAITS.id]);
  expect(document.body.textContent).not.toContain(
    "That message was already sent",
  );
});

it("gives back the edit of a waiting message whose Save fails", async () => {
  waitingMessages.failsSave = true;
  const { sessionId } = await openChat("At nine.", undefined, [WAITS]);
  showWaiting(sessionId, [WAITS]);
  await settled();
  press("Edit");
  await settled();
  await userEvent.keyboard(" in French{Enter}");
  await settled();

  expect(box()?.textContent).toBe("Then summarize it in French");
  expect(document.body.textContent).not.toContain(
    "That message was already sent",
  );
});

it.each([
  { drafts: [], how: "sent as it was", where: "in the box" },
  { drafts: [], how: "saved too late", where: "in the box" },
  { drafts: [REPLY], how: "sent as it was", where: "beside the reply there" },
])(
  "gives back the edit of a waiting message $how, $where",
  async ({ drafts, how }) => {
    const { sessionId } = await openChat("At nine.", undefined, [
      ...drafts,
      WAITS,
    ]);
    showWaiting(sessionId, [WAITS]);
    await settled();
    press("Edit");
    await settled();
    await userEvent.keyboard(" in French");
    if (how === "saved too late") {
      await userEvent.keyboard("{Enter}");
    } else {
      showWaiting(sessionId, []);
      void getDefaultStore().set(applyDraftOpsAtom, [
        { id: WAITS.id, messageId: "msg_1", type: "sent" },
      ]);
    }
    await vi.waitFor(() => {
      expect(document.body.textContent).toContain(
        "That message was already sent",
      );
    });
    await settled();

    const given = getDefaultStore()
      .get(draftsAtom)
      .filter((draft) => draft.id !== WAITS.id && draft.id !== REPLY.id);
    expect(given).toMatchObject([{ words: "Then summarize it in French" }]);
    // Typing goes on where the words went.
    await userEvent.keyboard("!");
    expect(box()?.textContent).toBe(
      drafts.length === 0 ? "Then summarize it in French!" : "Thanks!",
    );
  },
);
