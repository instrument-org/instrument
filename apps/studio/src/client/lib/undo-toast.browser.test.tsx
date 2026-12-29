import { Toaster } from "@/client/components/ui/toaster";
import { toast } from "@/client/lib/toast";
import {
  PromptEditor,
  type PromptEditorRef,
} from "@/client/components/prompt-editor";
import { createRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { userEvent } from "vitest/browser";

import { installUndoKey, UNDO_LABEL } from "./undo-toast";

vi.mock("@/client/hooks/use-developer-mode", () => ({
  useDeveloperMode: () => false,
}));
vi.mock("@/client/components/theme-provider", () => ({
  useTheme: () => ({ theme: "light" }),
}));

// An editor takes its own undo key from the computer the test runs on, so the
// app reads the same one here in place of the Mac the tests stand in.
const isMac = /Mac/u.test(navigator.platform);
const key = isMac ? "Meta" : "Control";
const pressUndo = () => userEvent.keyboard(`{${key}>}z{/${key}}`);

vi.mock("@/client/components/skill-mention", () => ({
  SkillMentionByName: ({ name }: { name: string }) => <span>/{name}</span>,
}));

const noop = () => {
  // These tests assert on the undo alone.
};

let uninstall: () => void;
beforeEach(() => {
  if (!isMac) {
    vi.stubGlobal("electron", {
      ...window.electron,
      process: { ...window.electron.process, platform: "linux" },
    });
  }
  uninstall = installUndoKey();
});
afterEach(() => {
  vi.unstubAllGlobals();
  uninstall();
  toast.dismiss();
});

async function draw() {
  const editor = createRef<PromptEditorRef>();
  const screen = await render(
    <div>
      <input aria-label="field" />
      <button type="button">plain</button>
      <PromptEditor
        apps={[]}
        autoFocus={false}
        bounds={null}
        defaultValue=""
        disabled={false}
        onChange={noop}
        onPaste={() => false}
        onSubmit={noop}
        placeholder=""
        ref={editor}
        skills={[]}
      />
      <Toaster />
    </div>,
  );
  const undo = vi.fn<() => void>();
  const archive = () => {
    toast("Archived", { action: { label: UNDO_LABEL, onClick: undo } });
  };
  return { archive, editor, screen, undo };
}

it("undoes once, and takes the toast away", async () => {
  const { archive, screen, undo } = await draw();
  archive();
  await expect
    .element(screen.getByRole("button", { name: "Undo" }))
    .toBeVisible();
  await pressUndo();
  await pressUndo();
  expect(undo).toHaveBeenCalledTimes(1);
  await expect.element(screen.getByText("Archived")).not.toBeInTheDocument();
});

it("leaves a field its own undo, and dims the keys in place there", async () => {
  const { archive, screen, undo } = await draw();
  await screen.getByLabelText("field").click();
  archive();
  await expect
    .element(screen.getByRole("button", { name: "Undo" }))
    .toBeVisible();
  expect(document.querySelector("[data-undo-keys]")).toBeNull();
  const button = screen.getByRole("button", { name: "Undo" }).element();
  const dimmed = button.getBoundingClientRect().width;
  await pressUndo();
  expect(undo).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "plain" }).click();
  await vi.waitFor(() => {
    expect(document.querySelector("[data-undo-keys]")).not.toBeNull();
  });
  expect(button.getBoundingClientRect().width).toBe(dimmed);
  await pressUndo();
  expect(undo).toHaveBeenCalledTimes(1);
});

it("does nothing under a newer toast that has no undo", async () => {
  const { archive, screen, undo } = await draw();
  archive();
  await expect
    .element(screen.getByRole("button", { name: "Undo" }))
    .toBeVisible();
  toast("Copied");
  await expect.element(screen.getByText("Copied")).toBeVisible();
  await pressUndo();
  expect(undo).not.toHaveBeenCalled();
});

const keys = () => document.querySelector("[data-undo-keys]");

it("lights its keys on the toast in front alone, which they undo", async () => {
  const { archive, screen } = await draw();
  archive();
  await vi.waitFor(() => {
    expect(keys()).toBeVisible();
  });
  toast("Moved to Trash", {
    action: { label: UNDO_LABEL, onClick: noop },
  });
  await expect.element(screen.getByText("Moved to Trash")).toBeVisible();
  const litOn = [
    ...document.querySelectorAll("[data-removed=false] [data-undo-keys]"),
  ]
    .filter((each) => getComputedStyle(each).opacity === "1")
    .map(
      (each) =>
        each.closest("[data-toast]")?.querySelector("[data-title]")
          ?.textContent,
    );
  expect(litOn).toEqual(["Moved to Trash"]);
});

it("undoes from a composer nothing was written in, and not once something was", async () => {
  const { archive, undo } = await draw();
  document.querySelector<HTMLElement>(".prompt-editor")?.focus();
  archive();
  await vi.waitFor(() => {
    expect(keys()).not.toBeNull();
  });
  await userEvent.keyboard("a");
  await vi.waitFor(() => {
    expect(keys()).toBeNull();
  });
  await pressUndo();
  expect(undo).not.toHaveBeenCalled();
  await vi.waitFor(() => {
    expect(keys()).not.toBeNull();
  });
  await pressUndo();
  expect(undo).toHaveBeenCalledTimes(1);
});

// What counts is the box's own undo, not whether it shows words: words loaded
// in start it over, and a box emptied after typing can still undo that.
it("reads a composer's undo, not its words", async () => {
  const { archive, editor, undo } = await draw();
  document.querySelector<HTMLElement>(".prompt-editor")?.focus();
  await userEvent.keyboard("typed for another draft");
  editor.current?.setValue("a draft loaded in");
  archive();
  await vi.waitFor(() => {
    expect(keys()).not.toBeNull();
  });
  await pressUndo();
  expect(undo).toHaveBeenCalledTimes(1);
  expect(editor.current?.getValue()).toBe("a draft loaded in");

  editor.current?.setValue("");
  await userEvent.keyboard("sent");
  editor.current?.clear();
  archive();
  await vi.waitFor(() => {
    expect(keys()).toBeNull();
  });
  await pressUndo();
  expect(undo).toHaveBeenCalledTimes(1);
  // The box undoes the clear, with as much of the typing before it as the
  // editor took in one step with it, which turns on how quickly the keys came.
  expect(["", "s", "se", "sen", "sent"]).toContain(editor.current?.getValue());
});
