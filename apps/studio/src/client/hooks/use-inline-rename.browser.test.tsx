import { renderInBrowser } from "@/tests/render-browser";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { useInlineRename } from "./use-inline-rename";

function Name({ onSave }: { onSave: (next: string) => Promise<void> }) {
  const { inputProps, isEditing, start } = useInlineRename({
    onSave,
    value: "Hall booking",
  });
  return isEditing ? (
    <input aria-label="Name" {...inputProps} />
  ) : (
    <button onClick={start}>Rename</button>
  );
}

it("saves a name once when Return is pressed in the field", async () => {
  let saved = () => {};
  const onSave = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        saved = resolve;
      }),
  );
  await renderInBrowser(<Name onSave={onSave} />);
  await userEvent.click(page.getByRole("button", { name: "Rename" }));
  await userEvent.fill(page.getByLabelText("Name"), "Summer party");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByLabelText("Name")).toBeDisabled();
  // A frame for the browser to take focus off a field that can't have it.
  await new Promise((resolve) =>
    requestAnimationFrame(() => setTimeout(resolve)),
  );
  saved();

  await expect
    .element(page.getByRole("button", { name: "Rename" }))
    .toBeVisible();
  expect(onSave).toHaveBeenCalledOnce();
});

it("puts the name back when the field is left blank", async () => {
  const onSave = vi.fn(() => Promise.resolve());
  await renderInBrowser(<Name onSave={onSave} />);
  await userEvent.click(page.getByRole("button", { name: "Rename" }));
  await userEvent.clear(page.getByLabelText("Name"));

  await userEvent.click(document.body);

  await expect
    .element(page.getByRole("button", { name: "Rename" }))
    .toBeVisible();
  expect(onSave).not.toHaveBeenCalled();
});
