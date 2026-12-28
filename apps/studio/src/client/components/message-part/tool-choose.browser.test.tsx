import { holdingTimers } from "@/tests/held-timers";
import { renderInBrowser } from "@/tests/render-browser";
import { type ChooseQuestion } from "@instrument-org/workspace/client";
import { noop } from "radashi";
import { type CSSProperties } from "react";
import { expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import { WindowContext } from "../window/context";
import { WindowLook } from "../window/look-panel";
import { QuestionCard } from "./tool-choose";

// Steps of different heights: two choices, five with descriptions, and one.
const SEVERAL: ChooseQuestion[] = [
  {
    choices: [{ label: "Coffee" }, { label: "Tea" }],
    header: "Morning",
    question: "Coffee or tea?",
  },
  {
    choices: ["Hiking", "Reading", "Cooking", "Games", "Music"].map(
      (label) => ({ description: `A day of ${label.toLowerCase()}`, label }),
    ),
    header: "Weekend",
    question: "What does a good weekend look like?",
  },
  {
    choices: [{ label: "Yes" }],
    header: "Pets",
    question: "Any pets?",
  },
];

/** Past the slide to another step, and the moment after it when no key or click is taken. */
const slid = async (container: HTMLElement) => {
  await Promise.all(
    container.getAnimations({ subtree: true }).map((each) => each.finished),
  );
};

it("fits the card to the question on show, with the arrows staying where they were", async () => {
  // Sitting on the reply box, as the card does in a chat, it grows upward.
  const screen = await renderInBrowser(
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        height: 600,
        justifyContent: "flex-end",
        width: 480,
      }}
    >
      <QuestionCard onAnswer={noop} questions={SEVERAL} status="open" />
    </div>,
  );
  const next = screen.getByRole("button", { name: "Next question" });
  const previous = screen.getByRole("button", { name: "Previous question" });
  const height = () =>
    screen.container.querySelector(".chat-box")!.getBoundingClientRect().height;
  const short = height();
  const nextTop = next.element().getBoundingClientRect().top;

  await screen
    .getByRole("textbox", { name: "Your own answer" })
    .fill("One\ntwo\nthree\nfour\nfive\nsix");
  const typed = height();
  expect(typed).toBeGreaterThan(short);

  await next.click();
  // Still while the card slides, not only once it has.
  expect(next.element().getBoundingClientRect().top).toBeCloseTo(nextTop, 0);
  await next.click();
  await expect.element(screen.getByText("Any pets?")).toBeVisible();
  await slid(screen.container);
  expect(height()).toBeLessThan(short);
  expect(next.element().getBoundingClientRect().top).toBe(nextTop);

  await previous.click();
  await previous.click();
  await slid(screen.container);
  expect(height()).toBe(typed);
});

const COMPETITORS: ChooseQuestion = {
  choices: ["Zendesk", "Intercom", "Freshdesk"].map((label) => ({
    description: `What ${label} charges`,
    label,
  })),
  header: "Competitors",
  question: "Which competitors should the comparison cover?",
};

it("sends the choice the keyboard is on with Enter", async () => {
  const onAnswer = vi.fn();
  const screen = await renderInBrowser(
    <QuestionCard
      onAnswer={onAnswer}
      questions={[COMPETITORS]}
      status="open"
    />,
  );
  screen
    .getByRole("radio", { name: /Zendesk/ })
    .element()
    .focus();

  await userEvent.keyboard("{Tab}{Tab}{Enter}");
  await vi.waitFor(() => {
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith({
      replies: [{ picked: ["Freshdesk"] }],
    });
  });
});

it("labels each choice with its number, whether or not the keyboard is on the card", async () => {
  const screen = await renderInBrowser(
    <QuestionCard onAnswer={noop} questions={[COMPETITORS]} status="open" />,
  );
  const number = screen.getByText("3", { exact: true });
  await expect.element(number).toBeVisible();

  screen.getByRole("button", { name: "Skip" }).element().focus();
  await expect.element(number).toBeVisible();
});

it("draws a picked choice's ring inside its row, where the scrolling list cannot clip it", async () => {
  const screen = await renderInBrowser(
    <QuestionCard onAnswer={noop} questions={[COMPETITORS]} status="open" />,
  );
  screen
    .getByRole("radio", { name: /Zendesk/ })
    .element()
    .focus();
  await userEvent.keyboard("{Tab} ");

  const row = document.activeElement;
  expect(row?.textContent).toContain("Intercom");
  expect(row && getComputedStyle(row).outlineOffset).toBe("-2px");
});

it("leaves a digit typed into an empty reply box beside the card in the box, picking nothing", async () => {
  const screen = await renderInBrowser(
    <div>
      <QuestionCard onAnswer={noop} questions={[COMPETITORS]} status="open" />
      <div
        aria-label="Reply"
        className="prompt-editor"
        contentEditable
        role="textbox"
        suppressContentEditableWarning
      />
    </div>,
  );
  const reply = screen.getByRole("textbox", { name: "Reply" });
  await reply.click();

  await userEvent.keyboard("2");

  await expect.element(reply).toHaveTextContent("2");
  await expect.element(reply).toHaveFocus();
  for (const radio of screen.getByRole("radio").all()) {
    await expect.element(radio).not.toBeChecked();
  }
});

it("takes a digit typed into the own-answer row as words, where Shift+Enter starts a line and Enter sends", async () => {
  const onAnswer = vi.fn();
  const screen = await renderInBrowser(
    <QuestionCard
      onAnswer={onAnswer}
      questions={[COMPETITORS]}
      status="open"
    />,
  );
  const own = screen.getByRole("textbox", { name: "Your own answer" });
  await own.click();
  await userEvent.keyboard("2 seats{Shift>}{Enter}{/Shift}more");

  await expect.element(own).toHaveValue("2 seats\nmore");
  await expect
    .element(screen.getByRole("radio", { name: /Intercom/ }))
    .not.toBeChecked();
  await userEvent.keyboard("{Enter}");
  expect(onAnswer).toHaveBeenCalledWith({
    replies: [{ picked: ["2 seats\nmore"] }],
  });
});

it("toggles the choices of a question of several answers with Space, counting them", async () => {
  const onAnswer = vi.fn();
  const screen = await renderInBrowser(
    <QuestionCard
      onAnswer={onAnswer}
      questions={[{ ...COMPETITORS, multiSelect: true }]}
      status="open"
    />,
  );
  screen
    .getByRole("checkbox", { name: /Zendesk/ })
    .element()
    .focus();

  await userEvent.keyboard(" {Tab}{Tab} ");
  await expect.element(screen.getByText("2 picked")).toBeVisible();
  await userEvent.keyboard("{Shift>}{Tab}{Tab}{/Shift} ");
  await expect.element(screen.getByText("1 picked")).toBeVisible();
  expect(onAnswer).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "Send" }).click();

  expect(onAnswer).toHaveBeenCalledWith({
    replies: [{ picked: ["Freshdesk"] }],
  });
});

it("moves the keyboard on to the next step's first choice as a pick answers a step", async () => {
  const screen = await renderInBrowser(
    <QuestionCard onAnswer={noop} questions={SEVERAL} status="open" />,
  );
  screen
    .getByRole("radio", { name: /Coffee/ })
    .element()
    .focus();

  await userEvent.keyboard("{Tab} ");

  await expect
    .element(screen.getByText("What does a good weekend look like?"))
    .toBeVisible();
  expect(document.activeElement?.textContent).toContain("Hiking");
});

it("answers every step from the keyboard, sending from the review", async () => {
  const onAnswer = vi.fn();
  const screen = await renderInBrowser(
    <QuestionCard onAnswer={onAnswer} questions={SEVERAL} status="open" />,
  );
  screen
    .getByRole("radio", { name: /Coffee/ })
    .element()
    .focus();

  // Each Return is pressed until it is taken: one that lands as a step slides
  // in is ignored.
  const answersWith = async (keys: string, next: string) => {
    await vi.waitFor(async () => {
      await userEvent.keyboard(keys);
      await expect
        .element(screen.getByText(next), { timeout: 500 })
        .toBeVisible();
    }, 5000);
  };
  await answersWith("{Enter}", "What does a good weekend look like?");
  screen
    .getByRole("radio", { name: /Reading/ })
    .element()
    .focus();
  await answersWith("{Enter}", "Any pets?");
  await answersWith("{Enter}", "Review your answers");
  expect(onAnswer).not.toHaveBeenCalled();
  expect(document.activeElement?.textContent).toContain("Send");
  await vi.waitFor(async () => {
    await userEvent.keyboard("{Enter}");
    expect(onAnswer).toHaveBeenCalled();
  });

  expect(onAnswer).toHaveBeenCalledWith({
    replies: [
      { picked: ["Coffee"] },
      { picked: ["Reading"] },
      { picked: ["Yes"] },
    ],
  });
});

const MANY: ChooseQuestion[] = [
  {
    choices: Array.from({ length: 8 }, (_, index) => ({
      description: `Option ${index + 1}'s line, which says a little more`,
      label: `Option ${index + 1}`,
    })),
    header: "Many",
    question: "Which one?",
  },
];

/** The card in a chat 400px tall, so its list stops at 160px. */
async function renderCapped() {
  const style = {
    "--conversation-height": "400px",
    width: 440,
  } as CSSProperties; // A custom property, which CSSProperties does not name.
  const screen = await renderInBrowser(
    <div style={style}>
      <QuestionCard onAnswer={noop} questions={MANY} status="open" />
    </div>,
  );
  const list = screen.getByRole("radiogroup").element();
  const fades = () => ({
    above: list.hasAttribute("data-more-above"),
    below: list.hasAttribute("data-more-below"),
  });
  return { fades, list, screen };
}

it("scrolls the choices past a share of the chat's height, fading each edge while there is more past it", async () => {
  const { fades, list } = await renderCapped();

  expect(list.clientHeight).toBe(160);
  expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
  await expect.poll(fades).toEqual({ above: false, below: true });

  list.scrollTop = 100;
  await expect.poll(fades).toEqual({ above: true, below: true });

  list.scrollTop = list.scrollHeight;
  await expect.poll(fades).toEqual({ above: true, below: false });
});

it("keeps a growing own answer's last line in view, with no fade over it", async () => {
  const { fades, list, screen } = await renderCapped();
  const own = screen.getByRole("textbox", { name: "Your own answer" });
  own.element().focus();

  await userEvent.keyboard(
    "One{Shift>}{Enter}{/Shift}two{Shift>}{Enter}{/Shift}three",
  );

  await expect
    .poll(() => {
      const row = own.element().getBoundingClientRect();
      return row.bottom <= list.getBoundingClientRect().bottom + 0.5;
    })
    .toBe(true);
  await expect.poll(fades).toEqual({ above: true, below: false });
});

const LAYOUT: ChooseQuestion = {
  choices: [
    {
      detail: "| Plan | Per agent |\n| --- | --- |\n| Team | $45 |",
      label: "Table",
    },
    {
      detail: "```\nbar chart\n```",
      label: "Bar chart",
    },
    {
      description: "A short write-up with the numbers in it",
      label: "One-page summary",
    },
  ],
  header: "Layout",
  question: "How should I lay out the comparison?",
};

async function renderDetail(width: number) {
  const screen = await renderInBrowser(
    <div style={{ width }}>
      <QuestionCard isWide onAnswer={noop} questions={[LAYOUT]} status="open" />
    </div>,
  );
  const area = () => {
    const found = document.querySelector<HTMLElement>("[data-detail]");
    if (!found) {
      throw new Error("no detail area");
    }
    return found;
  };
  /** The detail on show, without the unseen ones sizing the area. */
  const shown = () => {
    const found = area().querySelector<HTMLElement>("[data-detail-shown]");
    if (!found) {
      throw new Error("no detail on show");
    }
    return found;
  };
  return { area, screen, shown };
}

it("follows the pointer only once it rests on a choice, and the keyboard at once", async () => {
  const { screen, shown } = await renderDetail(800);
  expect(shown().querySelector("table")).not.toBeNull();

  await userEvent.hover(screen.getByRole("radio", { name: /Bar chart/ }));
  // Crossing a choice on the way somewhere leaves the detail as it was.
  expect(shown().querySelector("table")).not.toBeNull();
  await expect.poll(() => shown().querySelector("pre")).not.toBeNull();

  screen
    .getByRole("radio", { name: /One-page summary/ })
    .element()
    .focus();
  await expect
    .poll(() => shown().querySelector("[data-restated]")?.textContent)
    .toBe("A short write-up with the numbers in it");
});

it("starts a detail's code unwrapped, so its indentation reads as written", async () => {
  const { screen, shown } = await renderDetail(800);
  screen
    .getByRole("radio", { name: /Bar chart/ })
    .element()
    .focus();
  await expect
    .poll(() => {
      const pre = shown().querySelector("pre");
      return pre ? getComputedStyle(pre).whiteSpace : undefined;
    })
    .toBe("pre");
});

it("drops a choice the pointer only crosses before it rests", async () => {
  const { screen, shown } = await renderDetail(800);
  const own = screen.getByRole("textbox", { name: "Your own answer" });
  // The pointer is wherever the last test left it, which can be on a choice
  // of this card once it is drawn, and a pointer resting there shows that
  // choice on the real clock. Moved off the choices and the first one
  // focused, the card starts on its first choice with no rest pending.
  await userEvent.hover(own);
  screen.getByRole("radio", { name: /Table/ }).element().focus();
  await expect.poll(() => shown().querySelector("table")).not.toBeNull();
  // Timers held: a slow machine can take longer than the rest between two
  // hovers, and the choice has then rested.
  await holdingTimers(async () => {
    await userEvent.hover(screen.getByRole("radio", { name: /Bar chart/ }));
    await userEvent.hover(own);
  });
  // Long enough for React to draw a choice the timer had shown.
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(shown().querySelector("table")).not.toBeNull();
});

it.each([800, 420])(
  "stands the detail against the choice on show in a card %i px wide",
  async (width) => {
    const { area, screen } = await renderDetail(width);
    const row = screen
      .getByRole("radio", { name: /Table/ })
      .element()
      .getBoundingClientRect();
    const detail = area().getBoundingClientRect();
    expect(detail.left).toBeCloseTo(row.right, 0);
    expect(detail.top).toBeCloseTo(row.top, 0);
  },
);

it("leaves the same room at both sides of a card's choices and detail", async () => {
  const { area, screen } = await renderDetail(800);
  const card = screen.container
    .querySelector(".chat-box")!
    .getBoundingClientRect();
  const row = screen
    .getByRole("radio", { name: /Table/ })
    .element()
    .getBoundingClientRect();
  expect(card.right - area().getBoundingClientRect().right).toBeCloseTo(
    row.left - card.left,
    0,
  );
});

it("sets a detail's first line level with the first choice's label", async () => {
  const { screen, shown } = await renderDetail(800);
  const middle = (element: Element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const box = range.getBoundingClientRect();
    return box.top + box.height / 2;
  };
  const label = middle(screen.getByText("Table", { exact: true }).element());
  await expect.poll(() => shown().querySelector("th")).not.toBeNull();
  expect(Math.abs(middle(shown().querySelector("th")!) - label)).toBeLessThan(
    1,
  );

  screen
    .getByRole("radio", { name: /One-page summary/ })
    .element()
    .focus();
  await expect
    .poll(() => shown().querySelector("[data-restated]"))
    .not.toBeNull();
  expect(
    Math.abs(middle(shown().querySelector("[data-restated]")!) - label),
  ).toBeLessThan(1);
});

it("keeps a narrow chat's detail the same height with the pointer on it", async () => {
  const { area } = await renderDetail(420);
  const before = area().getBoundingClientRect().height;

  await userEvent.hover(area());
  await new Promise((resolve) => setTimeout(resolve, 250));
  expect(area().getBoundingClientRect().height).toBe(before);
});

it("keeps the choices still in a narrow chat as the detail changes under them", async () => {
  // Sitting on the composer, as the card does in a chat, it would grow
  // upward, sliding another choice under a pointer at rest.
  const screen = await renderInBrowser(
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        height: 800,
        justifyContent: "flex-end",
        width: 420,
      }}
    >
      <QuestionCard onAnswer={noop} questions={[LAYOUT]} status="open" />
    </div>,
  );
  const first = screen.getByRole("radio", { name: /Table/ }).element();
  const top = first.getBoundingClientRect().top;

  await userEvent.hover(screen.getByRole("radio", { name: /Bar chart/ }));
  await expect
    .poll(() => document.querySelector("[data-detail-shown] pre"))
    .not.toBeNull();
  expect(first.getBoundingClientRect().top).toBe(top);
});

const LONG_LABEL =
  "Every app the team signed up for that nobody has opened since the spring";

const CUT: ChooseQuestion = {
  choices: [
    {
      detail: `| App | Seats |\n| --- | --- |\n${Array.from(
        { length: 14 },
        (_, index) => `| App ${index + 1} | ${index + 1} |`,
      ).join("\n")}`,
      label: "Fourteen apps",
    },
    { detail: "One line", label: "Short" },
    { detail: "One line", label: LONG_LABEL },
  ],
  header: "Apps",
  question: "Which apps should go?",
};

async function renderCut() {
  const screen = await renderInBrowser(
    <WindowContext
      value={{
        ask: vi.fn(),
        browser: null,
        openPage: vi.fn(),
        openPath: vi.fn(),
        openScreen: vi.fn(),
      }}
    >
      <div style={{ width: 440 }}>
        <QuestionCard onAnswer={noop} questions={[CUT]} status="open" />
      </div>
      <WindowLook />
    </WindowContext>,
  );
  const show = (name: string) => {
    screen.getByRole("radio", { name }).element().focus();
  };
  return {
    open: screen.getByRole("button", { name: "Open detail" }),
    screen,
    show,
  };
}

it("offers to open a detail only when the card cuts some of the choice off", async () => {
  const { open, show } = await renderCut();
  await expect.element(open).toBeVisible();
  show("Short");
  await expect.element(open).not.toBeInTheDocument();
  show(LONG_LABEL);
  await expect.element(open).toBeVisible();
});

it.each(["the button", "the detail"])(
  "opens the whole of a cut detail in Quick Look with a press on %s",
  async (on) => {
    const { open, screen } = await renderCut();
    await expect.element(open).toBeVisible();
    await (on === "the button"
      ? open.click()
      : userEvent.click(
          document.querySelector("[data-detail-shown] tbody td")!,
        ));

    const dialog = screen.getByRole("dialog", { name: "Fourteen apps" });
    await expect
      .element(dialog.getByText("App 14", { exact: true }))
      .toBeVisible();
  },
);

it("keeps the answered card inline and whole, each question over its choices", async () => {
  const screen = await renderInBrowser(
    <div style={{ width: 600 }}>
      <QuestionCard
        onAnswer={noop}
        output={{
          replies: [
            { picked: ["Coffee"] },
            { skipped: true },
            { picked: ["A cat"] },
          ],
        }}
        questions={SEVERAL}
        status="closed"
      />
    </div>,
  );
  const top = (element: Element) =>
    Math.round(element.getBoundingClientRect().top);
  const questions = [...screen.container.querySelectorAll("div.font-medium")];
  const rows = [...screen.container.querySelectorAll("li")];

  expect(questions.map((line) => line.textContent)).toEqual([
    "Coffee or tea?",
    "What does a good weekend look like?",
    "Any pets?",
  ]);
  expect(rows.map((row) => row.textContent)).toEqual([
    "1Picked: Coffee",
    "2Tea",
    "1Hiking",
    "2Reading",
    "3Cooking",
    "4Games",
    "5Music",
    "1Yes",
    "Your own answer: A cat",
  ]);
  // Each question's choices sit under it, one row under another.
  const stacked = [
    questions[0]!,
    ...rows.slice(0, 2),
    questions[1]!,
    ...rows.slice(2, 7),
    questions[2]!,
    ...rows.slice(7),
  ].map(top);
  for (let at = 1; at < stacked.length; at += 1) {
    expect(stacked[at]).toBeGreaterThan(stacked[at - 1]!);
  }
  await expect.element(screen.getByText("Skipped")).toBeVisible();
  expect(screen.container.querySelectorAll("button")).toHaveLength(0);
});

it.each([
  { name: "open", props: { status: "open" as const } },
  {
    name: "answered",
    props: {
      output: { replies: [{ picked: ["Intercom", "Help Scout"] }] },
      status: "closed" as const,
    },
  },
])(
  "stands an $name card's numbers under its icon and its choices under its title",
  async ({ props }) => {
    const screen = await renderInBrowser(
      <div style={{ width: 600 }}>
        <QuestionCard onAnswer={noop} questions={[COMPETITORS]} {...props} />
      </div>,
    );
    const left = (element: Element | null | undefined) =>
      element?.getBoundingClientRect().left;
    const center = (element: Element | null | undefined) => {
      const box = element?.getBoundingClientRect();
      return box && box.left + box.width / 2;
    };
    const title = left(screen.getByText(COMPETITORS.question).element());
    const icon = center(screen.container.querySelector(".chat-box svg"));
    const rows = [
      ...screen.container.querySelectorAll("li, [role=radio]"),
      screen.container.querySelector("textarea")?.closest(".rounded-lg"),
    ].filter((row) => row != null);

    expect(rows).toHaveLength(4);
    expect(rows.map((row) => center(row.firstElementChild))).toEqual(
      rows.map(() => icon),
    );
    expect(rows.map((row) => left(row.children[1]))).toEqual(
      rows.map(() => title),
    );
  },
);
