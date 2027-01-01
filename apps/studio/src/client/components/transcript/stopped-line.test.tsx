import { ChatIdSchema, type Turn } from "@instrument-org/workspace/client";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { use } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { MarkdownChatContext } from "../markdown-chat-context";
import {
  type Stopped,
  StoppedContext,
  StoppedFiles,
  StoppedLine,
  useStoppedFiles,
} from "./stopped-line";

// The cards themselves are the grid's; what is checked here is what reaches it.
vi.mock("../agent-files-block", () => ({
  FilePathsGrid: ({ paths }: { paths: string[] }) => {
    const { chatId } = use(MarkdownChatContext);
    return <p>{`${chatId}: ${paths.join(" ")}`}</p>;
  },
}));

function Files({ turn }: { turn: Turn }) {
  const paths = useStoppedFiles(turn);
  return paths.length > 0 ? (
    <StoppedFiles chatId={CHAT} paths={paths} turnId={turn.id} />
  ) : null;
}

const CHAT = ChatIdSchema.parse("a-chat");

afterEach(cleanup);

function text(stopped: Stopped | undefined) {
  const { container } = render(
    <StoppedContext value={stopped}>
      <StoppedLine />
    </StoppedContext>,
  );
  return container.textContent;
}

it("says nothing unless the person's stop holds", () => {
  expect(text(undefined)).toBe("");
});

it("asks nothing while asking for feedback is off", () => {
  expect(text({})).toBe("You stopped Instrument.");
  expect(screen.queryAllByRole("button")).toEqual([]);
});

it.each([
  ["Too slow", "slow"],
  ["Wrong direction", "bad"],
  ["Something else", "other"],
])("opens Send feedback from %s with the topic %s", (name, tag) => {
  const onSendFeedback = vi.fn();
  text({ onSendFeedback });
  fireEvent.click(screen.getByRole("button", { name }));
  expect(onSendFeedback.mock.calls).toEqual([[tag]]);
});

it("hands the grid the chat and the file the stopped turn wrote", () => {
  const path = "/Users/mac-user/Instrument/Files/prices.md";
  const turn = {
    id: "turn",
    rows: [
      {
        kind: "activity",
        steps: [{ file: path, status: "done", tool: "tool-write_file" }],
      },
    ],
    // Only the fields the reader reads.
  } as unknown as Turn;
  const files = (stopped: Stopped | undefined) =>
    render(
      <StoppedContext value={stopped}>
        <Files turn={turn} />
      </StoppedContext>,
    ).container.textContent;
  const personFiles = {
    appFolders: [],
    chatId: CHAT,
    files: [],
    folders: ["/Users/mac-user/Instrument/Files"],
    projects: [],
  };
  expect(files(undefined)).toBe("");
  expect(files({ personFiles })).toBe(`a-chat: ${path}`);
});
