import {
  ChatIdSchema,
  type SessionMessageDataPart,
  type SessionMessagePart,
  StoreId,
} from "@instrument-org/workspace/client";
import { renderInBrowser } from "@/tests/render-browser";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { ListAnswersContext } from "../list-answers";
import { Markdown } from "../markdown";
import { ReplyPartContext } from "../reply-part-context";

vi.mock("@/client/hooks/use-checklist-ticks", () => ({
  useChecklistTicks: () => [],
  useTickChecklistItem: () => vi.fn(),
}));

const PART = StoreId.PartSchema.parse("prt_01M0000000000000000000000P");
const LIST = `\`\`\`decide
title: Old folders to archive
button: Archive these folders
- [x] **Kitchen remodel**: finished in March
- [x] **Band website**: offline since 2023
- [ ] **Tax scans**: opened last week
\`\`\``;

function InChat({
  answer,
  isStreaming = false,
  markdown = LIST,
  send = () => true,
}: {
  answer?: SessionMessageDataPart.ListAnswerDataPart;
  isStreaming?: boolean;
  markdown?: string;
  send?: NonNullable<React.ContextType<typeof ListAnswersContext>>["send"];
}) {
  const part = {
    metadata: {
      createdAt: new Date(0),
      id: PART,
      messageId: StoreId.newMessageId(),
      sessionId: StoreId.newSessionId(),
    },
    text: markdown,
    type: "text",
  } satisfies SessionMessagePart.TextPart;
  return (
    <ListAnswersContext value={{ answerTo: () => answer, send }}>
      <ReplyPartContext value={part}>
        <Markdown
          assetVersion={PART}
          chatId={ChatIdSchema.parse("old-folders")}
          isStreaming={isStreaming}
          markdown={markdown}
        />
      </ReplyPartContext>
    </ListAnswersContext>
  );
}

const button = () =>
  page.getByRole("button", { name: "Archive these folders" });

it("sends what was settled on, notes included, and opens again when it didn't go", async () => {
  const send = vi.fn<Parameters<typeof InChat>[0]["send"] & {}>(() => true);
  await renderInBrowser(<InChat send={send} />);

  await page.getByRole("checkbox", { name: /Band website/ }).click();
  await page.getByRole("button", { name: /Add a note to Kitchen/ }).click();
  await userEvent.keyboard("keep the photos{Enter}");
  await expect.element(page.getByText("1 of 3 selected")).toBeVisible();
  await button().click();

  const sent = send.mock.calls[0]?.[0];
  expect(sent?.prompt).toBe(
    [
      "Archive these folders:",
      "- Kitchen remodel (keep the photos)",
      "",
      "Leave these alone:",
      "- Band website",
      "- Tax scans",
    ].join("\n"),
  );
  expect(sent?.answer.list).toEqual({
    partId: PART,
    title: "Old folders to archive",
  });
  await expect.element(button()).toBeDisabled();
  sent?.onFailed();
  await expect.element(button()).toBeEnabled();
});

it("stands as it was answered, with nothing left to press", async () => {
  await renderInBrowser(
    <InChat
      answer={{
        lines: [
          { checked: false, item: "Kitchen remodel: finished in March" },
          {
            checked: true,
            item: "Band website: offline since 2023",
            note: "domain too",
          },
          { checked: false, item: "Tax scans: opened last week" },
        ],
        list: { partId: PART, title: "Old folders to archive" },
      }}
    />,
  );
  await expect
    .element(page.getByRole("checkbox", { name: /Kitchen/ }))
    .not.toBeChecked();
  await expect
    .element(page.getByRole("checkbox", { name: /Band/ }))
    .toBeDisabled();
  await expect.element(page.getByText("domain too")).toBeVisible();
  expect(button().elements()).toHaveLength(0);
});

it("offers nothing to press while it arrives, half a line included", async () => {
  await renderInBrowser(
    <InChat
      isStreaming
      markdown={LIST.slice(0, LIST.indexOf(" since 2023"))}
    />,
  );
  await expect
    .element(page.getByRole("checkbox", { name: /Kitchen/ }))
    .toBeDisabled();
  expect(page.getByRole("checkbox").elements()).toHaveLength(1);
  expect(button().elements()).toHaveLength(0);
});

it("shows every line of a long list, since its button acts on them all", async () => {
  const lines = Array.from(
    { length: 30 },
    (_, index) => `- [x] **Folder ${(index + 1).toString()}**: old`,
  );
  await renderInBrowser(
    <InChat
      markdown={[
        "```decide",
        "button: Archive these folders",
        ...lines,
        "```",
      ].join("\n")}
    />,
  );
  await expect.element(page.getByText("30 of 30 selected")).toBeVisible();
  expect(page.getByRole("checkbox").elements()).toHaveLength(30);
});
