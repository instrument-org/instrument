import { ContactErrorAlert } from "@/client/components/contact-error-alert";
import { SelectionBar } from "@/client/components/selection-bar";
import { SessionMarkdown } from "@/client/components/session-markdown";
import { ThemeProvider } from "@/client/components/theme-provider";
import { Toaster } from "@/client/components/ui/toaster";
import { UserMessage } from "@/client/components/user-message";
import { toast } from "@/client/lib/toast";
import { toastList } from "@/client/lib/toast-list";
import { FormElementsTab } from "@/client/routes/debug/-controls/form-elements";
import { lowContrastText } from "@/tests/contrast";
import { renderInBrowser } from "@/tests/render-browser";
import { itInEachTheme } from "@/tests/themes";
import { StoreId } from "@instrument-org/workspace/client";
import { type ReactNode } from "react";
import { afterEach, describe, expect, vi } from "vitest";

// Words on colored fills, read in both themes, where most of the styling bugs
// that reached people were: one theme's colors drawn on the other's fill. Each
// surface fails on any text under WCAG AA (`lowContrastText` says how it
// measures), and on any text it couldn't measure.

// A toast shows its error's own words only in developer mode.
vi.mock("@/client/hooks/use-developer-mode", () => ({
  useDeveloperMode: () => true,
}));

// The debug galleries mark each state for the debug route's search, which
// nothing here routes to.
vi.mock("@/client/routes/debug/-shell", () => ({
  DebugState: ({ children }: { children: ReactNode }) => children,
}));

afterEach(async () => {
  toastList.dismiss();
  await expect.poll(() => toastList.getToasts().length).toBe(0);
});

/**
 * No text under `root` below AA, apart from the words in `known`: text that
 * already read below it when this test was written, each listed where it is
 * rendered. A known line that reads well now fails too, so the list shrinks as
 * they are fixed.
 */
function expectReadable(root: Element, known: string[] = []) {
  const { failures, unmeasured } = lowContrastText(root);
  expect({
    failures: failures.filter((failure) => !known.includes(failure.text)),
    unmeasured,
  }).toEqual({ failures: [], unmeasured: [] });
  expect(
    known.filter((text) => !failures.some((failure) => failure.text === text)),
    "listed as low contrast but reads well now; take it off the list",
  ).toEqual([]);
}

const REPLY = [
  "Run `uv sync` first, then the script.",
  "",
  "```python",
  "def total(items: list[int]) -> int:",
  '    """Sum the items."""',
  "    return sum(item * 2 for item in items)  # doubled",
  "```",
  "",
  "```json",
  '{ "name": "garden", "beds": 4, "watered": true, "notes": null }',
  "```",
  "",
  "```ts",
  "export const plant = async (bed: Bed): Promise<void> => {",
  '  await water(bed, { liters: 2, at: "dawn" }); // morning',
  "};",
  "```",
  "",
  "> Water before the sun is on the beds, and **never** at noon. See [the guide](https://example.com).",
  "",
  "| Bed | Plant | Water |",
  "| --- | ----- | ----- |",
  "| 1 | `tomato` | daily |",
  "| 2 | basil | weekly |",
].join("\n");

describe("text on colored fills", () => {
  itInEachTheme("reads in a reply's markdown", async (theme) => {
    const screen = await renderInBrowser(
      <div className="bg-background p-4" style={{ width: 720 }}>
        <SessionMarkdown markdown={REPLY} />
      </div>,
    );
    await expect
      .poll(() => screen.container.querySelectorAll(".code-highlight").length)
      .toBe(3);

    expectReadable(
      screen.container,
      theme === "light"
        ? // A code block's language on its muted fill, 4.39:1, and GitHub's
          // comment gray on that fill, 4.17:1.
          ["Python", "JSON", "TypeScript", "# doubled", "// morning"]
        : [],
    );
  });

  // The kinds the debug page's toast gallery shows, one at a time, as only the
  // newest stands in front.
  itInEachTheme("reads on a toast", async (theme) => {
    await renderInBrowser(
      <ThemeProvider defaultTheme={theme}>
        <Toaster />
      </ThemeProvider>,
    );
    const front = () => {
      const node = document.querySelector("[data-toast][data-front=true]");
      if (!node) {
        throw new Error("no toast is in front");
      }
      return node;
    };
    const toasts: [() => void, string[]][] = [
      [
        () =>
          toast.success("Connected your Claude account", {
            description: "Its models are in the model picker.",
          }),
        // The glass's muted words, 4.05:1 in light and 3.95:1 in dark.
        ["Its models are in the model picker."],
      ],
      [
        () =>
          toast.error("Couldn’t install the update", {
            action: { label: "Open Settings", onClick: () => {} },
            cause: new Error("Code signature did not match"),
          }),
        // Developer mode's blue, 4.47:1 in light and 4.08:1 in dark.
        ["Code signature did not match"],
      ],
      [() => toast.dev("Developer mode is off"), []],
      [
        () =>
          toast.message("Merged the agent’s edit with yours", {
            description: "You and the agent changed the same lines.",
          }),
        ["You and the agent changed the same lines."],
      ],
    ];
    for (const [show, known] of toasts) {
      show();
      await expect.poll(front).toBeTruthy();
      expectReadable(front(), known);
      toastList.dismiss();
      await expect.poll(() => toastList.getToasts().length).toBe(0);
    }
  });

  // Every button, badge, tab and field variant the app draws, from the debug
  // page's gallery of them.
  itInEachTheme("reads on the form controls", async (theme) => {
    const screen = await renderInBrowser(<FormElementsTab />);

    expectReadable(
      screen.container,
      // A tab not chosen, muted words on the muted strip, 4.39:1.
      theme === "light" ? ["Password", "Team"] : [],
    );
  });

  itInEachTheme("reads on a sent message's bubble", async () => {
    const screen = await renderInBrowser(
      <div className="bg-background" style={{ width: 600 }}>
        <UserMessage
          part={{
            metadata: {
              createdAt: new Date("2026-01-01T00:00:00Z"),
              id: StoreId.newPartId(),
              messageId: StoreId.newMessageId(),
              sessionId: StoreId.newSessionId(),
            },
            text: "Use [$garden](skill:garden) on `beds.json` from https://example.com",
            type: "text",
          }}
        />
      </div>,
    );

    expectReadable(screen.container);
  });

  itInEachTheme("reads on an alert and the selection bar", async (theme) => {
    const screen = await renderInBrowser(
      <div className="flex flex-col gap-4 bg-background p-4">
        <ContactErrorAlert onRetry={() => {}} title="Connection error">
          Could not connect to the workspace server.
        </ContactErrorAlert>
        <SelectionBar
          action="Delete"
          count={3}
          isActing={false}
          onAct={() => {}}
          onClear={() => {}}
        />
      </div>,
    );

    expectReadable(
      screen.container,
      // The destructive red on the default button's dark fill, 3.67:1.
      theme === "dark" ? ["Delete"] : [],
    );
  });
});
