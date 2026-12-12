import { rightClickMenuAtom } from "@/client/components/window/right-click-menu";
import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { AttachedItemPreview } from "./attached-item-preview";

describe("AttachedItemPreview's right click", () => {
  it.each([
    [{ kind: "path", path: "/Users/mac-user/Notes/plan.md" } as const, true],
    [undefined, false],
  ])("for %o raises a menu: %s", async (target, raises) => {
    const { store } = renderWithProviders(
      <AttachedItemPreview
        icon={null}
        label="plan.md"
        {...(target && { target })}
      />,
    );
    fireEvent.contextMenu(screen.getByRole("button"));
    // A file's menu comes up once its app is named.
    await waitFor(() => {
      expect(store.get(rightClickMenuAtom) !== null).toBe(raises);
    });
  });
});
