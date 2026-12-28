import { renderWithProviders } from "@/tests/render";
import {
  type CardFileVersion,
  ChatIdSchema,
  DeviceIdSchema,
} from "@instrument-org/workspace/client";
import { screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { AgentFilesBlock } from "./agent-files-block";
import { MarkdownChatContext } from "./markdown-chat-context";
import { CardFileVersionsContext } from "./transcript/card-file-versions-context";

const names = vi.hoisted(() => ({ value: new Map<string, string>() }));
vi.mock("@/client/hooks/use-computer-names", () => ({
  useComputerNames: () => names.value,
}));
vi.mock("@/client/hooks/use-computers-holding", () => ({
  useComputersHolding: () => ({}),
}));
vi.mock("@/client/hooks/use-host-paths", () => ({
  useHostPaths: (_chatId: unknown, filePaths: readonly string[]) =>
    Object.fromEntries(filePaths.map((path) => [path, `/work/${path}`])),
}));

const LAPTOP = DeviceIdSchema.parse("dev_ABCD2345");

function renderVersion(path: string, version: CardFileVersion) {
  return renderWithProviders(
    <MarkdownChatContext value={{ chatId: ChatIdSchema.parse("a-chat") }}>
      <CardFileVersionsContext value={new Map([[path, version]])}>
        <AgentFilesBlock content={path} />
      </CardFileVersionsContext>
    </MarkdownChatContext>,
  );
}

it.each(["logo.svg", "clip.mp4", "prices.xlsx", "work/plan.excalidraw"])(
  "says which computer has an earlier version of %s, and draws none of the file there now",
  (path) => {
    names.value = new Map([[LAPTOP, "Sam’s MacBook Air"]]);
    const { container } = renderVersion(path, {
      awayOn: LAPTOP,
      isHere: false,
      number: 1,
    });
    expect(container.textContent).toContain(path.split("/").at(-1));
    expect(container.textContent).toContain("On Sam’s MacBook Air");
    expect(screen.getByText("v1")).toBeTruthy();
    expect(container.querySelector("img, video, button")).toBeNull();
  },
);

it("says a version no computer has a copy of is missing", () => {
  const { container } = renderVersion("logo.svg", { isHere: false, number: 1 });
  expect(container.textContent).toContain("Missing");
  expect(container.querySelector("img")).toBeNull();
});

it("waits for the computer's name rather than calling the version missing", () => {
  names.value = new Map();
  const { container } = renderVersion("logo.svg", {
    awayOn: LAPTOP,
    isHere: false,
    number: 1,
  });
  expect(container.textContent).not.toContain("Missing");
  expect(container.querySelector("img")).toBeNull();
});
