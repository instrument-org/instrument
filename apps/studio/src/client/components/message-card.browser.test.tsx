import { ariaSnapshot } from "@/tests/aria-snapshot";
import { renderInBrowser } from "@/tests/render-browser";
import {
  type SessionMessageDataPart,
  type SessionMessagePart,
  StoreId,
  ChatIdSchema,
  type MessageCardState,
} from "@instrument-org/workspace/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";

import { AssistantMessage } from "./assistant-message";
import { MessageCardSendsContext } from "./message-card-sends";
import { PageOpenContext } from "./page-open-context";
import { type ComparedMessage } from "./reply-blocks/message-edits";
import { MessageEditSourcesContext } from "./transcript/message-edit-sources";

const chatId = ChatIdSchema.parse("dishwasher");

// The chat's records as the live card edits read them: what an edit writes
// is read back, by this card or one drawn again after it.
const records = vi.hoisted(() => {
  type Edit = SessionMessageDataPart.EditedMessage;
  let edits: Edit[] = [];
  const listeners = new Set<() => void>();
  return {
    edit: ({
      card,
      words,
    }: {
      card: Edit["card"];
      words?: Omit<Edit, "card">;
    }) => {
      const others = edits.filter(
        (each) =>
          each.card.partId !== card.partId || each.card.fence !== card.fence,
      );
      edits = words ? [...others, { ...words, card }] : others;
      for (const listener of listeners) {
        listener();
      }
    },
    read: () => edits,
    reset: () => {
      edits = [];
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
});
vi.mock("@/client/hooks/use-message-card-edits", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useEditMessageCard: () => records.edit,
    useMessageCardEdits: () =>
      useSyncExternalStore(records.subscribe, records.read),
  };
});

const EMAIL = [
  "Here's a note for Marcy.",
  "",
  "```message",
  "---",
  "message: email",
  "to: Marcy <marcy@example.com>",
  "subject: Dishwasher still broken",
  "---",
  "Hi Marcy,",
  "",
  "The dishwasher has been out for two weeks now. Could someone come by this week?",
  "",
  "Thanks,",
  "Casey",
  "```",
].join("\n");

function textPart(text: string): SessionMessagePart.TextPart {
  return {
    metadata: {
      createdAt: new Date(0),
      id: StoreId.newPartId(),
      messageId: StoreId.newMessageId(),
      sessionId: StoreId.newSessionId(),
    },
    state: "done",
    text,
    type: "text",
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  records.reset();
});

test("a reply's message fence stands in its words as a card", async () => {
  const screen = await renderInBrowser(
    <div style={{ width: 560 }}>
      <AssistantMessage part={textPart(EMAIL)} chatId={chatId} />
    </div>,
  );

  await expect
    .element(screen.getByText("Dishwasher still broken"))
    .toBeVisible();
  await expect(ariaSnapshot(screen.locator)).resolves.toMatchInlineSnapshot(`
    "- paragraph: Here's a note for Marcy.
    - text: To Marcy
    - button "marcy@example.com"
    - text: Subject Dishwasher still broken
    - button "Copy subject"
    - paragraph: Hi Marcy, The dishwasher has been out for two weeks now. Could someone come by this week? Thanks, Casey
    - button "Copy body"
    - button "Copy"
    - button "Share""
  `);
});

const PROMPT = [
  "What their AI costs.",
  "",
  "```message",
  "---",
  "message: prompt",
  "---",
  "Find what Zendesk, Intercom and Freshdesk charge for each conversation their AI resolves.",
  "```",
].join("\n");

test("a prompt for a new chat has Edit, Copy and Send", async () => {
  const screen = await renderInBrowser(
    <div style={{ width: 560 }}>
      <AssistantMessage part={textPart(PROMPT)} chatId={chatId} />
    </div>,
  );

  await expect.element(screen.getByText("a new chat")).toBeVisible();
  await expect(ariaSnapshot(screen.locator)).resolves.toMatchInlineSnapshot(`
    "- paragraph: What their AI costs.
    - text: Message for a new chat
    - paragraph: Find what Zendesk, Intercom and Freshdesk charge for each conversation their AI resolves.
    - button "Edit"
    - button "Copy"
    - button "Send""
  `);
});

test("a prompt already sent says when, and opens its chat", async () => {
  const part = textPart(PROMPT);
  const screen = await renderInBrowser(
    <div style={{ width: 560 }}>
      <AssistantMessage
        chatId={chatId}
        part={{
          ...part,
          metadata: {
            ...part.metadata,
            promptsSent: [
              {
                at: "2024-03-05T11:31:00.000Z",
                body: "Find what Zendesk charges per resolution.",
                chat: "2024-03-05-prices",
                fence: 0,
              },
            ],
          },
        }}
      />
    </div>,
  );

  await expect.element(screen.getByText("Sent Mar 5, 2024")).toBeVisible();
  await expect(ariaSnapshot(screen.locator)).resolves.toMatchInlineSnapshot(`
    "- paragraph: What their AI costs.
    - text: Message for a new chat
    - paragraph: Find what Zendesk charges per resolution.
    - text: Sent Mar 5, 2024
    - button "Copy"
    - button "Open chat""
  `);
});

test("a prompt for another app's agent only copies", async () => {
  const screen = await renderInBrowser(
    <div style={{ width: 560 }}>
      <AssistantMessage
        chatId={chatId}
        part={textPart(
          [
            "```message",
            "---",
            "message: prompt",
            "to: Claude Code",
            "---",
            "Add a comparison table under the plan cards.",
            "```",
          ].join("\n"),
        )}
      />
    </div>,
  );

  await expect.element(screen.getByText("Claude Code")).toBeVisible();
  await expect(ariaSnapshot(screen.locator)).resolves.toMatchInlineSnapshot(`
    "- text: Message for Claude Code
    - paragraph: Add a comparison table under the plan cards.
    - button "Copy""
  `);
});

test("a draft for a profile has Edit, and its Send asks the chat to put it there", async () => {
  const part = textPart(
    [
      "```message",
      "---",
      "message: other",
      "to: People who visit the profile",
      "via: LinkedIn",
      "---",
      "Sam and I build furniture people keep for decades.",
      "```",
    ].join("\n"),
  );
  const value = {
    doing: vi.fn(() => undefined),
    stateOf: vi.fn(() => undefined),
    press:
      vi.fn<(pressed: SessionMessageDataPart.MessageActionDataPart) => void>(),
  };
  const screen = await renderInBrowser(
    <div style={{ width: 560 }}>
      <MessageCardSendsContext value={value}>
        <AssistantMessage part={part} chatId={chatId} />
      </MessageCardSendsContext>
    </div>,
  );

  await expect
    .element(screen.getByRole("button", { exact: true, name: "Edit" }))
    .toBeVisible();
  await userEvent.click(
    screen.getByRole("button", { exact: true, name: "Send" }),
  );
  expect(value.press).toHaveBeenCalledWith({
    action: "Send",
    messages: [
      {
        body: "Sam and I build furniture people keep for decades.",
        card: {
          fence: 0,
          messageId: part.metadata.messageId,
          partId: part.metadata.id,
        },
        kind: "other",
        to: "People who visit the profile",
        via: "LinkedIn",
      },
    ],
  });
});

describe("a Slack message card in a chat's own reply", () => {
  const SLACK = [
    "```message",
    "---",
    "message: chat",
    "to: #design",
    "via: Slack",
    "---",
    "Pushed the fix, can you take a look?",
    "```",
  ].join("\n");

  test("Send asks the chat to send it in Slack", async () => {
    const part = textPart(SLACK);
    const value = {
      doing: vi.fn(() => undefined),
      stateOf: vi.fn(() => undefined),
      press:
        vi.fn<
          (pressed: SessionMessageDataPart.MessageActionDataPart) => void
        >(),
    };
    const screen = await renderInBrowser(
      <div style={{ width: 560 }}>
        <MessageCardSendsContext value={value}>
          <AssistantMessage part={part} chatId={chatId} />
        </MessageCardSendsContext>
      </div>,
    );

    await userEvent.click(
      screen.getByRole("button", { exact: true, name: "Send" }),
    );
    expect(value.press).toHaveBeenCalledWith({
      action: "Send",
      messages: [
        {
          body: "Pushed the fix, can you take a look?",
          card: {
            fence: 0,
            messageId: part.metadata.messageId,
            partId: part.metadata.id,
          },
          kind: "chat",
          to: "#design",
          via: "Slack",
        },
      ],
    });
  });

  test("once marked sent, it opens the message in Slack in the app", async () => {
    const part = textPart(SLACK);
    const openPage = vi.fn();
    const screen = await renderInBrowser(
      <div style={{ width: 560 }}>
        <PageOpenContext value={openPage}>
          <MessageCardSendsContext
            value={{
              doing: vi.fn(() => undefined),
              stateOf: vi.fn(() => undefined),
              press:
                vi.fn<
                  (
                    pressed: SessionMessageDataPart.MessageActionDataPart,
                  ) => void
                >(),
            }}
          >
            <AssistantMessage
              chatId={chatId}
              part={{
                ...part,
                metadata: {
                  ...part.metadata,
                  messagesSent: [
                    {
                      asked: StoreId.newMessageId(),
                      at: "2024-03-05T11:31:00.000Z",
                      fence: 0,
                      link: "https://acme.slack.com/archives/C01/p1709638260",
                    },
                  ],
                },
              }}
            />
          </MessageCardSendsContext>
        </PageOpenContext>
      </div>,
    );

    await expect.element(screen.getByText("Sent Mar 5, 2024")).toBeVisible();
    await userEvent.click(
      screen.getByRole("button", { name: "Open in Slack" }),
    );
    expect(openPage).toHaveBeenCalledWith(
      "https://acme.slack.com/archives/C01/p1709638260",
    );
  });
});

describe("cards in one reply with the same words", () => {
  const draft = (to: string) =>
    [
      "```message",
      "---",
      "message: other",
      `to: ${to}`,
      "via: LinkedIn",
      "---",
      "Thanks for the introduction!",
      "```",
    ].join("\n");
  const sends = () => ({
    doing: vi.fn(() => undefined),
    stateOf: vi.fn(() => undefined),
    press:
      vi.fn<(pressed: SessionMessageDataPart.MessageActionDataPart) => void>(),
  });

  test("each keeps its own edit and Send", async () => {
    const part = textPart([draft("Sam"), draft("Lee")].join("\n\n"));
    const value = sends();
    const screen = await renderInBrowser(
      <div style={{ width: 560 }}>
        <MessageCardSendsContext value={value}>
          <AssistantMessage part={part} chatId={chatId} />
        </MessageCardSendsContext>
      </div>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Edit" }).nth(1));
    expect(screen.getByRole("textbox", { name: "Body" }).all()).toHaveLength(1);
    await userEvent.fill(
      screen.getByRole("textbox", { name: "Body" }),
      "Thanks again, Lee!",
    );
    await userEvent.click(screen.getByRole("button", { name: /^Done/ }));
    await expect.element(screen.getByText("Thanks again, Lee!")).toBeVisible();

    const send = screen.getByRole("button", { exact: true, name: "Send" });
    await userEvent.click(send.nth(0));
    await userEvent.click(send.nth(1));
    expect(
      value.press.mock.calls
        .flatMap(([{ messages }]) => messages)
        .map(({ body, card, to }) => ({
          body,
          fence: card.fence,
          to,
        })),
    ).toEqual([
      { body: "Thanks for the introduction!", fence: 0, to: "Sam" },
      { body: "Thanks again, Lee!", fence: 1, to: "Lee" },
    ]);
  });

  test("two that read alike send as their own places", async () => {
    const value = sends();
    const screen = await renderInBrowser(
      <div style={{ width: 560 }}>
        <MessageCardSendsContext value={value}>
          <AssistantMessage
            part={textPart(
              ["Two copies.", draft("Sam"), "And again.", draft("Sam")].join(
                "\n\n",
              ),
            )}
            chatId={chatId}
          />
        </MessageCardSendsContext>
      </div>,
    );

    await userEvent.click(
      screen.getByRole("button", { exact: true, name: "Send" }).nth(1),
    );
    expect(
      value.press.mock.calls
        .flatMap(([{ messages }]) => messages)
        .map(({ card }) => card.fence),
    ).toEqual([1]);
  });
});

describe("an email card in a chat's own reply", () => {
  function sends(
    doing?: string,
    words?: MessageCardState["words"],
    state: MessageCardState["state"] = "over",
  ) {
    return {
      doing: vi.fn(() => doing),
      stateOf: vi.fn(
        (): MessageCardState | undefined =>
          words && {
            card: { fence: 0, partId: StoreId.newPartId() },
            presses: [],
            resumes: false,
            state,
            words,
          },
      ),
      press:
        vi.fn<
          (pressed: SessionMessageDataPart.MessageActionDataPart) => void
        >(),
    };
  }

  test("Edit opens a form whose Done goes out on Send, and Revert takes it back", async () => {
    const part = textPart(EMAIL);
    const value = sends();
    const screen = await renderInBrowser(
      <div style={{ width: 560 }}>
        <MessageCardSendsContext value={value}>
          <AssistantMessage part={part} chatId={chatId} />
        </MessageCardSendsContext>
      </div>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    await userEvent.fill(
      screen.getByRole("textbox", { name: "Body" }),
      "Hi Marcy,\n\nCould someone come by Thursday?\n\nCasey",
    );
    await userEvent.fill(
      screen.getByRole("textbox", { name: "Subject" }),
      "Dishwasher",
    );
    await userEvent.fill(
      screen.getByRole("textbox", { name: "To" }),
      "Marcy <marcy@example.com>, office@example.com",
    );
    await userEvent.click(screen.getByRole("button", { name: "Cc" }));
    await expect
      .element(screen.getByRole("textbox", { name: "Cc" }))
      .toHaveFocus();
    await userEvent.fill(
      screen.getByRole("textbox", { name: "Cc" }),
      " jo@example.com ",
    );
    await userEvent.click(screen.getByRole("button", { name: /^Done/ }));
    await expect
      .element(screen.getByRole("button", { name: "Edited" }))
      .toBeVisible();
    await userEvent.click(
      screen.getByRole("button", { exact: true, name: "Compose draft" }),
    );
    expect(value.press).toHaveBeenCalledWith({
      action: "Compose draft",
      messages: [
        {
          body: "Hi Marcy,\n\nCould someone come by Thursday?\n\nCasey",
          card: {
            fence: 0,
            messageId: part.metadata.messageId,
            partId: part.metadata.id,
          },
          cc: "jo@example.com",
          kind: "email",
          subject: "Dishwasher",
          to: "Marcy <marcy@example.com>, office@example.com",
        },
      ],
    });

    await userEvent.click(screen.getByRole("button", { name: "Edited" }));
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Show Original" }),
    );
    await expect
      .element(screen.getByText("Dishwasher still broken"))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Copy original" }))
      .toBeVisible();
    expect(
      screen.getByRole("button", { exact: true, name: "Compose draft" }).all(),
    ).toEqual([]);

    // The head names what shows, and the way back is under the body.
    await expect
      .element(screen.getByRole("button", { name: "Original" }))
      .toBeVisible();
    expect(screen.getByRole("button", { name: "Edited" }).all()).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Show edited" }));
    await expect
      .element(
        screen.getByRole("button", { exact: true, name: "Compose draft" }),
      )
      .toBeVisible();
    expect(screen.getByText("Dishwasher still broken").all()).toEqual([]);

    await userEvent.click(screen.getByRole("button", { name: "Edited" }));
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Revert to Original" }),
    );
    await expect
      .element(
        screen.getByRole("button", { exact: true, name: "Compose draft" }),
      )
      .toBeVisible();
    await expect
      .element(screen.getByText("Dishwasher still broken"))
      .toBeVisible();
    expect(screen.getByRole("button", { name: "Edited" }).all()).toEqual([]);
  });

  test("an edit of a revised message leaves only the Edited menu", async () => {
    const screen = await renderInBrowser(
      <div style={{ width: 560 }}>
        <MessageCardSendsContext value={sends()}>
          <MessageEditSourcesContext
            value={[
              {
                body: "Hi Marcy,\n\nI wanted to let you know that the dishwasher has been out for two weeks now. Would it be possible for someone to come by this week?\n\nThanks so much,\nCasey",
                kind: "email",
                to: "Marcy <marcy@example.com>",
              },
            ]}
          >
            <AssistantMessage part={textPart(EMAIL)} chatId={chatId} />
          </MessageEditSourcesContext>
        </MessageCardSendsContext>
      </div>,
    );

    await expect
      .element(screen.getByRole("button", { name: "More" }))
      .toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    await userEvent.fill(
      screen.getByRole("textbox", { name: "Body" }),
      "Hi Marcy,\n\nCould someone come by Thursday?\n\nCasey",
    );
    await userEvent.click(screen.getByRole("button", { name: /^Done/ }));

    await expect
      .element(screen.getByRole("button", { name: "Edited" }))
      .toBeVisible();
    expect(screen.getByRole("button", { name: "More" }).all()).toEqual([]);
  });

  test("Edit leaves the body's words where they were", async () => {
    const screen = await renderInBrowser(
      <div style={{ width: 560 }}>
        <MessageCardSendsContext value={sends()}>
          <AssistantMessage part={textPart(EMAIL)} chatId={chatId} />
        </MessageCardSendsContext>
      </div>,
    );
    const read = screen
      .getByText("The dishwasher has been out", { exact: false })
      .element()
      .getBoundingClientRect();

    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    const field = screen.getByRole("textbox", { name: "Body" }).element();
    const box = field.getBoundingClientRect();
    const style = getComputedStyle(field);
    // Where the field's text starts: inside its border and padding.
    const left = box.left + parseFloat(style.paddingLeft);
    const top = box.top + parseFloat(style.paddingTop);

    expect(Math.abs(left - read.left)).toBeLessThan(1);
    expect(Math.abs(top - read.top)).toBeLessThan(1);
    expect(
      Math.abs(box.width - parseFloat(style.paddingLeft) * 2 - read.width),
    ).toBeLessThan(1);
  });

  test("an edit kept by Done is there when the card is drawn again", async () => {
    const part = textPart(EMAIL);
    const reply = (
      <div style={{ width: 560 }}>
        <MessageCardSendsContext value={sends()}>
          <AssistantMessage part={part} chatId={chatId} />
        </MessageCardSendsContext>
      </div>
    );
    const first = await renderInBrowser(reply);
    await userEvent.click(first.getByRole("button", { name: "Edit" }));
    await userEvent.fill(
      first.getByRole("textbox", { name: "Body" }),
      "Hi Marcy, does Thursday work?",
    );
    await userEvent.click(first.getByRole("button", { name: /^Done/ }));
    await expect
      .element(first.getByText("Hi Marcy, does Thursday work?"))
      .toBeVisible();
    await first.unmount();

    const again = await renderInBrowser(reply);
    await expect
      .element(again.getByText("Hi Marcy, does Thursday work?"))
      .toBeVisible();
    await expect
      .element(again.getByRole("button", { name: "Edited" }))
      .toBeVisible();
  });

  test("words typed into an open form are still there after the window reloads", async () => {
    const reply = (
      <div style={{ width: 560 }}>
        <MessageCardSendsContext value={sends()}>
          <AssistantMessage part={textPart(EMAIL)} chatId={chatId} />
        </MessageCardSendsContext>
      </div>
    );
    const first = await renderInBrowser(reply);
    await userEvent.click(first.getByRole("button", { name: "Edit" }));
    await userEvent.fill(
      first.getByRole("textbox", { name: "Body" }),
      "Hi Marcy, does Friday work?",
    );
    await first.unmount();

    // A fresh store, as a reloaded window starts with.
    const again = await renderInBrowser(reply);
    await expect
      .element(again.getByRole("textbox", { name: "Body" }))
      .toHaveValue("Hi Marcy, does Friday work?");
    // Only Done saves it to the chat.
    expect(records.read()).toEqual([]);
  });

  test("the form's keys work from its buttons too", async () => {
    const screen = await renderInBrowser(
      <MessageCardSendsContext
        value={{
          doing: vi.fn(() => undefined),
          stateOf: vi.fn(() => undefined),
          press: vi.fn(),
        }}
      >
        <div style={{ width: 560 }}>
          <AssistantMessage part={textPart(EMAIL)} chatId={chatId} />
        </div>
      </MessageCardSendsContext>,
    );
    await screen.getByRole("button", { name: "Edit" }).click();
    screen.getByRole("button", { name: "Bcc" }).element().focus();
    await userEvent.keyboard("{Escape}");
    await expect
      .element(screen.getByRole("button", { name: "Edit" }))
      .toBeVisible();
  });

  test("a message from the right reads from the right", async () => {
    const screen = await renderInBrowser(
      <div style={{ width: 560 }}>
        <AssistantMessage
          part={textPart(
            "```message\n---\nmessage: text\nto: Noor\n---\nمرحبا، كيف حالك؟\n```",
          )}
          chatId={chatId}
        />
      </div>,
    );
    await expect.element(screen.getByText("مرحبا، كيف حالك؟")).toBeVisible();
    expect(
      getComputedStyle(screen.getByText("مرحبا، كيف حالك؟").element())
        .direction,
    ).toBe("rtl");
  });

  test("Escape leaves the form with nothing it typed kept", async () => {
    const screen = await renderInBrowser(
      <div style={{ width: 560 }}>
        <MessageCardSendsContext value={sends()}>
          <AssistantMessage part={textPart(EMAIL)} chatId={chatId} />
        </MessageCardSendsContext>
      </div>,
    );

    await expect.element(screen.getByText(/two weeks now/)).toBeVisible();
    // A click in the words only selects them.
    await userEvent.click(screen.getByText(/two weeks now/));
    expect(screen.getByRole("textbox").all()).toEqual([]);

    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    await userEvent.fill(screen.getByRole("textbox", { name: "Body" }), "Hi");
    await userEvent.keyboard("{Escape}");
    await expect.element(screen.getByText(/two weeks now/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Edited" }).all()).toEqual([]);
  });

  test("once Send is pressed, it shows what Send took", async () => {
    const part = textPart(EMAIL);
    const screen = await renderInBrowser(
      <div style={{ width: 560 }}>
        <MessageCardSendsContext
          value={sends(undefined, {
            body: "Hi Marcy, does Thursday work?",
            subject: "Dishwasher",
          })}
        >
          <AssistantMessage part={part} chatId={chatId} />
        </MessageCardSendsContext>
      </div>,
    );

    await expect
      .element(screen.getByText("Hi Marcy, does Thursday work?"))
      .toBeVisible();
    expect(screen.getByRole("button", { name: "Edited" }).all()).toEqual([]);
  });

  test("with no buttons named, it offers a draft first, then a send and the ways out", async () => {
    const part = textPart(EMAIL);
    const value = sends();
    const screen = await renderInBrowser(
      <div style={{ width: 560 }}>
        <MessageCardSendsContext value={value}>
          <AssistantMessage part={part} chatId={chatId} />
        </MessageCardSendsContext>
      </div>,
    );

    await expect
      .element(screen.getByText("Dishwasher still broken"))
      .toBeVisible();
    await userEvent.click(
      screen.getByRole("button", { exact: true, name: "Compose draft" }),
    );
    expect(value.press).toHaveBeenCalledWith({
      action: "Compose draft",
      messages: [
        {
          body: "Hi Marcy,\n\nThe dishwasher has been out for two weeks now. Could someone come by this week?\n\nThanks,\nCasey",
          card: {
            fence: 0,
            messageId: part.metadata.messageId,
            partId: part.metadata.id,
          },
          kind: "email",
          subject: "Dishwasher still broken",
          to: "Marcy <marcy@example.com>",
        },
      ],
    });

    // The caret joins Send flush, with no rounded corner where they meet.
    const caret = screen
      .getByRole("button", { name: "More actions" })
      .element();
    expect(getComputedStyle(caret).borderTopLeftRadius).toBe("0px");

    await userEvent.click(screen.getByRole("button", { name: "More actions" }));
    await expect
      .element(screen.getByRole("menuitem", { name: /Share/ }))
      .toBeVisible();
    expect(
      screen
        .getByRole("menuitem")
        .elements()
        .map((item) => item.textContent),
    ).toEqual(["Send now", "Share…"]);
    await userEvent.click(screen.getByRole("menuitem", { name: "Send now" }));
    expect(value.press).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: "Send now" }),
    );
  });

  test.each([
    ["message: WhatsApp message\nvia: WhatsApp", "WhatsApp"],
    ["message: support reply\nvia: Zendesk", "Zendesk support reply"],
    ["message: post\nvia: X", "X post"],
  ])("%j heads the card %s", async (header, head) => {
    const screen = await renderInBrowser(
      <div style={{ width: 560 }}>
        <MessageCardSendsContext value={sends()}>
          <AssistantMessage
            chatId={chatId}
            part={textPart(
              `\`\`\`message\n---\n${header}\nto: Maya\n---\nRunning late\n\`\`\``,
            )}
          />
        </MessageCardSendsContext>
      </div>,
    );

    await expect.element(screen.getByText("Maya")).toBeVisible();
    await expect.element(screen.getByText(head)).toBeVisible();
  });

  test("another account is picked from the ones the agent listed, and goes with the press", async () => {
    const value = sends();
    const screen = await renderInBrowser(
      <div style={{ width: 560 }}>
        <MessageCardSendsContext value={value}>
          <AssistantMessage
            chatId={chatId}
            part={textPart(
              EMAIL.replace(
                "to: Marcy",
                "from:\n- Work <casey@lakeside.example>\n- casey@example.com\nto: Marcy",
              ),
            )}
          />
        </MessageCardSendsContext>
      </div>,
    );

    await userEvent.click(
      screen.getByRole("button", {
        name: "From Work <casey@lakeside.example>",
      }),
    );
    await userEvent.click(
      screen.getByRole("menuitemcheckbox", { name: "casey@example.com" }),
    );
    await expect
      .element(screen.getByRole("button", { name: "From casey@example.com" }))
      .toBeVisible();
    // The menu shows what was picked, so the card isn't also called edited.
    expect(screen.getByRole("button", { name: "Edited" }).all()).toEqual([]);
    await userEvent.click(
      screen.getByRole("button", { exact: true, name: "Compose draft" }),
    );
    expect(value.press.mock.lastCall?.[0].messages[0]?.from).toBe(
      "casey@example.com",
    );
  });

  test("an edit from a build that read no account leaves the one the card names", async () => {
    const part = textPart(
      EMAIL.replace("to: Marcy", "from: casey@example.com\nto: Marcy"),
    );
    records.edit({
      card: { fence: 0, partId: part.metadata.id },
      words: { body: "Does Thursday work?", kind: "email" },
    });
    const screen = await renderInBrowser(
      <div style={{ width: 560 }}>
        <MessageCardSendsContext value={sends()}>
          <AssistantMessage chatId={chatId} part={part} />
        </MessageCardSendsContext>
      </div>,
    );
    await expect.element(screen.getByText("Does Thursday work?")).toBeVisible();
    await expect.element(screen.getByText("casey@example.com")).toBeVisible();
  });

  test("with an empty list of buttons, it only copies", async () => {
    const screen = await renderInBrowser(
      <div style={{ width: 560 }}>
        <MessageCardSendsContext value={sends()}>
          <AssistantMessage
            chatId={chatId}
            part={textPart(
              EMAIL.replace("message: email", "message: email\nactions: []"),
            )}
          />
        </MessageCardSendsContext>
      </div>,
    );

    await expect
      .element(screen.getByRole("button", { exact: true, name: "Copy" }))
      .toBeVisible();
    expect(
      screen.getByRole("button", { name: /^(Compose draft|Send|More)/ }).all(),
    ).toEqual([]);
  });

  test.each([
    ["Drafted", "Drafted Mar 5, 2024"],
    ["Scheduled for Monday, 9 AM", "Scheduled for Monday, 9 AM"],
  ])("once the agent marks it %s, it says so", async (as, words) => {
    const part = textPart(EMAIL);
    const screen = await renderInBrowser(
      <div style={{ width: 560 }}>
        <MessageCardSendsContext value={sends()}>
          <AssistantMessage
            chatId={chatId}
            part={{
              ...part,
              metadata: {
                ...part.metadata,
                messagesDone: [
                  {
                    as,
                    asked: StoreId.newMessageId(),
                    at: "2024-03-05T11:31:00.000Z",
                    fence: 0,
                  },
                ],
              },
            }}
          />
        </MessageCardSendsContext>
      </div>,
    );

    await expect.element(screen.getByText(words)).toBeVisible();
    expect(
      screen.getByRole("button", { exact: true, name: "Compose draft" }).all(),
    ).toEqual([]);
  });

  test("while its fence streams in, it shows no Copy or Send", async () => {
    const screen = await renderInBrowser(
      <div style={{ width: 560 }}>
        <MessageCardSendsContext value={sends()}>
          <AssistantMessage
            chatId={chatId}
            part={{
              ...textPart(EMAIL.replace(/```$/, "")),
              state: "streaming",
            }}
          />
        </MessageCardSendsContext>
      </div>,
    );

    await expect
      .element(screen.getByText("Dishwasher still broken"))
      .toBeVisible();
    expect(
      screen.getByRole("button", { name: /^(Copy|Compose draft)$/ }).all(),
    ).toEqual([]);
  });

  test("once its fence closes, its buttons show while the reply streams on, and an edit begun then survives the reply settling", async () => {
    const value = sends();
    const second = EMAIL.replace("Hi Marcy", "Hello again Marcy");
    const part = textPart(`${EMAIL}\n\n${second}`);
    const draw = (state: "done" | "streaming", text: string) => (
      <div style={{ width: 560 }}>
        <MessageCardSendsContext value={value}>
          <AssistantMessage chatId={chatId} part={{ ...part, state, text }} />
        </MessageCardSendsContext>
      </div>
    );
    const screen = await renderInBrowser(
      draw("streaming", part.text.replace(/```$/, "")),
    );

    await expect
      .element(
        screen.getByRole("button", { exact: true, name: "Compose draft" }),
      )
      .toBeVisible();
    expect(
      screen.getByRole("button", { exact: true, name: "Compose draft" }).all(),
    ).toHaveLength(1);

    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    await userEvent.fill(
      screen.getByRole("textbox", { name: "Body" }),
      "Hi Marcy, any news?",
    );
    await screen.rerender(draw("done", part.text));

    await expect
      .element(screen.getByText("Hello again Marcy,", { exact: false }))
      .toBeVisible();
    // The second card's Send, which shows once the reply has settled; the
    // first is in its form, with Cancel and Done instead.
    await expect
      .poll(() =>
        screen
          .getByRole("button", { exact: true, name: "Compose draft" })
          .all(),
      )
      .toHaveLength(1);
    await expect
      .element(screen.getByRole("textbox", { name: "Body" }))
      .toHaveValue("Hi Marcy, any news?");
  });

  test("while its turn runs, the buttons wait", async () => {
    const screen = await renderInBrowser(
      <div style={{ width: 560 }}>
        <MessageCardSendsContext value={sends("Compose draft")}>
          <AssistantMessage part={textPart(EMAIL)} chatId={chatId} />
        </MessageCardSendsContext>
      </div>,
    );

    await expect
      .element(
        screen.getByRole("button", { exact: true, name: "Compose draft" }),
      )
      .toBeDisabled();
  });

  test("a form open as its turn goes on keeps its words and saves none until the turn is over", async () => {
    const part = textPart(EMAIL);
    const draw = (doing?: string) => (
      <div style={{ width: 560 }}>
        <MessageCardSendsContext value={sends(doing)}>
          <AssistantMessage part={part} chatId={chatId} />
        </MessageCardSendsContext>
      </div>
    );
    const screen = await renderInBrowser(draw());
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    const body = screen.getByRole("textbox", { name: "Body" });
    await userEvent.fill(body, "Hi Marcy, any news?");
    await screen.rerender(draw("Compose draft"));

    await expect
      .element(screen.getByRole("button", { name: /^Done/ }))
      .toBeDisabled();
    await userEvent.click(body);
    await userEvent.keyboard("{ControlOrMeta>}{Enter}{/ControlOrMeta}");
    expect(records.read()).toEqual([]);

    await screen.rerender(draw());
    await userEvent.click(screen.getByRole("button", { name: /^Done/ }));
    expect(records.read()).toMatchObject([{ body: "Hi Marcy, any news?" }]);
  });

  test("once marked sent, it shows what went out over an edit made after", async () => {
    const part = textPart(EMAIL);
    records.edit({
      card: { fence: 0, partId: part.metadata.id },
      words: { body: "Too late.", kind: "email" },
    });
    const screen = await renderInBrowser(
      <div style={{ width: 560 }}>
        <MessageCardSendsContext
          value={sends(undefined, { body: "Does Thursday work?" }, "done")}
        >
          <AssistantMessage
            chatId={chatId}
            part={{
              ...part,
              metadata: {
                ...part.metadata,
                messagesDone: [
                  {
                    as: "Sent",
                    asked: StoreId.newMessageId(),
                    at: "2024-03-05T11:31:00.000Z",
                    fence: 0,
                  },
                ],
              },
            }}
          />
        </MessageCardSendsContext>
      </div>,
    );

    await expect.element(screen.getByText("Does Thursday work?")).toBeVisible();
    expect(screen.getByText("Too late.").all()).toEqual([]);
  });

  test("once marked sent, it says when and opens the sent email", async () => {
    const part = textPart(EMAIL);
    const screen = await renderInBrowser(
      <div style={{ width: 560 }}>
        <MessageCardSendsContext value={sends()}>
          <AssistantMessage
            chatId={chatId}
            part={{
              ...part,
              metadata: {
                ...part.metadata,
                messagesSent: [
                  {
                    asked: StoreId.newMessageId(),
                    at: "2024-03-05T11:31:00.000Z",
                    fence: 0,
                    link: "https://mail.google.com/mail/u/0/#sent/19ad",
                  },
                ],
              },
            }}
          />
        </MessageCardSendsContext>
      </div>,
    );

    await expect.element(screen.getByText("Sent Mar 5, 2024")).toBeVisible();
    await expect(ariaSnapshot(screen.locator)).resolves.toMatchInlineSnapshot(`
      "- paragraph: Here's a note for Marcy.
      - text: To Marcy
      - button "marcy@example.com"
      - text: Subject Dishwasher still broken
      - button "Copy subject"
      - paragraph: Hi Marcy, The dishwasher has been out for two weeks now. Could someone come by this week? Thanks, Casey
      - button "Copy body"
      - text: Sent Mar 5, 2024
      - button "Copy"
      - button "Open in Gmail""
    `);
  });
});

describe("a message that is a new version of an earlier one", () => {
  const WORDY =
    "I am writing to you today in order to express my very strong interest in the Marketing Coordinator position that I saw posted on your website. I truly believe that I would be a really great fit for this role because of the fact that I have basically spent the last four years working in marketing at a small nonprofit organization.";
  const TIGHT =
    "I am writing to express my strong interest in the Marketing Coordinator position posted on your website. I would be a great fit for this role because I have spent the last four years working in marketing at a small nonprofit organization.";
  const reply = (body: string) =>
    textPart(
      ["Here it is.", "", "```message", "message: other", "", body, "```"].join(
        "\n",
      ),
    );

  const renderReply = (body: string, sources: readonly ComparedMessage[]) =>
    renderInBrowser(
      <div style={{ width: 560 }}>
        <MessageEditSourcesContext value={sources}>
          <AssistantMessage chatId={chatId} part={reply(body)} />
        </MessageEditSourcesContext>
      </div>,
    );

  const wordy: ComparedMessage = { body: WORDY, kind: "other" };

  test("tints new words until Hide Changes, and copies the original", async () => {
    const screen = await renderReply(
      "I am writing to express my strong interest in the Marketing Coordinator role on your website. I would be a great fit for this role because I have spent four years working in marketing at a small nonprofit organization.",
      [wordy],
    );

    await expect
      .element(screen.getByRole("button", { name: "More" }))
      .toBeVisible();
    const edits = screen.container.querySelectorAll(".message-edit");
    expect([...edits].map((edit) => edit.textContent)).toMatchInlineSnapshot(`
      [
        "role",
      ]
    `);
    const tint = () => getComputedStyle(edits[0] as Element).backgroundColor;
    // With the pointer off the card.
    await userEvent.hover(screen.getByText("Here it is."));
    expect(tint()).not.toBe("rgba(0, 0, 0, 0)");

    await userEvent.hover(edits[0] as HTMLElement);
    await expect
      .element(screen.getByRole("tooltip"))
      .toMatchTextContent(/^Previously\s*position that I saw posted$/);

    await userEvent.click(screen.getByRole("button", { name: "More" }));
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Hide Changes" }),
    );
    await expect.poll(tint).toBe("rgba(0, 0, 0, 0)");

    await userEvent.click(screen.getByRole("button", { name: "More" }));
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Show Changes" }),
    );
    await expect.poll(tint).not.toBe("rgba(0, 0, 0, 0)");

    const writeText = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockResolvedValue();
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Copy Original" }),
    );
    expect(writeText).toHaveBeenCalledWith(WORDY);
  });

  test("takes the agent's last draft on a second pass", async () => {
    const second =
      "I would love to join you as Marketing Coordinator. I have spent the last four years working in marketing at a small nonprofit organization.";
    const screen = await renderReply(second, [
      { body: TIGHT, kind: "other" },
      wordy,
    ]);

    const writeText = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockResolvedValue();
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Copy Original" }),
    );
    expect(writeText).toHaveBeenCalledWith(TIGHT);
  });

  test("keeps the original but marks no words in a rewrite", async () => {
    const screen = await renderReply(
      "Your Marketing Coordinator opening caught my eye. For the last four years working in marketing at a small nonprofit organization, I ran every social account and doubled what we raised each spring, which is the work I want to keep doing.",
      [wordy],
    );

    await userEvent.click(screen.getByRole("button", { name: "More" }));
    await expect
      .element(screen.getByRole("menuitem", { name: "Copy Original" }))
      .toBeVisible();
    expect(screen.getByRole("menuitem", { name: /Changes/ }).all()).toEqual([]);
    expect(screen.container.querySelector(".message-edit")).toBeNull();
  });
});

describe("messages written together", () => {
  function sends(): NonNullable<
    React.ContextType<typeof MessageCardSendsContext>
  > {
    return {
      doing: vi.fn(() => undefined),
      stateOf: vi.fn(() => undefined),
      press:
        vi.fn<
          (pressed: SessionMessageDataPart.MessageActionDataPart) => void
        >(),
    };
  }
  const fence = (header: string[], body: string) =>
    ["```message", "---", ...header, "---", body, "```"].join("\n");
  const post = (body: string, ...more: string[]) =>
    fence(["message: post", "via: X", ...more], body);
  const email = (name: string, ...more: string[]) =>
    fence(
      [
        "message: email",
        `to: ${name} <${name.toLowerCase()}@example.com>`,
        "subject: Annual price",
        ...more,
      ],
      `Hi ${name}, what would ten seats cost?`,
    );
  const EMAILS = [
    "One for each.",
    email(
      "Ann",
      "title: Emails to 3 vendors",
      "together: [Compose all, Send all]",
    ),
    email("Ben"),
    email("Cal"),
    "Tell me if any should be shorter.",
  ].join("\n\n");

  test("a thread is one card whose button takes every post in order", async () => {
    const value = sends();
    const part = textPart(
      [
        "Here’s the thread.",
        post("First post", "title: X thread", "together:", "  - Compose draft"),
        post("Second post"),
        "And one on its own:",
        post("Alone"),
      ].join("\n\n"),
    );
    const screen = await renderInBrowser(
      <div style={{ width: 560 }}>
        <MessageCardSendsContext value={value}>
          <AssistantMessage part={part} chatId={chatId} />
        </MessageCardSendsContext>
      </div>,
    );

    await expect.element(screen.getByText("X thread")).toBeVisible();
    // The one after the words between keeps a card and a Send of its own.
    expect(
      screen.getByRole("button", { exact: true, name: "Send" }).all(),
    ).toHaveLength(1);
    await userEvent.click(
      screen.getByRole("button", { exact: true, name: "Compose draft" }),
    );
    expect(value.press).toHaveBeenCalledWith({
      action: "Compose draft",
      messages: ["First post", "Second post"].map((body, at) => ({
        body,
        card: {
          fence: at,
          messageId: part.metadata.messageId,
          partId: part.metadata.id,
        },
        kind: "post",
        via: "X",
      })),
    });
  });

  describe("blanks", () => {
    const BLANKS = [
      "```message",
      "---",
      "message: email",
      "to: Marcy <marcy@example.com>",
      "subject: Visit on [day]",
      "---",
      "Could someone come by on [day] around [time]? The code is rows[key].",
      "```",
    ].join("\n");
    const show = async (reply = BLANKS) => {
      const value = sends();
      const screen = await renderInBrowser(
        <div style={{ width: 560 }}>
          <MessageCardSendsContext value={value}>
            <AssistantMessage chatId={chatId} part={textPart(reply)} />
          </MessageCardSendsContext>
        </div>,
      );
      return { screen, value };
    };
    const field =
      (screen: Awaited<ReturnType<typeof show>>["screen"]) => (name: string) =>
        screen.getByRole("textbox", { exact: true, name });

    test("each is typed over where it stands, Tab going to the next", async () => {
      const { screen, value } = await show();
      const blank = field(screen);

      await userEvent.click(blank("day").nth(0));
      await userEvent.keyboard("Tuesday{Tab}");
      await expect.element(screen.getByText("Visit on Tuesday")).toBeVisible();
      await userEvent.click(blank("day"));
      await userEvent.keyboard("Tuesday{Tab}10 AM{Enter}");
      await expect
        .element(
          screen.getByText(
            "Could someone come by on Tuesday around 10 AM? The code is rows[key].",
          ),
        )
        .toBeVisible();

      // Enter in the last one went to the card's button.
      await userEvent.keyboard("{Enter}");
      expect(
        vi.mocked(value.press).mock.lastCall?.[0].messages[0],
      ).toMatchObject({
        body: "Could someone come by on Tuesday around 10 AM? The code is rows[key].",
        subject: "Visit on Tuesday",
      });
    });

    test("one on each side of a link is filled with the link left as it was", async () => {
      const { screen, value } = await show(
        [
          "```message",
          "---",
          "message: email",
          "to: Marcy <marcy@example.com>",
          "---",
          "Ask [their name] for [the menu](https://example.com/menu) by [day].",
          "```",
        ].join("\n"),
      );
      await userEvent.click(field(screen)("their name"));
      await userEvent.keyboard("Ana{Enter}Friday{Enter}{Enter}");
      await expect
        .element(screen.getByRole("link", { name: "the menu" }))
        .toBeVisible();
      expect(
        vi.mocked(value.press).mock.lastCall?.[0].messages[0],
      ).toMatchObject({
        body: "Ask Ana for [the menu](https://example.com/menu) by Friday.",
      });
    });

    test("a button goes to one left first, and pressed again goes ahead", async () => {
      const { screen, value } = await show();
      const blank = field(screen);

      await userEvent.click(
        screen.getByRole("button", { name: "More actions" }),
      );
      await userEvent.click(screen.getByRole("menuitem", { name: "Send now" }));
      await expect.element(screen.getByText("3 blanks left")).toBeVisible();
      await expect.element(blank("day").nth(0)).toHaveFocus();
      expect(value.press).not.toHaveBeenCalled();

      // Filling one asks once more for the rest.
      await userEvent.keyboard("Tuesday");
      const draft = screen.getByRole("button", {
        exact: true,
        name: "Compose draft",
      });
      await userEvent.click(draft);
      await expect.element(screen.getByText("2 blanks left")).toBeVisible();
      expect(value.press).not.toHaveBeenCalled();
      await userEvent.click(draft);
      expect(value.press).toHaveBeenCalledWith(
        expect.objectContaining({ action: "Compose draft" }),
      );
    });
  });

  test("a drafted card offers the step left, and its press says what was made", async () => {
    const part = textPart(EMAIL);
    const link = "https://mail.example.com/drafts/19ad";
    const drafted = {
      ...part,
      metadata: {
        ...part.metadata,
        messagesDone: [
          {
            as: "Drafted",
            asked: StoreId.newMessageId(),
            at: "2024-03-05T11:31:00.000Z",
            fence: 0,
            link,
            next: "Send now",
          },
        ],
      },
    };
    const card = (value: ReturnType<typeof sends>) => (
      <div style={{ width: 560 }}>
        <MessageCardSendsContext value={value}>
          <AssistantMessage chatId={chatId} part={drafted} />
        </MessageCardSendsContext>
      </div>
    );
    // The turn that saved the draft is still finishing.
    const value = { ...sends(), doing: () => "Compose draft" };
    const screen = await renderInBrowser(card(value));

    await userEvent.click(
      screen.getByRole("button", { exact: true, name: "Send now" }),
    );
    expect(value.press).toHaveBeenCalledWith({
      action: "Send now",
      messages: [expect.objectContaining({ done: { as: "Drafted", link } })],
    });

    await screen.rerender(card({ ...sends(), doing: () => "Send now" }));
    await expect
      .element(screen.getByRole("button", { name: "Send now" }))
      .toBeDisabled();
  });

  test("the account a set goes from is picked once for them all, one that names none included", async () => {
    const value = sends();
    const screen = await renderInBrowser(
      <div style={{ width: 560 }}>
        <MessageCardSendsContext value={value}>
          <AssistantMessage
            chatId={chatId}
            part={textPart(
              EMAILS.replace(
                "message: email",
                "message: email\nfrom: [work@example.com, home@example.com]",
              ),
            )}
          />
        </MessageCardSendsContext>
      </div>,
    );
    const taken = () =>
      vi
        .mocked(value.press)
        .mock.lastCall?.[0].messages.map((message) => message.from);
    const all = screen.getByRole("button", {
      exact: true,
      name: "Compose all",
    });

    await userEvent.click(all);
    expect(taken()).toEqual(Array(3).fill("work@example.com"));
    await userEvent.click(
      screen.getByRole("button", { name: "From work@example.com" }),
    );
    await userEvent.click(
      screen.getByRole("menuitemcheckbox", { name: "home@example.com" }),
    );
    await userEvent.click(all);
    expect(taken()).toEqual(Array(3).fill("home@example.com"));
  });

  test("one each: a row's button is for it alone, and all skips one already done", async () => {
    const value = sends();
    const part = textPart(EMAILS);
    const screen = await renderInBrowser(
      <div style={{ width: 560 }}>
        <MessageCardSendsContext value={value}>
          <AssistantMessage
            chatId={chatId}
            part={{
              ...part,
              metadata: {
                ...part.metadata,
                messagesDone: [
                  {
                    as: "Drafted",
                    asked: StoreId.newMessageId(),
                    at: "2024-03-05T11:31:00.000Z",
                    fence: 2,
                  },
                ],
              },
            }}
          />
        </MessageCardSendsContext>
      </div>,
    );
    const press = vi.mocked(value.press);
    const taken = () =>
      press.mock.lastCall?.[0].messages.map(({ body, card }) => [
        card.fence,
        body,
      ]);

    await expect.element(screen.getByText("Drafted Mar 5, 2024")).toBeVisible();
    // The subject they share is said once, for them all.
    expect(screen.getByText("Annual price").all()).toHaveLength(1);
    const drafts = screen.getByRole("button", {
      exact: true,
      name: "Compose draft",
    });
    expect(drafts.all()).toHaveLength(2);
    await userEvent.click(drafts.nth(1));
    expect(taken()).toEqual([[1, "Hi Ben, what would ten seats cost?"]]);

    await userEvent.click(
      screen.getByRole("button", { exact: true, name: "Edit" }).nth(0),
    );
    await userEvent.fill(
      screen.getByRole("textbox", { name: "Body" }),
      "Hi Ann, and for twelve?",
    );
    // Nothing goes for them all while one is half edited.
    await expect
      .element(screen.getByRole("button", { exact: true, name: "Compose all" }))
      .toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: /^Done/ }));
    await userEvent.click(
      screen.getByRole("button", { exact: true, name: "Compose all" }),
    );
    expect(press.mock.lastCall?.[0].action).toBe("Compose all");
    expect(taken()).toEqual([
      [0, "Hi Ann, and for twelve?"],
      [1, "Hi Ben, what would ten seats cost?"],
    ]);
  });
});

describe("links in a message", () => {
  const slack = (body: string) =>
    [
      "```message",
      "---",
      'to: "#growth"',
      "message: Slack message",
      "---",
      body,
      "```",
    ].join("\n");

  test("read as their labels, and copy as links", async () => {
    const screen = await renderInBrowser(
      <AssistantMessage
        chatId={chatId}
        part={textPart(
          slack("Ana: [the menu](https://example.com/menu)\nAsk [Name] & Leo"),
        )}
      />,
    );
    await expect
      .element(screen.getByRole("link", { name: "the menu" }))
      .toHaveAttribute("href", "https://example.com/menu");
    expect(screen.container.textContent).not.toContain("](");

    const write = vi.spyOn(navigator.clipboard, "write").mockResolvedValue();
    await userEvent.click(
      screen.getByRole("button", { exact: true, name: "Copy" }),
    );
    const item = write.mock.calls[0]?.[0][0];
    const read = async (type: string) => (await item?.getType(type))?.text();
    expect(await read("text/plain")).toBe(
      "Ana: the menu (https://example.com/menu)\nAsk [Name] & Leo",
    );
    expect(await read("text/html")).toBe(
      'Ana: <a href="https://example.com/menu">the menu</a><br>Ask [Name] &amp; Leo',
    );
  });
});

describe("two wordings of one message in a reply", () => {
  const wording = (body: string, to = "Dana") =>
    `\`\`\`message\n---\nmessage: text\nto: ${to}\n---\n${body}\n\`\`\``;
  const TEXT = [
    "My pick:",
    wording("Friday works. I'll bring the soup."),
    "Shorter:",
    wording("Friday works."),
    "And for Lee:",
    wording("Dana is in for Friday.", "Lee"),
  ].join("\n\n");
  const drawn = async (
    metadata: Record<string, unknown>,
    doing: (card: { fence: number }) => string | undefined = () => undefined,
  ) => {
    const part = textPart(TEXT);
    return renderInBrowser(
      <div style={{ width: 560 }}>
        <MessageCardSendsContext
          value={{ doing, press: vi.fn(), stateOf: () => undefined }}
        >
          <AssistantMessage
            chatId={chatId}
            part={{ ...part, metadata: { ...part.metadata, ...metadata } }}
          />
        </MessageCardSendsContext>
      </div>,
    );
  };

  test("fold to the one sent, and open again with its button", async () => {
    const screen = await drawn({
      messagesDone: [
        {
          as: "Sent",
          asked: StoreId.newMessageId(),
          at: "2024-03-05T11:31:00.000Z",
          fence: 0,
        },
      ],
    });
    const sends = screen.getByRole("button", { exact: true, name: "Send" });
    // Only the message to someone else still offers it.
    await expect.element(sends).toHaveLength(1);
    await userEvent.click(
      screen.getByRole("button", { name: "Friday works. Show" }),
    );
    await expect.element(sends).toHaveLength(2);
  });

  test("wait while one is being sent", async () => {
    const screen = await drawn({}, ({ fence }) =>
      fence === 0 ? "Send" : undefined,
    );
    const sends = screen.getByRole("button", { name: /Send$/ });
    await expect.element(sends).toHaveLength(3);
    expect(
      sends.elements().map((each) => each.hasAttribute("disabled")),
    ).toEqual([true, true, false]);
  });
});
