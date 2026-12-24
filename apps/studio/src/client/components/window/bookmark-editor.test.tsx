import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { BookmarkEditor } from "./bookmark-editor";

const onClose = vi.fn();

describe("Escape in the bookmark editor", () => {
  beforeEach(() => {
    onClose.mockClear();
    renderWithProviders(
      <BookmarkEditor
        bookmark={{
          id: "a",
          order: 0,
          title: "Recipes",
          url: "https://www.example.com/",
        }}
        onClose={onClose}
      />,
    );
  });

  const escape = () => {
    fireEvent.keyDown(document.activeElement ?? document, { key: "Escape" });
  };

  it("closes it with nothing changed", () => {
    escape();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("asks once an address was typed", () => {
    fireEvent.change(screen.getByLabelText("URL"), {
      target: { value: "https://www.example.com/soup" },
    });
    escape();
    expect(screen.getByText("Discard changes?")).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("ends naming a new folder first, then asks about the folder", () => {
    fireEvent.click(screen.getByRole("button", { name: "New folder" }));
    escape();
    expect(screen.queryByLabelText("Folder name")).toBeNull();
    expect(screen.queryByText("Discard changes?")).toBeNull();
    escape();
    expect(screen.getByText("Discard changes?")).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });
});
