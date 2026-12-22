import { StoreId } from "@instrument-org/workspace/client";
import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import { renderInBrowser } from "@/tests/render-browser";

import { ComposerFrame } from "./composer-frame";
import { PromptEditor } from "./prompt-editor";
import { UserMessage } from "./user-message";

const noop = () => {
  // Only the drawing is looked at.
};

const SENT = `Please run this once and reply with the table.

\`\`\`bash
cat > sizes.py <<'PY'
import ctypes, sys
lib = ctypes.CDLL("/usr/lib/libproc.dylib")

> not a quote
kind = "copier" if "copier" in sys.argv[2] else "helper" if "Helper" in sys.argv[2] else "main"
PY
\`\`\`

Thanks!`;

async function renderBoth(draft: string) {
  await page.viewport(760, 900);
  await renderInBrowser(
    <div className="flex w-180 flex-col gap-6 bg-background p-6">
      <ComposerFrame
        actions={<div className="h-8" />}
        attachments={null}
        maxHeight={400}
      >
        <PromptEditor
          apps={[]}
          autoFocus
          bounds={null}
          defaultValue={draft}
          disabled={false}
          onChange={noop}
          onPaste={() => false}
          onSubmit={noop}
          skills={[]}
        />
      </ComposerFrame>
      <UserMessage
        part={{
          metadata: {
            createdAt: new Date("2026-01-01T00:00:00Z"),
            id: StoreId.newPartId(),
            messageId: StoreId.newMessageId(),
            sessionId: StoreId.newSessionId(),
          },
          text: SENT,
          type: "text",
        }}
      />
    </div>,
  );
}

const codeLines = () => [
  ...document.querySelectorAll<HTMLElement>(".ProseMirror .message-code"),
];

it("draws code the same in the box and once sent", async () => {
  await renderBoth(SENT);
  const sent = document.querySelector<HTMLElement>("code.message-code");
  const [, line] = codeLines();
  if (!sent || !line) {
    throw new Error("the code is not drawn in both");
  }
  expect(
    codeLines()
      .map((each) => each.textContent)
      .join("\n"),
  ).toBe(sent.textContent);
  const look = (element: HTMLElement) => {
    const { fontFamily, fontSize } = getComputedStyle(element);
    return { fontFamily, fontSize };
  };
  expect(look(line)).toEqual(look(sent));
  expect(look(line).fontFamily).toContain("Mono");
  // Nothing runs out of either past where it can be read.
  for (const each of [sent, ...codeLines()]) {
    expect(each.scrollWidth).toBeLessThanOrEqual(each.clientWidth);
  }
});

it("colors code the same in the box and once sent", async () => {
  await renderBoth(SENT);
  const colored = (within: string) =>
    [...document.querySelectorAll(`${within} [class^="syntax-"]`)].map(
      (each) => [
        each.className,
        each.textContent,
        getComputedStyle(each).color,
      ],
    );
  // The grammar loads after the code is first shown.
  await expect.poll(() => colored(".ProseMirror").length).toBeGreaterThan(3);
  await expect
    .poll(() => colored("code.message-code"))
    .toEqual(colored(".ProseMirror"));
  expect(document.querySelector("code.message-code")?.textContent).toBe(
    codeLines()
      .map((line) => line.textContent)
      .join("\n"),
  );
});

it("becomes code as the backticks are typed, and words again after them", async () => {
  await renderBoth("");
  await userEvent.keyboard("```{Shift>}{Enter}{/Shift}- a /");
  expect(codeLines().map((line) => line.textContent)).toEqual(["```", "- a /"]);

  await userEvent.keyboard(
    "{Shift>}{Enter}{/Shift}```{Shift>}{Enter}{/Shift}done",
  );
  expect(codeLines().map((line) => line.textContent)).toEqual([
    "```",
    "- a /",
    "```",
  ]);
});

it("takes a paste into code as the characters copied", async () => {
  await renderBoth("```\nx = ");
  const box = document.querySelector(".ProseMirror");
  const clipboardData = new DataTransfer();
  clipboardData.setData(
    "text/plain",
    '"/usr/lib/a.dylib"\r\n[a](https://b.co)',
  );
  box?.dispatchEvent(
    new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData,
    }),
  );
  expect(codeLines().map((line) => line.textContent)).toEqual([
    "```",
    'x = "/usr/lib/a.dylib"',
    "[a](https://b.co)",
  ]);
  expect(document.querySelector(".ProseMirror [data-path]")).toBeNull();
});
