import { type Draft } from "@/shared/drafts";
import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { AppAskBox } from "./app-ask";
import { ShellContext, type WindowShell } from "./shell-context";

const created = vi.hoisted(() => [] as Draft[]);

vi.mock("@/client/drafts/store", async (original) => {
  const { atom } = await import("jotai");
  return {
    ...(await original<typeof import("@/client/drafts/store")>()),
    createDraftAtom: atom(null, (_get, _set, draft: Draft) => {
      created.push(draft);
    }),
  };
});

// The box is a whole composer; this one sends its words when pressed.
vi.mock("@/client/components/prompt-input", () => ({
  PromptInput: ({
    onSubmit,
  }: {
    onSubmit: (sending: { prompt: string }) => void;
  }) => (
    <button
      onClick={() => {
        onSubmit({ prompt: "@Gmail what came in today?" });
      }}
      type="button"
    >
      Send
    </button>
  ),
}));

it("starts a chat filed under no project, since its box names none", () => {
  const startChat = vi.fn();
  // The shell, as far as the box reads it.
  const shell = {
    projects: [{ created: new Date(1), id: "travel", name: "Travel" }],
    startChat,
    waitingTabIds: new Set<string>(),
  } as unknown as WindowShell;
  renderWithProviders(
    <ShellContext value={shell}>
      <AppAskBox
        inputRef={{ current: null }}
        name="Gmail"
        slug="gmail"
        tabId="tab_page"
      />
    </ShellContext>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(created).toHaveLength(1);
  expect(created[0]?.projectId).toBeUndefined();
  expect(startChat).toHaveBeenCalledWith(
    created[0]?.id,
    expect.objectContaining({ prompt: "@Gmail what came in today?" }),
    "tab_page",
    { fromPage: true },
  );
});
