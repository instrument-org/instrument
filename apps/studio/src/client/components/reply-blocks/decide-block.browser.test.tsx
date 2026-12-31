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

const save = vi.hoisted(() => vi.fn());
vi.mock("@/client/hooks/use-checklist-ticks", () => ({
  useChecklistTicks: () => [],
  useTickChecklistItem: () => save,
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

it("saves a note as another line's box is pressed, and ticks that box too", async () => {
  save.mockClear();
  await renderInBrowser(<InChat />);
  await page.getByRole("button", { name: /Add a note to Kitchen/ }).click();
  await userEvent.keyboard("keep the photos");
  // Pressed where it stands with the field open above it.
  await page.getByRole("checkbox", { name: /Tax scans/ }).click();

  await expect
    .element(page.getByRole("checkbox", { name: /Tax scans/ }))
    .toBeChecked();
  await expect
    .element(page.getByRole("button", { name: "keep the photos" }))
    .toBeVisible();
  expect(save.mock.calls.map(([saved]) => saved)).toMatchObject([
    {
      checked: true,
      item: "Kitchen remodel: finished in March",
      note: "keep the photos",
    },
    { checked: true, item: "Tax scans: opened last week" },
  ]);
});

it("saves a note still being written when the list goes away", async () => {
  save.mockClear();
  const { unmount } = await renderInBrowser(<InChat />);
  await page.getByRole("button", { name: /Add a note to Kitchen/ }).click();
  await userEvent.keyboard("keep the photos");
  await unmount();
  expect(save.mock.calls.at(-1)?.[0]).toMatchObject({
    note: "keep the photos",
  });
});

it("grows the field to a long note, and moves nothing as it closes", async () => {
  await renderInBrowser(<InChat />);
  await page.getByRole("button", { name: /Add a note to Kitchen/ }).click();
  const field = page.getByRole("textbox", { name: /Note on Kitchen/ });
  const note = "keep the photos and the plans, ".repeat(8).trim();
  await field.fill(note);
  const { height } = field.element().getBoundingClientRect();
  expect(height).toBeGreaterThan(60);
  expect(field.element().scrollHeight).toBeLessThanOrEqual(height);
  await userEvent.keyboard("{Enter}");
  const kept = page.getByRole("button", { name: note });
  expect(kept.element().getBoundingClientRect().height).toBe(height);
});

it("sends a list with nothing ticked as none of them", async () => {
  const send = vi.fn<Parameters<typeof InChat>[0]["send"] & {}>(() => true);
  await renderInBrowser(<InChat send={send} />);
  await page.getByRole("checkbox", { name: /Kitchen/ }).click();
  await page.getByRole("checkbox", { name: /Band website/ }).click();
  await page.getByRole("button", { name: "None of these" }).click();
  expect(send.mock.calls[0]?.[0].prompt).toMatch(/^None of these:\n- Kitchen/);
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
