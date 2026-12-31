import { renderInBrowser } from "@/tests/render-browser";
import { page } from "vitest/browser";
import { expect, it, vi } from "vitest";

import { AppRow } from "./apps-rows";

vi.mock("@/client/hooks/use-open-gestures", () => ({
  useOpenGestures: () => ({ opening: () => ({}) }),
}));

it("leaves what is in a row out of view undrawn until it is scrolled to, at its full height", async () => {
  await renderInBrowser(
    <div data-testid="list" style={{ height: 300, overflowY: "auto" }}>
      {Array.from({ length: 100 }, (_, at) => (
        <AppRow
          icon={null}
          isLast={false}
          key={at}
          line="A line"
          name={`App ${at}`}
          onPress={() => undefined}
        />
      ))}
    </div>,
  );
  const list = page.getByTestId("list").element();
  const last = page.getByText("App 99", { exact: true }).element();
  const isDrawn = () => last.checkVisibility({ contentVisibilityAuto: true });
  await vi.waitFor(() => {
    expect(isDrawn()).toBe(false);
  });
  expect(list.scrollHeight).toBe(6000);
  list.scrollTop = list.scrollHeight;
  await vi.waitFor(() => {
    expect(isDrawn()).toBe(true);
  });
});
