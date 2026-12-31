import { rpcClient } from "@/client/rpc/client";
import {
  ChatIdSchema,
  type ChooseQuestion,
  StoreId,
} from "@instrument-org/workspace/client";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  renderWithDefaultStore,
  renderWithProviders,
} from "../../../tests/render";
import {
  forgetQuestionCardDraftsAtom,
  PICK_SHOWN_MS,
  QuestionCard,
  ToolChoose,
} from "./tool-choose";

const dictation = vi.hoisted(() => ({
  options: undefined as
    | undefined
    | { finishOnUnmount?: boolean; onText: (text: string) => void },
}));
// The hook itself, with what the card last asked of it to hand.
vi.mock(import("@/client/hooks/use-dictation"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    useDictation: (options) => {
      dictation.options = options;
      return actual.useDictation(options);
    },
  };
});

const ONE: ChooseQuestion[] = [
  {
    choices: [{ label: "React" }, { label: "Vue" }],
    header: "Framework",
    question: "Which one?",
  },
];

// `tool-choose` stands in for every body here: the guard it trips is the one
// they all have, so what is under test is the empty body rather than the
// scaffolding. It answers over RPC, so it renders with the app's providers.
// Input and output are what the records hold, which an earlier build wrote
// in its own shape, so they are typed as loosely as a record is.
const part = (input?: unknown, output?: unknown) =>
  ({
    input,
    metadata: {
      id: partId,
      messageId: StoreId.newMessageId(),
      sessionId,
    },
    output,
    state: output
      ? "output-available"
      : input
        ? "input-available"
        : "input-streaming",
    toolCallId: "call-1",
    type: "tool-choose",
  }) as unknown as Parameters<typeof ToolChoose>[0]["part"];

const partId = StoreId.newPartId();
const sessionId = StoreId.newSessionId();

const chatId = ChatIdSchema.parse("test-task");

/** The card's words as a screen reader has them, without the marks it hides. */
function spoken(container: HTMLElement) {
  const copy = container.cloneNode(true) as HTMLElement;
  for (const hidden of copy.querySelectorAll("[aria-hidden]")) {
    hidden.remove();
  }
  return copy.textContent;
}

describe("ToolChoose", () => {
  // The card goes up by the composer once the turn is over; drawn here as the
  // call streams in, it showed in the chat first and then jumped down. Its
  // question is a line from the start, so the chat is never blank before it.
  it.each([
    { input: undefined, name: "nothing before its input arrives", text: "" },
    {
      input: { questions: ONE },
      name: "its question alone once its input is in",
      text: "Which one?",
    },
  ])("draws $name", ({ input, text }) => {
    const { container } = renderWithProviders(
      <ToolChoose part={part(input)} chatId={chatId} />,
    );

    expect(container.textContent).toBe(text);
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
  });

  /** Renders the card with the chat's open asks as given. */
  function withAsks(
    asks: ({ askers: { partId: string; sessionId: string }[] } & Record<
      string,
      unknown
    >)[],
    output: unknown = { asked: true },
  ) {
    const rendered = renderWithProviders(
      <ToolChoose part={part({ questions: ONE }, output)} chatId={chatId} />,
    );
    rendered.queryClient.setQueryData(
      rpcClient.workspace.chats.live.asks.experimental_liveOptions({
        input: { id: chatId },
      }).queryKey,
      asks.map((ask) => ({
        answerable: true,
        askedAt: new Date(0),
        computer: "Studio Mac",
        here: true,
        id: "ask-1",
        kind: "question",
        messageId: StoreId.newMessageId(),
        question: "Which one?",
        questions: ["Which one?"],
        ...ask,
      })) as never,
    );
    return rendered;
  }

  it("offers the choices while its card is open on the chat", async () => {
    const { container } = withAsks([{ askers: [{ partId, sessionId }] }]);

    await waitFor(() => {
      expect(screen.getAllByRole("radio")).toHaveLength(2);
    });
    expect(screen.getByLabelText("Your own answer")).toBeDefined();
    expect(container.textContent).not.toContain("No answer");
  });

  it("draws an answer given on another device as given, waiting for the computer that asked", async () => {
    const { container } = withAsks([
      {
        answerable: false,
        answered: {
          answer: { replies: [{ picked: ["Vue"] }] },
          by: "Sam’s iPhone",
          taken: false,
        },
        askers: [{ partId, sessionId }],
        here: false,
      },
    ]);

    await waitFor(() => {
      expect(container.textContent).toContain(
        "You answered from Sam’s iPhone. Studio Mac needs to be on for it to take effect.",
      );
    });
    expect(container.textContent).toContain("Vue");
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
    expect(container.textContent).not.toContain("No answer");
  });

  // Stopped, or asked again past: nothing will take an answer, and a row to
  // click would read as the conversation ignoring them.
  it("says the card ended once it closed unanswered", async () => {
    const { container } = withAsks([]);

    await waitFor(() => {
      expect(container.textContent).toContain("No answer");
    });
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
    expect(container.querySelectorAll("input")).toHaveLength(0);
    expect(container.textContent).toContain("Which one?");
  });

  it("says a card closed by a reply typed in the chat was answered there, with no numbers", async () => {
    const { container } = withAsks([], { asked: true, inReply: true });

    await waitFor(() => {
      expect(spoken(container)).toBe(
        "Which one?ReactVueAnswered in your reply",
      );
    });
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
  });

  it("says a card the agent took down is no longer needed, while the chat's asks still list it", async () => {
    const { container } = withAsks(
      [{ answerable: true, askers: [{ partId, sessionId }], here: true }],
      { asked: true, withdrawn: true },
    );

    await waitFor(() => {
      expect(container.textContent).toContain("No longer needed");
    });
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
  });

  // A question that carries its card waits by the composer, so the call
  // shows no buttons of its own.
  it.each([
    {
      held: true,
      name: "shows the question while the turn that asked it runs",
      text: "Which one?",
    },
    {
      held: undefined,
      name: "points to the box below once the turn is over",
      text: "Which one? You can answer below.",
    },
  ])("$name", async ({ held, text }) => {
    const { container } = withAsks([
      {
        answerable: held === undefined,
        askers: [{ partId, sessionId }],
        card: ONE,
        held,
      },
    ]);

    await waitFor(() => {
      expect(container.textContent).toBe(text);
    });
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
  });

  it.each([
    { answer: { replies: [{ picked: ["Vue"] }] }, name: "the answer" },
    { answer: { selectedChoice: "Vue" }, name: "an earlier build's answer" },
  ])("draws $name written onto the call", async ({ answer }) => {
    const { container } = withAsks([], { answer, asked: true });

    await waitFor(() => {
      expect(container.textContent).toContain("Vue");
    });
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
    expect(container.textContent).not.toContain("No answer");
  });
});

describe("QuestionCard of an ask", () => {
  // Each render a fresh store, as a reloaded window starts with.
  const card = (askId: string) => {
    const { container, store } = renderWithProviders(
      <QuestionCard
        askId={askId}
        onAnswer={vi.fn()}
        questions={ONE}
        status="open"
      />,
    );
    return {
      own: () =>
        within(container).getByLabelText<HTMLInputElement>("Your own answer"),
      store,
    };
  };

  it("keeps the person's own answer through a reload until the answer is taken", () => {
    fireEvent.change(card("ask-1").own(), { target: { value: "Svelte" } });

    const reloaded = card("ask-1");
    expect(reloaded.own().value).toBe("Svelte");
    expect(card("ask-2").own().value).toBe("");

    act(() => {
      reloaded.store.set(forgetQuestionCardDraftsAtom, "ask-1");
    });
    expect(card("ask-1").own().value).toBe("");
  });
});

/** Past a pick being shown and the moment after it when no click is taken. */
const settleCard = () => {
  act(() => {
    vi.advanceTimersByTime(1000);
  });
};

describe("QuestionCard with one question", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const open = () => {
    const onAnswer = vi.fn();
    renderWithProviders(
      <QuestionCard onAnswer={onAnswer} questions={ONE} status="open" />,
    );
    return onAnswer;
  };

  it("lands words still being dictated as its chat went, after what was typed since", () => {
    // One store throughout, as a window has.
    const card = () =>
      renderWithDefaultStore(
        <QuestionCard
          askId="ask-dictated"
          onAnswer={vi.fn()}
          questions={ONE}
          status="open"
        />,
      );
    const first = card();
    const take = dictation.options;
    expect(take?.finishOnUnmount).toBe(true);
    first.unmount();

    card();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Svelte," },
    });
    act(() => {
      take?.onText("since we know it");
    });
    expect(screen.getByRole("textbox")).toHaveProperty(
      "value",
      "Svelte, since we know it",
    );
  });

  it("shows a pick for a moment, then sends it, with nothing to review", () => {
    const onAnswer = open();
    expect(screen.getByRole("button", { name: "Send" })).toHaveProperty(
      "disabled",
      true,
    );

    fireEvent.click(screen.getByRole("radio", { name: "Vue" }));
    fireEvent.click(screen.getByRole("radio", { name: "React" }));
    expect(
      screen.getByRole("radio", { name: "Vue" }).getAttribute("aria-checked"),
    ).toBe("true");
    expect(onAnswer).not.toHaveBeenCalled();
    settleCard();
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith({
      replies: [{ picked: ["Vue"] }],
    });
  });

  it("answers in the user's own words on Return", () => {
    const onAnswer = open();
    const own = screen.getByLabelText("Your own answer");
    fireEvent.change(own, { target: { value: "  Svelte  " } });
    fireEvent.keyDown(own, { key: "Enter" });
    expect(onAnswer).toHaveBeenCalledWith({
      replies: [{ picked: ["Svelte"] }],
    });
  });

  it("sends nothing for a blank answer of their own", () => {
    const onAnswer = open();
    fireEvent.keyDown(screen.getByLabelText("Your own answer"), {
      key: "Enter",
    });
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it("sends the words typed with Send", () => {
    const onAnswer = open();
    fireEvent.change(screen.getByLabelText("Your own answer"), {
      target: { value: "Svelte" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith({
      replies: [{ picked: ["Svelte"] }],
    });
  });

  it("skips without sending the words typed", () => {
    const onAnswer = open();
    fireEvent.change(screen.getByLabelText("Your own answer"), {
      target: { value: "Svelte" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith({
      replies: [{ skipped: true }],
    });
  });
});

describe("QuestionCard with several questions", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const SEVERAL: ChooseQuestion[] = [
    {
      choices: [
        { description: "Where most customers are", label: "10 agents" },
        { label: "25 agents" },
      ],
      header: "Team size",
      question: "Which team size?",
    },
    {
      choices: [{ label: "Annual" }, { label: "Monthly" }],
      header: "Billing",
      question: "Annual or monthly?",
    },
    {
      choices: [
        { label: "Zendesk" },
        { label: "Intercom" },
        { label: "Freshdesk" },
      ],
      header: "Competitors",
      multiSelect: true,
      question: "Which competitors?",
    },
  ];

  const open = () => {
    const onAnswer = vi.fn();
    const { container } = renderWithProviders(
      <QuestionCard onAnswer={onAnswer} questions={SEVERAL} status="open" />,
    );
    const onShow = () =>
      [...container.querySelectorAll("p")].find(
        (each) => each.getAttribute("aria-hidden") !== "true",
      )?.textContent;
    return { container, onAnswer, onShow };
  };

  const press = (role: string, name: RegExp | string) => {
    fireEvent.click(screen.getByRole(role, { name }));
    settleCard();
  };

  it("moves on with each pick, counts several picks, and lists every answer before it sends", () => {
    const { container, onAnswer, onShow } = open();
    expect(onShow()).toBe("Which team size?");
    expect(container.textContent).toContain("1 of 3");

    press("radio", /10 agents/);
    expect(onShow()).toBe("Annual or monthly?");
    press("button", "Skip");
    expect(onShow()).toBe("Which competitors?");
    expect(container.textContent).not.toContain("picked");

    // Several picks only tick boxes, so the person moves on with the button.
    press("checkbox", "Zendesk");
    press("checkbox", "Freshdesk");
    expect(container.textContent).toContain("2 picked");
    press("button", "Next");

    expect(onShow()).toBe("Review your answers");
    const rows = within(screen.getByRole("group")).getAllByRole("button");
    expect(rows.map((row) => spoken(row))).toEqual([
      "Which team size?10 agents",
      "Annual or monthly?Skipped",
      "Which competitors?ZendeskFreshdesk",
    ]);
    expect(onAnswer).not.toHaveBeenCalled();

    press("button", "Send");
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith({
      replies: [
        { picked: ["10 agents"] },
        { skipped: true },
        { picked: ["Zendesk", "Freshdesk"] },
      ],
    });
  });

  it("answers one question with a double click, on the pick or on Skip", () => {
    const { onShow } = open();
    fireEvent.click(screen.getByRole("radio", { name: /10 agents/ }));
    act(() => {
      vi.advanceTimersByTime(PICK_SHOWN_MS + 50);
    });
    expect(onShow()).toBe("Annual or monthly?");
    fireEvent.click(screen.getByRole("radio", { name: "Monthly" }));
    settleCard();
    expect(onShow()).toBe("Annual or monthly?");

    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    settleCard();
    expect(onShow()).toBe("Which competitors?");
  });

  it("goes back a question with the arrow, keeping its answer, and the next pick goes to the one still waiting", () => {
    const { onAnswer, onShow } = open();
    press("radio", /25 agents/);
    press("button", "Previous question");

    expect(onShow()).toBe("Which team size?");
    expect(
      screen
        .getByRole("radio", { name: /25 agents/ })
        .getAttribute("aria-checked"),
    ).toBe("true");

    press("radio", /10 agents/);
    expect(onShow()).toBe("Annual or monthly?");
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it("goes back to an answer pressed on the review, and returns there with the new one", () => {
    const { onAnswer, onShow } = open();
    press("radio", /25 agents/);
    press("button", "Skip");
    press("checkbox", "Zendesk");
    // Skipping drops the choice ticked.
    press("button", "Skip");

    press("button", /Annual or monthly/);
    expect(onShow()).toBe("Annual or monthly?");
    press("radio", "Annual");
    expect(onShow()).toBe("Review your answers");
    press("button", "Send");

    expect(onAnswer).toHaveBeenCalledExactlyOnceWith({
      replies: [
        { picked: ["25 agents"] },
        { picked: ["Annual"] },
        { skipped: true },
      ],
    });
  });
});

describe("QuestionCard detail", () => {
  const LAYOUT: ChooseQuestion[] = [
    {
      choices: [
        {
          detail: "| Plan | Price |\n| --- | --- |\n| Team | $45 |",
          label: "Table",
        },
        {
          description: "A short write-up with the numbers in it",
          label: "One-page summary",
        },
      ],
      header: "Layout",
      question: "How should I lay out the comparison?",
    },
  ];

  it("has no detail area when no choice carries detail", () => {
    const { container } = renderWithProviders(
      <QuestionCard onAnswer={vi.fn()} questions={ONE} status="open" />,
    );
    expect(container.querySelector("[data-detail]")).toBeNull();
  });

  it("shows the first choice's name and detail, then those of the one the keyboard moves to, with the description of a choice that has none", () => {
    const { container } = renderWithProviders(
      <QuestionCard onAnswer={vi.fn()} questions={LAYOUT} status="open" />,
    );
    const area = () => container.querySelector("[data-detail-shown]");
    expect(area()?.querySelector("table")).not.toBeNull();
    expect(area()?.textContent).toMatch(/^1Table/);

    fireEvent.focus(screen.getByRole("radio", { name: /One-page summary/ }));
    expect(area()?.querySelector("table")).toBeNull();
    expect(area()?.textContent).toBe(
      "2One-page summaryA short write-up with the numbers in it",
    );
  });
});

describe("QuestionCard once answered", () => {
  it.each([
    {
      output: { replies: [{ skipped: true as const }] },
      text: "Which one?SkippedReactVue",
    },
    {
      output: { replies: [{ picked: ["Vue"] }] },
      text: "Which one?ReactPicked: Vue",
    },
    {
      output: { replies: [{ picked: ["Vue", "Solid, if it's ready"] }] },
      text: "Which one?ReactPicked: VueYour own answer: Solid, if it's ready",
    },
    {
      output: { note: "Why not.", replies: [{ picked: ["Vue"] }] },
      text: "Which one?ReactPicked: VueWhy not.",
    },
  ])(
    "draws $output with every choice in place and nothing to open or click",
    ({ output, text }) => {
      const { container } = renderWithProviders(
        <QuestionCard
          onAnswer={vi.fn()}
          output={output}
          questions={ONE}
          status="closed"
        />,
      );
      expect(spoken(container)).toBe(text);
      expect(screen.queryAllByRole("button")).toHaveLength(0);
      expect(container.querySelectorAll("input, textarea")).toHaveLength(0);
    },
  );

  it("keeps a picked choice's description and drops the others'", () => {
    const { container } = renderWithProviders(
      <QuestionCard
        onAnswer={vi.fn()}
        output={{ replies: [{ picked: ["Vue"] }] }}
        questions={[
          {
            ...ONE[0]!,
            choices: [
              { description: "Most of the team knows it", label: "React" },
              { description: "Smaller bundle", label: "Vue" },
            ],
          },
        ]}
        status="closed"
      />,
    );
    expect(spoken(container)).toBe("Which one?ReactPicked: VueSmaller bundle");
  });

  // A reply that grades the answers (a quiz) reads against what was asked,
  // which a header like "Q2" does not say.
  it("puts each question's own words over its choices, a skipped one as skipped", () => {
    const { container } = renderWithProviders(
      <QuestionCard
        onAnswer={vi.fn()}
        output={{ replies: [{ skipped: true }, { picked: ["Fly"] }] }}
        questions={[
          ...ONE,
          {
            choices: [{ label: "Fly" }, { label: "Render" }],
            header: "Hosting",
            question: "Where should it run?",
          },
        ]}
        status="closed"
      />,
    );
    expect(spoken(container)).toBe(
      "Which one?SkippedReactVueWhere should it run?Picked: FlyRender",
    );
  });

  it("says a card closed by a typed reply was answered in it, once, under its questions", () => {
    const { container } = renderWithProviders(
      <QuestionCard
        inReply
        onAnswer={vi.fn()}
        questions={[...ONE, { ...ONE[0]!, question: "Which host?" }]}
        status="closed"
      />,
    );
    expect(spoken(container)).toBe(
      "Which one?ReactVueWhich host?ReactVueAnswered in your reply",
    );
  });

  it("says a question never answered had no answer", () => {
    const { container } = renderWithProviders(
      <QuestionCard onAnswer={vi.fn()} questions={ONE} status="ended" />,
    );
    expect(spoken(container)).toBe("Which one?No answerReactVue");
  });

  // Records an earlier build wrote in the one-question shape carry no header.
  it("leads with the question when it has no header", () => {
    const { container } = renderWithProviders(
      <QuestionCard
        onAnswer={vi.fn()}
        output={{ replies: [{ picked: ["Vue"] }] }}
        questions={[{ ...ONE[0]!, header: "" }]}
        status="closed"
      />,
    );
    expect(spoken(container)).toBe("Which one?ReactPicked: Vue");
  });

  it("draws an answer on its way as given, with nothing left to click", () => {
    const { container } = renderWithProviders(
      <QuestionCard
        onAnswer={vi.fn()}
        questions={ONE}
        sending={{ replies: [{ picked: ["Vue"] }] }}
        status="open"
      />,
    );
    expect(container.textContent).toContain("Vue");
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
  });
});
