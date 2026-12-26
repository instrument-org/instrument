import { FEEDBACK_ANSWERS } from "@/shared/feedback-question";
import { renderInBrowser } from "@/tests/render-browser";
import { beforeEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { FeedbackQuestionCard } from "./feedback-question-card";

const { sent } = vi.hoisted(() => ({
  sent: vi.fn<(route: string, input: unknown) => void>(),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      mutate: (route, input) => {
        sent(route, input);
        return null;
      },
      query: (route) =>
        route === "feedbackQuestion.live.isUp" ? true : undefined,
    },
  ),
}));

const [very, , notAtAll] = FEEDBACK_ANSWERS;

const row = (name: string) => page.getByRole("button", { exact: true, name });
const box = () => page.getByRole("textbox");

/** The card beside a box standing in for a chat's, which has the keyboard. */
async function renderCard() {
  const { queryClient } = await renderInBrowser(
    <div style={{ width: 304 }}>
      <input aria-hidden data-testid="chat" />
      <FeedbackQuestionCard />
    </div>,
  );
  await userEvent.click(page.getByTestId("chat"));
  await expect.element(row(very.label)).toBeVisible();
  return {
    /** What main does once any window answered or closed the question. */
    putAway: () => {
      queryClient.setQueriesData({}, false);
    },
  };
}

beforeEach(() => {
  sent.mockClear();
});

it("sends the first answer as it is pressed, asks what follows, and leaves the keyboard in the chat", async () => {
  const { putAway } = await renderCard();
  await userEvent.click(row(very.label));
  putAway();

  expect(sent).toHaveBeenCalledWith("feedbackQuestion.answer", {
    id: "very-disappointed",
  });
  await expect
    .element(page.getByText("What would you miss most?"))
    .toBeVisible();
  await expect.element(page.getByTestId("chat")).toHaveFocus();

  await userEvent.click(row("The browser"));
  expect(sent).toHaveBeenCalledWith("feedbackQuestion.followUp", {
    followUp: "miss",
    part: "browser",
  });
  await expect.element(page.getByRole("status")).toHaveTextContent("Thanks!");
});

it("grows the list's last row into a box for the person's own words", async () => {
  await renderCard();
  await userEvent.click(row(very.label));
  const rowHeight = row("Chats").element().getBoundingClientRect().height;
  const height = () => box().element().getBoundingClientRect().height;
  expect(height()).toBe(rowHeight);
  expect(row("Send").elements()).toEqual([]);

  await userEvent.click(box());
  expect(height()).toBeGreaterThan(rowHeight);
  await expect.element(row("Send")).toBeDisabled();
  await userEvent.type(box(), "My files and mail in one place");
  await userEvent.click(row("Send"));
  expect(sent).toHaveBeenCalledWith("feedbackQuestion.followUp", {
    followUp: "miss",
    note: "My files and mail in one place",
  });
});

it("asks the others what would make it better, and closes with nothing more sent", async () => {
  const { putAway } = await renderCard();
  await userEvent.click(row(notAtAll.label));
  putAway();
  await expect
    .element(page.getByText("What would make Instrument better?"))
    .toBeVisible();
  sent.mockClear();
  await userEvent.click(row("Close"));
  await expect.element(box()).not.toBeInTheDocument();
  expect(sent).not.toHaveBeenCalled();
});
