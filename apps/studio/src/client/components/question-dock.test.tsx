import { rpcClient } from "@/client/rpc/client";
import {
  ChatIdSchema,
  type ChooseQuestion,
  StoreId,
} from "@instrument-org/workspace/client";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { renderWithProviders } from "../../tests/render";
import { takeLeft } from "../lib/carry";
import { answeredKey } from "./message-part/tool-choose";
import { QuestionDock, useQuestionDock } from "./question-dock";

function Dock() {
  return <QuestionDock dock={useQuestionDock(chatId)} />;
}

const chatId = ChatIdSchema.parse("test-chat");

const card = (question: string): ChooseQuestion[] => [
  { choices: [{ label: "Yes" }, { label: "No" }], header: "", question },
];

/** Renders the dock with the chat's open asks as given. */
function withAsks(asks: Record<string, unknown>[]) {
  const rendered = renderWithProviders(<Dock />);
  rendered.queryClient.setQueryData(
    rpcClient.workspace.chats.live.asks.experimental_liveOptions({
      input: { id: chatId },
    }).queryKey,
    asks.map((ask, index) => ({
      answerable: true,
      askedAt: new Date(index),
      askers: [
        { partId: StoreId.newPartId(), sessionId: StoreId.newSessionId() },
      ],
      computer: "Studio Mac",
      here: true,
      id: `ask-${index}`,
      kind: "question",
      messageId: StoreId.newMessageId(),
      ...ask,
    })) as never,
  );
  return rendered;
}

it("shows the first of the turn's questions, and how many are waiting", async () => {
  const { container } = withAsks([
    { card: card("Which planet?"), question: "Which planet?" },
    { card: card("Which moon?"), question: "Which moon?" },
  ]);

  await waitFor(() => {
    expect(container.textContent).toContain("Which planet?");
  });
  expect(container.textContent).toContain("1 of 2");
  expect(container.textContent).not.toContain("Which moon?");
});

it.each([
  { card: undefined, name: "one an earlier build asked, under its call" },
  { answerable: false, name: "one already answered" },
])("passes over $name", async (ask) => {
  const { container } = withAsks([
    { card: card("Which planet?"), question: "Which planet?", ...ask },
    { card: card("Which moon?"), question: "Which moon?" },
  ]);

  await waitFor(() => {
    expect(container.textContent).toContain("Which moon?");
  });
  expect(container.textContent).not.toContain("Which planet?");
  expect(container.textContent).not.toContain("1 of");
});

it("moves on to the next question once one is answered", async () => {
  const { container } = withAsks([
    { card: card("Which planet?"), question: "Which planet?" },
    { card: card("Which moon?"), question: "Which moon?" },
  ]);
  await waitFor(() => {
    expect(container.textContent).toContain("Which planet?");
  });

  fireEvent.click(screen.getByRole("radio", { name: "Yes" }));

  await waitFor(() => {
    expect(container.textContent).toContain("Which moon?");
  });
  expect(container.textContent).not.toContain("1 of");
});

it("folds the last card away once it is answered, holding the pick as it goes", async () => {
  const { container } = withAsks([
    { card: card("Which planet?"), question: "Which planet?" },
  ]);
  await waitFor(() => {
    expect(container.textContent).toContain("Which planet?");
  });

  const yes = screen.getByRole("radio", { name: "Yes" });
  yes.focus();
  fireEvent.click(yes);

  const folding = container.firstElementChild;
  await waitFor(() => {
    expect(folding?.hasAttribute("inert")).toBe(true);
  });
  // The keyboard leaves with it, for the reply box to take.
  expect(folding?.contains(document.activeElement)).toBe(false);
  expect(folding?.className).toContain("grid-rows-[0fr]");
  expect(
    screen
      .getByRole("radio", { hidden: true, name: "Yes" })
      .getAttribute("aria-checked"),
  ).toBe("true");
  await waitFor(() => {
    expect(container.textContent).toBe("");
  });
});

it("shows the card again when it asks again, its answer never taken", async () => {
  const asked = { card: card("Which planet?"), question: "Which planet?" };
  const { container, queryClient } = withAsks([asked]);
  await waitFor(() => {
    expect(container.textContent).toContain("Which planet?");
  });
  const { queryKey } =
    rpcClient.workspace.chats.live.asks.experimental_liveOptions({
      input: { id: chatId },
    });
  const [ask] = queryClient.getQueryData<object[]>(queryKey) ?? [];
  const show = (extra: object) => {
    act(() => {
      queryClient.setQueryData(queryKey, [{ ...ask, ...extra }] as never);
    });
  };

  // Once while it is first asked, and once more after it asked again.
  for (const away of [undefined, { away: { by: "Laptop" } }]) {
    fireEvent.click(screen.getByRole("radio", { name: "Yes" }));
    // The answered card in the chat takes the docked one's place.
    await waitFor(() => {
      expect(takeLeft(answeredKey("ask-0"))).toBeDefined();
    });
    show({ ...away, answerable: false });
    await waitFor(() => {
      expect(container.textContent).toBe("");
    });
    show({ away: { by: "Laptop" } });
    await waitFor(() => {
      expect(container.textContent).toContain("Please answer again.");
    });
    expect(container.querySelector(".invisible")).toBeNull();
  }
});

it("names the question up on the card for a reply sent under it", async () => {
  const read = vi.fn<(question: unknown) => void>();
  const onScreen = () => read.mock.lastCall?.[0];
  function Read() {
    const dock = useQuestionDock(chatId);
    read(dock.questionOnScreen());
    return <QuestionDock dock={dock} />;
  }
  const rendered = renderWithProviders(<Read />);
  rendered.queryClient.setQueryData(
    rpcClient.workspace.chats.live.asks.experimental_liveOptions({
      input: { id: chatId },
    }).queryKey,
    [
      {
        answerable: true,
        askedAt: new Date(0),
        askers: [
          { partId: StoreId.newPartId(), sessionId: StoreId.newSessionId() },
        ],
        card: [...card("Which planet?"), ...card("Which moon?")],
        computer: "Studio Mac",
        here: true,
        id: "ask-0",
        kind: "question",
        messageId: StoreId.newMessageId(),
        question: "Which planet?",
      },
    ] as never,
  );
  await waitFor(() => {
    expect(onScreen()).toEqual({
      at: 1,
      choices: ["Yes", "No"],
      of: 2,
      text: "Which planet?",
    });
  });

  // Both questions' rows are drawn, the second's inert until it is on show.
  fireEvent.click(screen.getAllByRole("radio", { name: "Yes" })[0]!);
  await waitFor(() => {
    rendered.rerender(<Read />);
    expect(onScreen()).toMatchObject({ at: 2, text: "Which moon?" });
  });
});
