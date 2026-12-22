import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { FileSystemNameField } from "./file-system-name-field";

// On macOS the Return that picks a Japanese or Chinese word reaches the page
// as an Enter keydown with `isComposing` set and keyCode 229, before the
// composition ends. A Korean one is followed by a plain Enter, which counts.
it("leaves Return to the input method while a word is being composed", () => {
  const onAccept = vi.fn();
  render(
    <FileSystemNameField
      draft="Notes.md"
      inputRef={{ current: null }}
      onAccept={onAccept}
      onCancel={vi.fn()}
      readOnly={false}
    />,
  );
  const field = screen.getByRole("textbox", { name: "Name" });
  fireEvent.compositionStart(field);
  fireEvent.change(field, { target: { value: "きろく" } });
  fireEvent.keyDown(field, { isComposing: true, key: "Enter", keyCode: 229 });
  expect(onAccept).not.toHaveBeenCalled();
  fireEvent.keyDown(field, { key: "Enter", keyCode: 13 });
  expect(onAccept).toHaveBeenCalledWith("きろく");
});

it("leaves Escape to the input method while a word is being composed", () => {
  const onCancel = vi.fn();
  render(
    <FileSystemNameField
      draft="Notes.md"
      inputRef={{ current: null }}
      onAccept={vi.fn()}
      onCancel={onCancel}
      readOnly={false}
    />,
  );
  const field = screen.getByRole("textbox", { name: "Name" });
  fireEvent.keyDown(field, { isComposing: true, key: "Escape", keyCode: 229 });
  expect(onCancel).not.toHaveBeenCalled();
});
