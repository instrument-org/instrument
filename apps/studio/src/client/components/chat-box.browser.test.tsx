import { renderInBrowser } from "@/tests/render-browser";
import { BellSimpleIcon } from "@phosphor-icons/react/BellSimple";
import { expect, it } from "vitest";
import { page } from "vitest/browser";

import { ChatBox, ChatBoxLineWithActions } from "./chat-box";
import { Button } from "./ui/button";

const TITLE = "Get a notification when this is done?";

// 288px is the column of a chat in the narrowest side of a split.
it.each([
  ["under the title", 288],
  ["beside the title", 640],
])("puts a line's buttons %s in a %ipx chat", async (place, width) => {
  await renderInBrowser(
    <div data-testid="column" style={{ width }}>
      <ChatBox isWide>
        <ChatBoxLineWithActions
          actions={
            <>
              <Button size="compact" variant="ghost-muted">
                Not now
              </Button>
              <Button size="compact" variant="secondary">
                Open System Settings
              </Button>
            </>
          }
          icon={<BellSimpleIcon />}
          title={TITLE}
        />
      </ChatBox>
    </div>,
  );
  const rect = (locator: { element: () => Element }) =>
    locator.element().getBoundingClientRect();
  const title = rect(page.getByText(TITLE));
  const first = rect(page.getByRole("button", { name: "Not now" }));
  const last = rect(page.getByRole("button", { name: "Open System Settings" }));
  expect(first.top >= title.bottom).toBe(place === "under the title");
  expect(first.top).toBe(last.top);
  expect(last.right).toBeLessThan(rect(page.getByTestId("column")).right);
});
