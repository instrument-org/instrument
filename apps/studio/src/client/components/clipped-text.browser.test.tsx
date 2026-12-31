import { ChatIdSchema } from "@instrument-org/workspace/client";
import { renderInBrowser } from "@/tests/render-browser";
import { noop } from "radashi";
import { expect, it } from "vitest";

import { QuestionCard } from "./message-part/tool-choose";
import { WhenDoneCluster } from "./transcript/when-done-cluster";

const words = (lineCount: number) =>
  Array.from({ length: lineCount }, (_, at) => `Line ${String(at + 1)}`).join(
    "\n",
  );

const answered = (text: string) => (
  <QuestionCard
    onAnswer={noop}
    output={{ replies: [{ picked: [text] }] }}
    questions={[
      {
        choices: [{ label: "The price table" }, { label: "A summary" }],
        header: "Page",
        question: "What should the page lead with?",
      },
    ]}
    status="closed"
  />
);

const waiting = (text: string) => (
  <WhenDoneCluster
    actions={{
      onEdit: noop,
      onRemove: noop,
      onSendNow: noop,
      onStopAndSend: noop,
    }}
    chatId={ChatIdSchema.parse("harbor")}
    messages={[{ id: "a", prompt: text }]}
  />
);

const heightOf = (container: Element) =>
  container.querySelector('[data-slot="clipped-text"]')?.getBoundingClientRect()
    .height;

// Each line is as tall as the text around it draws it, which the cut and the
// check for one both count on.
it.each([
  { cut: 100, draw: answered, name: "an answer typed on a question card" },
  { cut: 88, draw: waiting, name: "a message waiting to send" },
])("cuts $name when it is long, and opens it whole", async ({ cut, draw }) => {
  const screen = await renderInBrowser(
    <div style={{ width: 480 }}>{draw(words(30))}</div>,
  );
  const more = screen.getByRole("button", { name: "Show more" });
  await expect.element(more).toBeVisible();
  expect(heightOf(screen.container)).toBe(cut);

  await more.click();
  await expect
    .element(screen.getByRole("button", { name: "Show less" }))
    .toBeVisible();
  await expect
    .poll(() => heightOf(screen.container))
    .toBe(30 * (draw === answered ? 20 : 22));

  await screen.getByRole("button", { name: "Show less" }).click();
  await expect.element(more).toBeVisible();
  await expect.poll(() => heightOf(screen.container)).toBe(cut);
});

it.each([
  { isCut: false, lineCount: 7 },
  { isCut: true, lineCount: 8 },
])(
  "shows an answer of $lineCount lines whole or cut, never cut to save a line",
  async ({ isCut, lineCount }) => {
    const screen = await renderInBrowser(
      <div style={{ width: 480 }}>{answered(words(lineCount))}</div>,
    );
    await expect.element(screen.getByText("The price table")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Show more" }).all(),
    ).toHaveLength(isCut ? 1 : 0);
    expect(heightOf(screen.container)).toBe(isCut ? 100 : lineCount * 20);
  },
);
